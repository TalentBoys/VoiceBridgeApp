import { useEffect, useRef, useCallback } from 'react'
import { api, isTauri } from '../lib/tauri-bridge'

interface UseAudioCaptureOptions {
  sessionId: string // "meeting" | "interpretation" — routes audio to the correct WebSocket session
  deviceId: string // empty string = use system default mic
  sampleRate: number
  noiseGateThreshold: number
  onAudioLevel: (level: number) => void
  onError?: (error: string) => void
  enabled: boolean
  echoCancellation?: boolean // enable browser echo cancellation (useful for learning mode with TTS)
}

// Hook to capture audio from a device and send PCM chunks to main process.
// For virtual devices (BlackHole, etc.) in Tauri mode, delegates to cpal native
// capture because WKWebView cannot access them via getUserMedia.
export function useAudioCapture({
  sessionId,
  deviceId,
  sampleRate,
  noiseGateThreshold,
  onAudioLevel,
  onError,
  enabled,
  echoCancellation = false
}: UseAudioCaptureOptions) {
  const streamRef = useRef<MediaStream | null>(null)
  const audioContextRef = useRef<AudioContext | null>(null)
  const workletNodeRef = useRef<AudioWorkletNode | null>(null)
  const onErrorRef = useRef(onError)
  onErrorRef.current = onError
  // Synchronous mute flag — set directly via setMuted(), bypasses React render cycle
  const mutedRef = useRef(false)
  // Noise gate threshold ref — updated without restarting capture
  const noiseGateThresholdRef = useRef(noiseGateThreshold)
  noiseGateThresholdRef.current = noiseGateThreshold
  // Unsubscribe function for native audio level events
  const nativeLevelUnsubRef = useRef<(() => void) | null>(null)
  const onAudioLevelRef = useRef(onAudioLevel)
  onAudioLevelRef.current = onAudioLevel
  // Track whether native capture is being used (so we stop the right one)
  const usingNativeCaptureRef = useRef(false)

  const startCapture = useCallback(async () => {
    console.log(`[AudioCapture:${sessionId}] startCapture called, deviceId:`, deviceId)

    try {
      // In Tauri mode, check if this is a virtual device that WKWebView cannot access.
      // If so, use cpal native capture instead of getUserMedia.
      if (deviceId && isTauri()) {
        const cpalName = deviceId.replace(/ \(Default\)$/, '')
        const isVirtual = /blackhole|loopback|soundflower|zoomaudio|teams audio/i.test(cpalName)

        if (isVirtual) {
          console.log(`[AudioCapture:${sessionId}] Virtual device detected, using native cpal capture:`, cpalName)
          await api.realtime.startNativeCapture(sessionId, cpalName)
          usingNativeCaptureRef.current = true
          // Subscribe to audio level events from native capture
          nativeLevelUnsubRef.current = api.realtime.onNativeAudioLevel(sessionId, ({ level }) => {
            onAudioLevelRef.current(level)
          })
          return
        }
      }

      // Browser-based capture (physical microphones)
      let resolvedDeviceId = deviceId
      if (deviceId && isTauri()) {
        try {
          const browserDevices = await navigator.mediaDevices.enumerateDevices()
          // Strip " (Default)" suffix added by cpal listing
          const cpalName = deviceId.replace(/ \(Default\)$/, '')
          const match = browserDevices.find(
            (d) => d.kind === 'audioinput' && d.label.includes(cpalName)
          )
          if (match) {
            resolvedDeviceId = match.deviceId
            console.log(`[AudioCapture:${sessionId}] Resolved cpal name to browser deviceId:`, cpalName, '->', resolvedDeviceId.slice(0, 16) + '...')
          } else {
            console.warn(`[AudioCapture:${sessionId}] No browser device matched cpal name:`, cpalName, '— falling back to default')
            resolvedDeviceId = ''
          }
        } catch {
            console.warn(`[AudioCapture:${sessionId}] enumerateDevices failed, using default`)
          resolvedDeviceId = ''
        }
      }

      // Build audio constraints; omit deviceId to use system default mic
      const audioConstraints: MediaTrackConstraints = {
        sampleRate: { ideal: sampleRate },
        channelCount: { exact: 1 },
        echoCancellation,
        noiseSuppression: echoCancellation,
        autoGainControl: false
      }
      if (resolvedDeviceId) {
        audioConstraints.deviceId = { exact: resolvedDeviceId }
      }

      // Request audio stream
      console.log(`[AudioCapture:${sessionId}] Requesting getUserMedia...`)
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: audioConstraints
      })
      console.log(`[AudioCapture:${sessionId}] getUserMedia granted, tracks:`, stream.getAudioTracks().length)

      streamRef.current = stream

      // Create AudioContext at target sample rate.
      // WKWebView on macOS may ignore the requested sampleRate and use the
      // hardware rate instead, so we detect the actual rate and resample
      // inside the AudioWorklet if necessary.
      const audioContext = new AudioContext({ sampleRate })
      audioContextRef.current = audioContext
      const actualRate = audioContext.sampleRate
      console.log(`[AudioCapture:${sessionId}] AudioContext created, state:`, audioContext.state, 'requestedRate:', sampleRate, 'actualRate:', actualRate)

      // Resume AudioContext if suspended (required by some browsers)
      if (audioContext.state === 'suspended') {
        await audioContext.resume()
        console.log(`[AudioCapture:${sessionId}] AudioContext resumed`)
      }

      // The worklet always outputs 1024 samples at the TARGET rate (24kHz).
      // If the AudioContext runs at a higher rate, the worklet resamples by
      // dropping samples (nearest-neighbour decimation).
      const targetRate = sampleRate
      const workletCode = `
        class PCMProcessor extends AudioWorkletProcessor {
          constructor(options) {
            super();
            this._targetRate = options.processorOptions.targetRate;
            this._actualRate = options.processorOptions.actualRate;
            this._ratio = this._actualRate / this._targetRate; // e.g. 2.0 for 48k->24k
            this._targetChunkSize = 1024; // output samples per flush
            this._buffer = new Float32Array(Math.ceil(this._targetChunkSize * this._ratio) + 256);
            this._offset = 0;
          }

          process(inputs) {
            const input = inputs[0];
            if (input.length > 0) {
              const float32Data = input[0];
              // Append incoming samples
              if (this._offset + float32Data.length > this._buffer.length) {
                // Grow buffer if needed
                const newBuf = new Float32Array(this._offset + float32Data.length + 256);
                newBuf.set(this._buffer.subarray(0, this._offset));
                this._buffer = newBuf;
              }
              this._buffer.set(float32Data, this._offset);
              this._offset += float32Data.length;

              // We need enough input samples to produce targetChunkSize output samples
              const inputNeeded = Math.ceil(this._targetChunkSize * this._ratio);
              if (this._offset >= inputNeeded) {
                this._flush();
              }
            }
            return true;
          }

          _flush() {
            const inputSamples = this._buffer.subarray(0, this._offset);
            const ratio = this._ratio;
            const outLen = this._targetChunkSize;

            // Resample: pick nearest source sample for each output sample
            const resampled = new Float32Array(outLen);
            for (let i = 0; i < outLen; i++) {
              const srcIdx = Math.min(Math.floor(i * ratio), inputSamples.length - 1);
              resampled[i] = inputSamples[srcIdx];
            }

            // Calculate RMS audio level
            let sum = 0;
            for (let i = 0; i < outLen; i++) {
              sum += resampled[i] * resampled[i];
            }
            const rms = Math.sqrt(sum / outLen);

            // Convert Float32 to Int16 PCM
            const int16Data = new Int16Array(outLen);
            for (let i = 0; i < outLen; i++) {
              const s = Math.max(-1, Math.min(1, resampled[i]));
              int16Data[i] = s < 0 ? s * 0x8000 : s * 0x7FFF;
            }

            this.port.postMessage(
              { type: 'audio', buffer: int16Data.buffer, level: rms },
              [int16Data.buffer]
            );

            // Keep leftover samples that weren't consumed
            const consumed = Math.ceil(outLen * ratio);
            const leftover = this._offset - consumed;
            if (leftover > 0) {
              this._buffer.copyWithin(0, consumed, this._offset);
            }
            this._offset = Math.max(0, leftover);
          }
        }
        registerProcessor('pcm-processor', PCMProcessor);
      `

      const blob = new Blob([workletCode], { type: 'application/javascript' })
      const workletUrl = URL.createObjectURL(blob)
      await audioContext.audioWorklet.addModule(workletUrl)
      URL.revokeObjectURL(workletUrl)
      console.log(`[AudioCapture:${sessionId}] AudioWorklet loaded`)

      const source = audioContext.createMediaStreamSource(stream)
      const workletNode = new AudioWorkletNode(audioContext, 'pcm-processor', {
        processorOptions: { targetRate: targetRate, actualRate: actualRate }
      })
      workletNodeRef.current = workletNode

      let chunkCount = 0
      workletNode.port.onmessage = (event) => {
        const { type, buffer, level } = event.data
        if (type === 'audio') {
          chunkCount++
          // Batch Uint8Array → base64 via Blob + FileReader alternative:
          // Use built-in btoa with batch String.fromCharCode.apply for large chunks
          const bytes = new Uint8Array(buffer)
          const chunkSize = 8192
          let binary = ''
          for (let i = 0; i < bytes.length; i += chunkSize) {
            const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length))
            binary += String.fromCharCode.apply(null, slice as unknown as number[])
          }
          const base64 = btoa(binary)

          if (chunkCount === 1) {
            console.log(`[AudioCapture:${sessionId}] First audio chunk sent, size:`, base64.length)
          }
          // Skip sending when muted (TTS playing — prevents echo loop)
          if (!mutedRef.current) {
            // Always send audio (including silence) so server VAD can
            // detect speech boundaries and recorder captures gaps
            api.realtime.sendAudioChunk(sessionId, base64)
          }
          // Noise gate only affects UI level display
          const displayLevel = level > noiseGateThresholdRef.current ? level : 0
          onAudioLevel(displayLevel)
        }
      }

      source.connect(workletNode)
      workletNode.connect(audioContext.destination)
      console.log(`[AudioCapture:${sessionId}] Audio pipeline connected and running`)
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      console.error(`[AudioCapture:${sessionId}] Failed to start:`, message)
      if (onErrorRef.current) {
        onErrorRef.current(`麦克风启动失败: ${message}`)
      }
    }
  }, [sessionId, deviceId, sampleRate, onAudioLevel, echoCancellation])

  const stopCapture = useCallback(() => {
    // Stop native capture if it was used
    if (usingNativeCaptureRef.current) {
      api.realtime.stopNativeCapture(sessionId).catch((e) =>
        console.error(`[AudioCapture:${sessionId}] Failed to stop native capture:`, e)
      )
      usingNativeCaptureRef.current = false
    }
    // Unsubscribe from native audio level events
    if (nativeLevelUnsubRef.current) {
      nativeLevelUnsubRef.current()
      nativeLevelUnsubRef.current = null
    }

    // Stop browser-based capture
    if (workletNodeRef.current) {
      workletNodeRef.current.disconnect()
      workletNodeRef.current = null
    }
    if (audioContextRef.current) {
      audioContextRef.current.close()
      audioContextRef.current = null
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop())
      streamRef.current = null
    }
  }, [sessionId])

  useEffect(() => {
    console.log(`[AudioCapture:${sessionId}] enabled changed:`, enabled)
    if (enabled) {
      startCapture()
    } else {
      stopCapture()
    }

    return stopCapture
  }, [enabled, deviceId, startCapture, stopCapture])

  // Synchronous mute control — call this directly from event handlers
  // to instantly suppress audio sending (no React render delay).
  // Also controls native cpal capture mute when using virtual devices.
  const setMuted = useCallback((value: boolean) => {
    mutedRef.current = value
    if (usingNativeCaptureRef.current) {
      api.realtime.setNativeCaptureMuted(sessionId, value).catch((e) =>
        console.error(`[AudioCapture:${sessionId}] Failed to set native mute:`, e)
      )
    }
  }, [sessionId])

  return { startCapture, stopCapture, setMuted }
}
