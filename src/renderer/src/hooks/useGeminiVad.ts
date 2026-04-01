import { useCallback, useEffect, useRef, useState } from 'react'
import { MicVAD } from '@ricky0123/vad-web'
import { v4 as uuidv4 } from 'uuid'
import { api, isTauri } from '../lib/tauri-bridge'
import { encodeWavBase64, encodePcm16Base64, encodeSilencePcm16Base64, getOrtWasmConfig } from '../lib/audio-utils'
import { useMeetingStore } from '../stores/meetingStore'
import { useSettingsStore } from '../stores/settingsStore'
import type { MeetingSessionId } from '../types'

const VIRTUAL_DEVICE_PATTERN = /blackhole|loopback|soundflower|zoomaudio|teams audio/i

interface UseGeminiVadOptions {
  sessionId: string
  targetSessionId?: MeetingSessionId
  sourceLanguage: string
  targetLanguage: string
  deviceId: string
  sampleRate: number
  noiseGateThreshold: number
  onAudioLevel: (level: number) => void
  startTimeRef: React.RefObject<number>
  accumulatedPauseRef: React.RefObject<number>
}

interface QueueItem {
  id: string
  wavBase64: string
  timestamp: number
}

export function useGeminiVad(options: UseGeminiVadOptions) {
  const {
    sessionId,
    sourceLanguage,
    targetLanguage,
    deviceId,
    onAudioLevel,
    startTimeRef,
    accumulatedPauseRef,
  } = options
  const storeSessionId = options.targetSessionId ?? sessionId as MeetingSessionId

  const settings = useSettingsStore.getState().settings

  const [isActive, setIsActive] = useState(false)
  const vadRef = useRef<MicVAD | null>(null)
  const queueRef = useRef<QueueItem[]>([])
  const processingRef = useRef(false)
  const stoppedRef = useRef(false)
  const streamRef = useRef<MediaStream | null>(null)
  const audioContextRef = useRef<AudioContext | null>(null)
  const nativeUnsubs = useRef<Array<() => void>>([])
  const mutedRef = useRef(false)
  // Track recorder position (samples written) to fill silence gaps
  const recorderSamplesRef = useRef(0)
  const recorderStartTimeRef = useRef(0)

  // Refs for latest language values (stable across renders)
  const sourceLangRef = useRef(sourceLanguage)
  const targetLangRef = useRef(targetLanguage)
  sourceLangRef.current = sourceLanguage
  targetLangRef.current = targetLanguage

  const { addEntry, appendTranslationDelta, finalizeTranslation, setSessionState } = useMeetingStore()

  // Current entry being processed
  const currentEntryIdRef = useRef<string>('')

  // Process the next item in the serial queue
  const processQueue = useCallback(() => {
    if (processingRef.current || queueRef.current.length === 0 || stoppedRef.current) return
    processingRef.current = true

    const item = queueRef.current.shift()!
    currentEntryIdRef.current = item.id

    // Add placeholder entry to store
    const entry = {
      id: item.id,
      timestamp: item.timestamp,
      originalText: '',
      translatedText: '',
      sourceLanguage: sourceLangRef.current,
      source: storeSessionId as 'meeting' | 'interpretation',
    }
    addEntry(storeSessionId, entry)
    api.meeting.addEntry(entry, storeSessionId)

    // Send to Rust for Gemini streaming
    api.geminiVad.streamTranscribe(
      sessionId,
      item.wavBase64,
      sourceLangRef.current,
      targetLangRef.current,
    ).catch((err) => {
      console.error(`[useGeminiVad:${sessionId}] streamTranscribe error:`, err)
      processingRef.current = false
      processQueue()
    })
  }, [sessionId, addEntry])

  // Register event listeners for Gemini streaming responses
  useEffect(() => {
    const unsubs: Array<() => void> = []
    let accumulated = ''

    unsubs.push(
      api.geminiVad.onDelta(sessionId, ({ text }) => {
        accumulated += text
        // Try to parse [Original] early for streaming display
        const origMatch = accumulated.match(/\[Original\]:\s*(.+?)(?:\n|$)/)
        if (origMatch) {
          const entryId = currentEntryIdRef.current
          if (entryId) {
            // Update original text in store
            const state = useMeetingStore.getState()
            const entry = state.sessions[storeSessionId].entries.find((e) => e.id === entryId)
            if (entry && !entry.originalText) {
              // Set original text via direct store update
              useMeetingStore.getState().sessions[storeSessionId].entries.forEach((e) => {
                if (e.id === entryId && !e.originalText) {
                  e.originalText = origMatch[1].trim()
                }
              })
            }
          }
        }
        // Show streaming translation text
        const transMatch = accumulated.match(/\[Translation\]:\s*(.*)$/)
        if (transMatch) {
          appendTranslationDelta(storeSessionId, text, currentEntryIdRef.current)
        }
      })
    )

    unsubs.push(
      api.geminiVad.onDone(sessionId, ({ original, translation }) => {
        const entryId = currentEntryIdRef.current
        if (entryId) {
          if (original && original !== '[Empty]') {
            // Update original text
            const state = useMeetingStore.getState()
            const entries = state.sessions[storeSessionId].entries
            const entry = entries.find((e) => e.id === entryId)
            if (entry) {
              entry.originalText = original
            }
            // Finalize translation
            finalizeTranslation(storeSessionId, translation, entryId)
            api.meeting.updateLastEntry({ translatedText: translation, entryId, sessionId: storeSessionId })
            // Also update original text on disk
            api.meeting.updateLastEntry({ originalText: original, entryId, sessionId: storeSessionId })
          } else {
            // Empty/no speech — remove the placeholder entry
            const state = useMeetingStore.getState()
            const entries = state.sessions[storeSessionId].entries
            const idx = entries.findIndex((e) => e.id === entryId)
            if (idx !== -1) {
              entries.splice(idx, 1)
            }
          }
        }

        accumulated = ''
        processingRef.current = false
        processQueue()
      })
    )

    unsubs.push(
      api.geminiVad.onError(sessionId, ({ error }) => {
        console.error(`[useGeminiVad:${sessionId}] Gemini error:`, error)
        accumulated = ''
        processingRef.current = false
        processQueue()
      })
    )

    return () => {
      unsubs.forEach((fn) => fn())
    }
  }, [sessionId, processQueue, appendTranslationDelta, finalizeTranslation])

  const start = useCallback(async () => {
    stoppedRef.current = false
    queueRef.current = []
    processingRef.current = false
    recorderSamplesRef.current = 0
    recorderStartTimeRef.current = Date.now()

    try {
      // Determine if device is virtual
      const isVirtual = isTauri() && VIRTUAL_DEVICE_PATTERN.test(deviceId)
      console.log(`[useGeminiVad:${sessionId}] Starting... device="${deviceId}", isVirtual=${isVirtual}`)

      let stream: MediaStream

      if (isVirtual) {
        // Virtual device: use cpal native capture -> stream PCM to frontend -> synthetic MediaStream
        const audioCtx = new AudioContext({ sampleRate: 16000 })
        audioContextRef.current = audioCtx

        const dest = audioCtx.createMediaStreamDestination()

        // Create a ScriptProcessorNode to feed native PCM into the audio graph
        const bufferSize = 4096
        const scriptNode = audioCtx.createScriptProcessor(bufferSize, 1, 1)
        const pendingChunks: Float32Array[] = []

        scriptNode.onaudioprocess = (e) => {
          const output = e.outputBuffer.getChannelData(0)
          let written = 0
          while (written < output.length && pendingChunks.length > 0) {
            const chunk = pendingChunks[0]
            const available = chunk.length
            const needed = output.length - written
            if (available <= needed) {
              output.set(chunk, written)
              written += available
              pendingChunks.shift()
            } else {
              output.set(chunk.subarray(0, needed), written)
              pendingChunks[0] = chunk.subarray(needed)
              written += needed
            }
          }
          for (let i = written; i < output.length; i++) {
            output[i] = 0
          }
        }

        scriptNode.connect(dest)
        const gainNode = audioCtx.createGain()
        gainNode.gain.value = 0
        scriptNode.connect(gainNode)
        gainNode.connect(audioCtx.destination)

        // Listen for native PCM chunks
        const unsub1 = api.geminiVad.onNativeAudioChunk(sessionId, ({ audio }) => {
          const binary = atob(audio)
          const bytes = new Uint8Array(binary.length)
          for (let i = 0; i < binary.length; i++) {
            bytes[i] = binary.charCodeAt(i)
          }
          const int16 = new Int16Array(bytes.buffer)
          const float32 = new Float32Array(int16.length)
          for (let i = 0; i < int16.length; i++) {
            float32[i] = int16[i] / 32768.0
          }
          pendingChunks.push(float32)
        })
        nativeUnsubs.current.push(unsub1)

        // Listen for audio level
        const unsub2 = api.geminiVad.onNativeAudioLevel(sessionId, ({ level }) => {
          onAudioLevel(level)
        })
        nativeUnsubs.current.push(unsub2)

        // Resolve device name from ID
        let deviceName = deviceId
        if (isTauri()) {
          try {
            const devices = await api.audio.listInputDevices() as Array<{ name: string }>
            const match = devices.find((d) => d.name === deviceId)
            if (match) deviceName = match.name
          } catch { /* use deviceId as-is */ }
        }

        // Start native capture
        console.log(`[useGeminiVad:${sessionId}] Starting native stream: "${deviceName}"`)
        await api.geminiVad.startNativeStream(sessionId, deviceName)

        stream = dest.stream
      } else {
        // Physical mic: use getUserMedia
        let browserDeviceId = deviceId
        if (isTauri() && deviceId) {
          try {
            const mediaDevices = await navigator.mediaDevices.enumerateDevices()
            const audioInputs = mediaDevices.filter((d) => d.kind === 'audioinput')
            // Try exact match first, then substring match
            const match = audioInputs.find((d) => d.label === deviceId)
              || audioInputs.find((d) => d.label.includes(deviceId) || deviceId.includes(d.label))
            if (match) {
              browserDeviceId = match.deviceId
              console.log(`[useGeminiVad:${sessionId}] Resolved device: "${deviceId}" → browser id "${match.deviceId}" (label: "${match.label}")`)
            } else {
              console.log(`[useGeminiVad:${sessionId}] No browser device match for "${deviceId}", available:`, audioInputs.map(d => d.label))
              // Fall back to default device
              browserDeviceId = ''
            }
          } catch { /* use deviceId as-is */ }
        }

        console.log(`[useGeminiVad:${sessionId}] getUserMedia with deviceId="${browserDeviceId || '(default)'}"`)
        const mediaStream = await navigator.mediaDevices.getUserMedia({
          audio: browserDeviceId
            ? {
                deviceId: { exact: browserDeviceId },
                channelCount: 1,
                sampleRate: { ideal: 16000 },
                echoCancellation: true,
                noiseSuppression: true,
                autoGainControl: true,
              }
            : {
                channelCount: 1,
                sampleRate: { ideal: 16000 },
                echoCancellation: true,
                noiseSuppression: true,
                autoGainControl: true,
              },
        })
        stream = mediaStream
        console.log(`[useGeminiVad:${sessionId}] getUserMedia OK, tracks: ${stream.getAudioTracks().length}`)
      }

      streamRef.current = stream

      // Initialize MicVAD
      console.log(`[useGeminiVad:${sessionId}] Initializing MicVAD...`)

      // Fetch ORT WASM config (blob URL workaround for Tauri's WKWebView)
      const { ortConfig } = await getOrtWasmConfig()

      const capturedStream = stream
      const vad = await MicVAD.new({
        // Provide our own stream instead of letting MicVAD call getUserMedia
        getStream: async () => capturedStream,
        pauseStream: async (s) => { s.getTracks().forEach((t) => (t.enabled = false)) },
        resumeStream: async (s) => { s.getTracks().forEach((t) => (t.enabled = true)); return s },
        model: 'v5',
        baseAssetPath: '/',
        ortConfig,
        positiveSpeechThreshold: settings.audio.localVadPositiveThreshold,
        negativeSpeechThreshold: settings.audio.localVadNegativeThreshold,
        redemptionFrames: settings.audio.localVadRedemptionFrames,
        minSpeechFrames: settings.audio.localVadMinSpeechFrames,
        preSpeechPadFrames: settings.audio.localVadPreSpeechPadFrames,
        onFrameProcessed: (probs: { isSpeech: number }) => {
          // Scale to match AudioLevelMeter (which does level * 5 internally)
          if (!stoppedRef.current) onAudioLevel(probs.isSpeech * 0.2)
        },
        onSpeechStart: () => {
          console.log(`[useGeminiVad:${sessionId}] Speech started`)
        },
        onSpeechEnd: (audio: Float32Array) => {
          if (stoppedRef.current || mutedRef.current) return
          console.log(`[useGeminiVad:${sessionId}] Speech ended, samples=${audio.length}`)

          const wavBase64 = encodeWavBase64(audio, 16000)
          const timestamp = Date.now() - (startTimeRef.current || Date.now()) - (accumulatedPauseRef.current || 0)

          queueRef.current.push({
            id: uuidv4(),
            wavBase64,
            timestamp: Math.max(0, timestamp),
          })
          processQueue()

          // Send raw PCM to recorder with silence padding (async, non-blocking)
          const speechSamples = audio
          const speechTime = Date.now()
          setTimeout(() => {
            try {
              const elapsedMs = speechTime - recorderStartTimeRef.current - (accumulatedPauseRef.current || 0)
              const expectedSamples = Math.floor((elapsedMs / 1000) * 16000)
              const silenceSamples = Math.max(0, expectedSamples - recorderSamplesRef.current)

              if (silenceSamples > 0) {
                const CHUNK = 16000
                let remaining = silenceSamples
                while (remaining > 0) {
                  const n = Math.min(remaining, CHUNK)
                  api.meeting.writeRecorderChunk(storeSessionId, encodeSilencePcm16Base64(n)).catch(() => {})
                  remaining -= n
                }
                recorderSamplesRef.current += silenceSamples
              }

              api.meeting.writeRecorderChunk(storeSessionId, encodePcm16Base64(speechSamples)).catch(() => {})
              recorderSamplesRef.current += speechSamples.length
            } catch (e) {
              console.error(`[useGeminiVad:${sessionId}] recorder write error:`, e)
            }
          }, 0)
        },
      })

      vadRef.current = vad
      vad.start()
      console.log(`[useGeminiVad:${sessionId}] MicVAD started`)

      // Start Gemini session in Rust
      console.log(`[useGeminiVad:${sessionId}] Starting Gemini session...`)
      await api.geminiVad.start(sessionId)
      console.log(`[useGeminiVad:${sessionId}] Gemini session started`)

      setSessionState(storeSessionId, 'connected')
      setIsActive(true)
      console.log(`[useGeminiVad:${sessionId}] Fully connected`)
    } catch (err) {
      console.error(`[useGeminiVad:${sessionId}] start() FAILED:`, err)
      // Still mark as connected so the user can see it attempted
      // and clean up on stop
      setSessionState(storeSessionId, 'error')
      throw err
    }
  }, [sessionId, deviceId, onAudioLevel, processQueue, startTimeRef, accumulatedPauseRef, setSessionState])

  const stop = useCallback(async () => {
    stoppedRef.current = true
    queueRef.current = []
    processingRef.current = false

    // Destroy VAD
    if (vadRef.current) {
      vadRef.current.pause()
      vadRef.current = null
    }

    // Stop media stream
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop())
      streamRef.current = null
    }

    // Close AudioContext
    if (audioContextRef.current) {
      audioContextRef.current.close().catch(() => {})
      audioContextRef.current = null
    }

    // Clean up native listeners
    nativeUnsubs.current.forEach((fn) => fn())
    nativeUnsubs.current = []

    // Stop native stream if running
    try {
      await api.geminiVad.stopNativeStream(sessionId)
    } catch { /* ignore */ }

    // Stop Gemini session
    try {
      await api.geminiVad.stop(sessionId)
    } catch { /* ignore */ }

    setSessionState(storeSessionId, 'disconnected')
    setIsActive(false)
  }, [sessionId, storeSessionId, setSessionState])

  const setMuted = useCallback((muted: boolean) => {
    mutedRef.current = muted
  }, [])

  return {
    start,
    stop,
    isActive,
    setMuted,
  }
}
