import { useRef, useCallback } from 'react'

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

// Hook to play PCM16 audio from base64 data with optional dual output
export function useAudioPlayback(sampleRateOrOpts: number | AudioPlaybackOptions = 24000) {
  // Normalize options
  const opts = typeof sampleRateOrOpts === 'number'
    ? { sampleRate: sampleRateOrOpts }
    : sampleRateOrOpts
  const sampleRate = opts.sampleRate || 24000

  // Primary output (speakers)
  const primaryCtxRef = useRef<AudioContext | null>(null)
  const primaryNextTimeRef = useRef(0)

  // Mirror output (virtual device for Teams/Zoom)
  const mirrorCtxRef = useRef<AudioContext | null>(null)
  const mirrorNextTimeRef = useRef(0)
  const mirrorDeviceIdRef = useRef(opts.mirrorDeviceId || '')

  const getPrimaryContext = useCallback(() => {
    if (!primaryCtxRef.current || primaryCtxRef.current.state === 'closed') {
      primaryCtxRef.current = new AudioContext({ sampleRate })
    }
    return primaryCtxRef.current
  }, [sampleRate])

  const getMirrorContext = useCallback(async (deviceId: string): Promise<AudioContext | null> => {
    if (!deviceId) return null

    // Reuse existing context if device hasn't changed
    if (mirrorCtxRef.current && mirrorCtxRef.current.state !== 'closed' && mirrorDeviceIdRef.current === deviceId) {
      return mirrorCtxRef.current
    }

    // Close old mirror context if device changed
    if (mirrorCtxRef.current && mirrorCtxRef.current.state !== 'closed') {
      mirrorCtxRef.current.close()
    }

    try {
      const ctx = new AudioContext({ sampleRate })
      // Route audio to the virtual device
      // setSinkId is available in Chromium 110+
      if ('setSinkId' in ctx) {
        await (ctx as AudioContext & { setSinkId: (id: string) => Promise<void> }).setSinkId(deviceId)
      }
      mirrorCtxRef.current = ctx
      mirrorDeviceIdRef.current = deviceId
      mirrorNextTimeRef.current = 0
      return ctx
    } catch (err) {
      console.error('[AudioPlayback] Failed to create mirror context:', err)
      return null
    }
  }, [sampleRate])

  // Update mirror device ID without recreating context immediately
  const setMirrorDevice = useCallback((deviceId: string) => {
    mirrorDeviceIdRef.current = deviceId
    // Close stale mirror context so next playChunk creates a fresh one
    if (mirrorCtxRef.current && mirrorCtxRef.current.state !== 'closed') {
      mirrorCtxRef.current.close()
      mirrorCtxRef.current = null
      mirrorNextTimeRef.current = 0
    }
  }, [])

  // Schedule a PCM16 base64 chunk for playback on primary + optional mirror
  const playChunk = useCallback(
    (base64Audio: string) => {
      const buffer = decodeBase64PCM(base64Audio, sampleRate)

      // Play on primary (speakers)
      const primaryCtx = getPrimaryContext()
      const { endTime } = scheduleBuffer(primaryCtx, buffer, primaryNextTimeRef.current)
      primaryNextTimeRef.current = endTime

      // Play on mirror device (if set)
      const mirrorId = mirrorDeviceIdRef.current
      if (mirrorId) {
        getMirrorContext(mirrorId).then((mirrorCtx) => {
          if (mirrorCtx) {
            const { endTime: mirrorEnd } = scheduleBuffer(mirrorCtx, buffer, mirrorNextTimeRef.current)
            mirrorNextTimeRef.current = mirrorEnd
          }
        })
      }
    },
    [getPrimaryContext, getMirrorContext, sampleRate]
  )

  // Like playChunk, but returns a Promise that resolves when the audio finishes playing.
  // Used by meeting TTS to ensure sentences play in order.
  const playChunkAsync = useCallback(
    (base64Audio: string): Promise<void> => {
      const buffer = decodeBase64PCM(base64Audio, sampleRate)

      const primaryCtx = getPrimaryContext()
      const { endTime, source } = scheduleBuffer(primaryCtx, buffer, primaryNextTimeRef.current)
      primaryNextTimeRef.current = endTime

      const mirrorId = mirrorDeviceIdRef.current
      if (mirrorId) {
        getMirrorContext(mirrorId).then((mirrorCtx) => {
          if (mirrorCtx) {
            const { endTime: mirrorEnd } = scheduleBuffer(mirrorCtx, buffer, mirrorNextTimeRef.current)
            mirrorNextTimeRef.current = mirrorEnd
          }
        })
      }

      return new Promise<void>((resolve) => {
        source.onended = () => resolve()
      })
    },
    [getPrimaryContext, getMirrorContext, sampleRate]
  )

  const stop = useCallback(() => {
    if (primaryCtxRef.current) {
      primaryCtxRef.current.close()
      primaryCtxRef.current = null
    }
    primaryNextTimeRef.current = 0

    if (mirrorCtxRef.current) {
      mirrorCtxRef.current.close()
      mirrorCtxRef.current = null
    }
    mirrorNextTimeRef.current = 0
  }, [])

  return { playChunk, playChunkAsync, stop, setMirrorDevice }
}
