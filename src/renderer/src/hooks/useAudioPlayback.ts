import { useRef, useCallback } from 'react'
import { api } from '../lib/tauri-bridge'

interface AudioPlaybackOptions {
  sampleRate?: number
  // Optional mirror device ID for dual output (e.g. BlackHole → Teams/Zoom)
  mirrorDeviceId?: string
}

// Decode base64 PCM16 to Float32Array for Web Audio
function decodeBase64PCM(base64Audio: string, sampleRate: number): AudioBuffer {
  const binaryString = atob(base64Audio)
  const bytes = new Uint8Array(binaryString.length)
  for (let i = 0; i < binaryString.length; i++) {
    bytes[i] = binaryString.charCodeAt(i)
  }
  const int16 = new Int16Array(bytes.buffer)

  const float32 = new Float32Array(int16.length)
  for (let i = 0; i < int16.length; i++) {
    float32[i] = int16[i] / 0x8000
  }

  // Use OfflineAudioContext just for buffer creation
  const offline = new OfflineAudioContext(1, float32.length, sampleRate)
  const audioBuffer = offline.createBuffer(1, float32.length, sampleRate)
  audioBuffer.copyToChannel(float32, 0)
  return audioBuffer
}

// Schedule an AudioBuffer on a given context, returns the next available start time
function scheduleBuffer(
  ctx: AudioContext,
  buffer: AudioBuffer,
  nextStartTime: number
): { endTime: number; source: AudioBufferSourceNode } {
  const source = ctx.createBufferSource()
  source.buffer = buffer
  const now = ctx.currentTime
  const startTime = Math.max(now, nextStartTime)
  source.connect(ctx.destination)
  source.start(startTime)
  return { endTime: startTime + buffer.duration, source }
}

// Hook to play PCM16 audio from base64 data with optional device routing
export function useAudioPlayback(sampleRateOrOpts: number | AudioPlaybackOptions = 24000) {
  // Normalize options
  const opts = typeof sampleRateOrOpts === 'number'
    ? { sampleRate: sampleRateOrOpts }
    : sampleRateOrOpts
  const sampleRate = opts.sampleRate || 24000

  // Primary output (speakers) — Web Audio path
  const primaryCtxRef = useRef<AudioContext | null>(null)
  const primaryNextTimeRef = useRef(0)

  // Device for exclusive native output via Rust cpal
  const nativeDeviceRef = useRef('')
  const nativeInitializedRef = useRef(false)

  // When true, use Rust cpal for playback on the specified device only
  const exclusiveRef = useRef(false)

  const getPrimaryContext = useCallback(() => {
    if (!primaryCtxRef.current || primaryCtxRef.current.state === 'closed') {
      primaryCtxRef.current = new AudioContext({ sampleRate })
    }
    return primaryCtxRef.current
  }, [sampleRate])

  // Initialize Rust native output to the exclusive device
  const ensureNativeOutput = useCallback(async (deviceName: string) => {
    if (nativeInitializedRef.current && nativeDeviceRef.current === deviceName) return
    try {
      await api.audio.outputSetPrimary(deviceName)
      nativeDeviceRef.current = deviceName
      nativeInitializedRef.current = true
    } catch (err) {
      console.error('[AudioPlayback] Failed to set native output device:', err)
    }
  }, [])

  // Update output device. exclusive=true routes audio ONLY to this device via Rust cpal.
  const setOutputDevice = useCallback((deviceId: string, exclusive = false) => {
    exclusiveRef.current = exclusive && !!deviceId
    if (exclusive && deviceId) {
      // Will initialize native output on first playback
      nativeDeviceRef.current = deviceId
      nativeInitializedRef.current = false
    } else {
      // Clean up native output if switching back to Web Audio
      if (nativeInitializedRef.current) {
        api.audio.outputStop().catch(() => {})
        nativeInitializedRef.current = false
        nativeDeviceRef.current = ''
      }
    }
  }, [])

  // Schedule a PCM16 base64 chunk for playback
  const playChunk = useCallback(
    (base64Audio: string) => {
      if (exclusiveRef.current && nativeDeviceRef.current) {
        // Exclusive mode: play via Rust cpal on the specific device
        ensureNativeOutput(nativeDeviceRef.current).then(() => {
          api.audio.playPcm(base64Audio).catch((err) =>
            console.error('[AudioPlayback] Native playPcm error:', err)
          )
        })
        return
      }

      // Default: Web Audio on system speaker
      const buffer = decodeBase64PCM(base64Audio, sampleRate)
      const primaryCtx = getPrimaryContext()
      const { endTime } = scheduleBuffer(primaryCtx, buffer, primaryNextTimeRef.current)
      primaryNextTimeRef.current = endTime
    },
    [getPrimaryContext, ensureNativeOutput, sampleRate]
  )

  // Like playChunk, but returns a Promise that resolves when the audio finishes playing.
  const playChunkAsync = useCallback(
    (base64Audio: string): Promise<void> => {
      if (exclusiveRef.current && nativeDeviceRef.current) {
        // Exclusive mode: play via Rust cpal — the command blocks until playback completes
        return ensureNativeOutput(nativeDeviceRef.current).then(() => {
          return api.audio.playPcm(base64Audio).then(() => {})
        })
      }

      // Default: Web Audio on system speaker
      const buffer = decodeBase64PCM(base64Audio, sampleRate)
      const primaryCtx = getPrimaryContext()
      const { endTime, source } = scheduleBuffer(primaryCtx, buffer, primaryNextTimeRef.current)
      primaryNextTimeRef.current = endTime

      return new Promise<void>((resolve) => {
        source.onended = () => resolve()
      })
    },
    [getPrimaryContext, ensureNativeOutput, sampleRate]
  )

  const stop = useCallback(() => {
    if (primaryCtxRef.current) {
      primaryCtxRef.current.close()
      primaryCtxRef.current = null
    }
    primaryNextTimeRef.current = 0

    if (nativeInitializedRef.current) {
      api.audio.outputStop().catch(() => {})
      nativeInitializedRef.current = false
    }
  }, [])

  // Keep setMirrorDevice as alias for backward compat
  return { playChunk, playChunkAsync, stop, setMirrorDevice: setOutputDevice }
}
