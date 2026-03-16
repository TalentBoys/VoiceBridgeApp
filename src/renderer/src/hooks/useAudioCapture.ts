import { useEffect, useRef, useCallback } from 'react'
import { api, isTauri } from '../lib/tauri-bridge'

interface UseAudioCaptureOptions {
  deviceId: string // empty string = use system default mic
  sampleRate: number
  onAudioLevel: (level: number) => void
  onError?: (error: string) => void
  enabled: boolean
  echoCancellation?: boolean // enable browser echo cancellation (useful for learning mode with TTS)
}

// Hook to capture audio from a device and send PCM chunks to main process.
// For virtual devices (BlackHole, etc.) in Tauri mode, delegates to cpal native
// capture because WKWebView cannot access them via getUserMedia.
export function useAudioCapture({
  deviceId,
  sampleRate,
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
  // Unsubscribe function for native audio level events
  const nativeLevelUnsubRef = useRef<(() => void) | null>(null)
  const onAudioLevelRef = useRef(onAudioLevel)
  onAudioLevelRef.current = onAudioLevel
  // Track whether native capture is being used (so we stop the right one)
  const usingNativeCaptureRef = useRef(false)

  const startCapture = useCallback(async () => {
    console.log('[AudioCapture] startCapture called, deviceId:', deviceId)

    try {
      // In Tauri mode, check if this is a virtual device that WKWebView cannot access.
      // If so, use cpal native capture instead of getUserMedia.
      if (deviceId && isTauri()) {
        const cpalName = deviceId.replace(/ \(Default\)$/, '')
        const isVirtual = /blackhole|loopback|soundflower|zoomaudio|teams audio/i.test(cpalName)

        if (isVirtual) {
          console.log('[AudioCapture] Virtual device detected, using native cpal capture:', cpalName)
          await api.realtime.startNativeCapture(cpalName)
          usingNativeCaptureRef.current = true
          // Subscribe to audio level events from native capture
          nativeLevelUnsubRef.current = api.realtime.onNativeAudioLevel(({ level }) => {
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
            console.log('[AudioCapture] Resolved cpal name to browser deviceId:', cpalName, '->', resolvedDeviceId.slice(0, 16) + '...')
          } else {
            console.warn('[AudioCapture] No browser device matched cpal name:', cpalName, '— falling back to default')
            resolvedDeviceId = ''
          }
        } catch {
          console.warn('[AudioCapture] enumerateDevices failed, using default')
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
      console.log('[AudioCapture] Requesting getUserMedia...')
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: audioConstraints
      })
      console.log('[AudioCapture] getUserMedia granted, tracks:', stream.getAudioTracks().length)

      streamRef.current = stream

      // Create AudioContext at target sample rate
      const audioContext = new AudioContext({ sampleRate })
      audioContextRef.current = audioContext
      console.log('[AudioCapture] AudioContext created, state:', audioContext.state, 'sampleRate:', audioContext.sampleRate)

      // Resume AudioContext if suspended (required by some browsers)
      if (audioContext.state === 'suspended') {
        await audioContext.resume()
        console.log('[AudioCapture] AudioContext resumed')
      }

      // Load AudioWorklet for PCM conversion with chunk merging
      // Accumulates 8 frames (~43ms at 24kHz) before sending to reduce IPC frequency
      // from ~187/s to ~23/s (88% reduction)
      const workletCode = `
        class PCMProcessor extends AudioWorkletProcessor {
          constructor() {
            super();
            this._buffer = new Float32Array(1024); // 8 frames * 128 samples
            this._offset = 0;
            this._framesToMerge = 8;
          }

          process(inputs) {
            const input = inputs[0];
            if (input.length > 0) {
              const float32Data = input[0];
              this._buffer.set(float32Data, this._offset);
              this._offset += float32Data.length;

              // Flush when we have accumulated enough frames
              if (this._offset >= this._buffer.length) {
                this._flush();
              }
            }
            return true;
          }

          _flush() {
            const samples = this._buffer.subarray(0, this._offset);

            // Calculate RMS audio level on the merged chunk
            let sum = 0;
            for (let i = 0; i < samples.length; i++) {
              sum += samples[i] * samples[i];
            }
            const rms = Math.sqrt(sum / samples.length);

            // Convert Float32 to Int16 PCM
            const int16Data = new Int16Array(samples.length);
            for (let i = 0; i < samples.length; i++) {
              const s = Math.max(-1, Math.min(1, samples[i]));
              int16Data[i] = s < 0 ? s * 0x8000 : s * 0x7FFF;
            }

            this.port.postMessage(
              { type: 'audio', buffer: int16Data.buffer, level: rms },
              [int16Data.buffer]
            );

            // Reset accumulator with fresh buffer (previous was transferred)
            this._buffer = new Float32Array(this._framesToMerge * 128);
            this._offset = 0;
          }
        }
        registerProcessor('pcm-processor', PCMProcessor);
      `

      const blob = new Blob([workletCode], { type: 'application/javascript' })
      const workletUrl = URL.createObjectURL(blob)
      await audioContext.audioWorklet.addModule(workletUrl)
      URL.revokeObjectURL(workletUrl)
      console.log('[AudioCapture] AudioWorklet loaded')

      const source = audioContext.createMediaStreamSource(stream)
      const workletNode = new AudioWorkletNode(audioContext, 'pcm-processor')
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
            console.log('[AudioCapture] First audio chunk sent, size:', base64.length)
          }
          // Skip sending when muted (TTS playing — prevents echo loop)
          if (!mutedRef.current) {
            // Silence gate: skip sending audio below threshold
            // to prevent Whisper hallucinations on silence
            if (level > 0.005) {
              api.realtime.sendAudioChunk(base64)
            }
          }
          // Update audio level (once per merged chunk)
          onAudioLevel(level)
        }
      }

      source.connect(workletNode)
      workletNode.connect(audioContext.destination)
      console.log('[AudioCapture] Audio pipeline connected and running')
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      console.error('[AudioCapture] Failed to start:', message)
      if (onErrorRef.current) {
        onErrorRef.current(`麦克风启动失败: ${message}`)
      }
    }
  }, [deviceId, sampleRate, onAudioLevel, echoCancellation])

  const stopCapture = useCallback(() => {
    // Stop native capture if it was used
    if (usingNativeCaptureRef.current) {
      api.realtime.stopNativeCapture().catch((e) =>
        console.error('[AudioCapture] Failed to stop native capture:', e)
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
  }, [])

  useEffect(() => {
    console.log('[AudioCapture] enabled changed:', enabled)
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
      api.realtime.setNativeCaptureMuted(value).catch((e) =>
        console.error('[AudioCapture] Failed to set native mute:', e)
      )
    }
  }, [])

  return { startCapture, stopCapture, setMuted }
}
