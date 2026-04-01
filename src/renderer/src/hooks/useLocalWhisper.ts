import { useCallback, useEffect, useRef, useState } from 'react'
import { MicVAD } from '@ricky0123/vad-web'
import { v4 as uuidv4 } from 'uuid'
import { api, isTauri } from '../lib/tauri-bridge'
import { encodeWavBase64, encodePcm16Base64, encodeSilencePcm16Base64, getOrtWasmConfig } from '../lib/audio-utils'
import { useMeetingStore } from '../stores/meetingStore'
import { useSettingsStore } from '../stores/settingsStore'
import type { MeetingSessionId } from '../types'

const VIRTUAL_DEVICE_PATTERN = /blackhole|loopback|soundflower|zoomaudio|teams audio/i

interface UseLocalWhisperOptions {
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

export function useLocalWhisper(options: UseLocalWhisperOptions) {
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
  const recorderSamplesRef = useRef(0)
  const recorderStartTimeRef = useRef(0)

  const sourceLangRef = useRef(sourceLanguage)
  const targetLangRef = useRef(targetLanguage)
  sourceLangRef.current = sourceLanguage
  targetLangRef.current = targetLanguage

  const { addEntry, finalizeTranslation, setSessionState } = useMeetingStore()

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

    // Send to Rust for local whisper transcription + translation
    api.whisper.transcribe(
      sessionId,
      item.wavBase64,
      sourceLangRef.current,
      targetLangRef.current,
    ).catch((err) => {
      console.error(`[useLocalWhisper:${sessionId}] transcribe error:`, err)
      processingRef.current = false
      processQueue()
    })
  }, [sessionId, addEntry])

  // Register event listeners for whisper transcription/translation
  useEffect(() => {
    const unsubs: Array<() => void> = []

    // Transcript event: original text available immediately from local whisper
    unsubs.push(
      api.whisper.onTranscript(sessionId, ({ text }) => {
        const entryId = currentEntryIdRef.current
        if (entryId && text) {
          const entries = useMeetingStore.getState().sessions[storeSessionId].entries
          const entry = entries.find((e) => e.id === entryId)
          if (entry) {
            entry.originalText = text
          }
          // Persist original text to disk
          api.meeting.updateLastEntry({ originalText: text, entryId, sessionId: storeSessionId })
        }
      })
    )

    // Done event: translation complete
    unsubs.push(
      api.whisper.onDone(sessionId, ({ original, translation }) => {
        const entryId = currentEntryIdRef.current
        if (entryId) {
          if (original) {
            // Ensure original text is set
            const entries = useMeetingStore.getState().sessions[storeSessionId].entries
            const entry = entries.find((e) => e.id === entryId)
            if (entry) {
              entry.originalText = original
            }
            // Finalize translation
            finalizeTranslation(storeSessionId, translation, entryId)
            api.meeting.updateLastEntry({ translatedText: translation, entryId, sessionId: storeSessionId })
            api.meeting.updateLastEntry({ originalText: original, entryId, sessionId: storeSessionId })
          } else {
            // Empty transcript — remove placeholder entry
            const entries = useMeetingStore.getState().sessions[storeSessionId].entries
            const idx = entries.findIndex((e) => e.id === entryId)
            if (idx !== -1) {
              entries.splice(idx, 1)
            }
          }
        }

        processingRef.current = false
        processQueue()
      })
    )

    // Error event
    unsubs.push(
      api.whisper.onError(sessionId, ({ error }) => {
        console.error(`[useLocalWhisper:${sessionId}] Whisper error:`, error)
        processingRef.current = false
        processQueue()
      })
    )

    return () => {
      unsubs.forEach((fn) => fn())
    }
  }, [sessionId, processQueue, finalizeTranslation])

  const start = useCallback(async () => {
    stoppedRef.current = false
    queueRef.current = []
    processingRef.current = false
    recorderSamplesRef.current = 0
    recorderStartTimeRef.current = Date.now()

    try {
      const isVirtual = isTauri() && VIRTUAL_DEVICE_PATTERN.test(deviceId)
      console.log(`[useLocalWhisper:${sessionId}] Starting... device="${deviceId}", isVirtual=${isVirtual}`)

      let stream: MediaStream

      if (isVirtual) {
        // Virtual device: reuse the same native capture pipeline as geminiVad
        const audioCtx = new AudioContext({ sampleRate: 16000 })
        audioContextRef.current = audioCtx

        const dest = audioCtx.createMediaStreamDestination()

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

        // Listen for native PCM chunks (reuse geminiVad native stream events)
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

        const unsub2 = api.geminiVad.onNativeAudioLevel(sessionId, ({ level }) => {
          onAudioLevel(level)
        })
        nativeUnsubs.current.push(unsub2)

        let deviceName = deviceId
        if (isTauri()) {
          try {
            const devices = await api.audio.listInputDevices() as Array<{ name: string }>
            const match = devices.find((d) => d.name === deviceId)
            if (match) deviceName = match.name
          } catch { /* use deviceId as-is */ }
        }

        console.log(`[useLocalWhisper:${sessionId}] Starting native stream: "${deviceName}"`)
        await api.geminiVad.startNativeStream(sessionId, deviceName)

        stream = dest.stream
      } else {
        // Physical mic: use getUserMedia
        let browserDeviceId = deviceId
        if (isTauri() && deviceId) {
          try {
            const mediaDevices = await navigator.mediaDevices.enumerateDevices()
            const audioInputs = mediaDevices.filter((d) => d.kind === 'audioinput')
            const match = audioInputs.find((d) => d.label === deviceId)
              || audioInputs.find((d) => d.label.includes(deviceId) || deviceId.includes(d.label))
            if (match) {
              browserDeviceId = match.deviceId
              console.log(`[useLocalWhisper:${sessionId}] Resolved device: "${deviceId}" → browser id "${match.deviceId}" (label: "${match.label}")`)
            } else {
              console.log(`[useLocalWhisper:${sessionId}] No browser device match for "${deviceId}", available:`, audioInputs.map(d => d.label))
              browserDeviceId = ''
            }
          } catch { /* use deviceId as-is */ }
        }

        console.log(`[useLocalWhisper:${sessionId}] getUserMedia with deviceId="${browserDeviceId || '(default)'}"`)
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
        console.log(`[useLocalWhisper:${sessionId}] getUserMedia OK, tracks: ${stream.getAudioTracks().length}`)
      }

      streamRef.current = stream

      // Initialize MicVAD (same config as geminiVad)
      console.log(`[useLocalWhisper:${sessionId}] Initializing MicVAD...`)

      const { ortConfig } = await getOrtWasmConfig()

      const capturedStream = stream
      const vad = await MicVAD.new({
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
          if (!stoppedRef.current) onAudioLevel(probs.isSpeech * 0.2)
        },
        onSpeechStart: () => {
          console.log(`[useLocalWhisper:${sessionId}] Speech started`)
        },
        onSpeechEnd: (audio: Float32Array) => {
          if (stoppedRef.current || mutedRef.current) return
          console.log(`[useLocalWhisper:${sessionId}] Speech ended, samples=${audio.length}`)

          const wavBase64 = encodeWavBase64(audio, 16000)
          const timestamp = Date.now() - (startTimeRef.current || Date.now()) - (accumulatedPauseRef.current || 0)

          queueRef.current.push({
            id: uuidv4(),
            wavBase64,
            timestamp: Math.max(0, timestamp),
          })
          processQueue()

          // Send raw PCM to recorder with silence padding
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
              console.error(`[useLocalWhisper:${sessionId}] recorder write error:`, e)
            }
          }, 0)
        },
      })

      vadRef.current = vad
      vad.start()
      console.log(`[useLocalWhisper:${sessionId}] MicVAD started`)

      // Start whisper session in Rust (loads model)
      console.log(`[useLocalWhisper:${sessionId}] Starting whisper session...`)
      await api.whisper.start(sessionId)
      console.log(`[useLocalWhisper:${sessionId}] Whisper session started`)

      setSessionState(storeSessionId, 'connected')
      setIsActive(true)
      console.log(`[useLocalWhisper:${sessionId}] Fully connected`)
    } catch (err) {
      console.error(`[useLocalWhisper:${sessionId}] start() FAILED:`, err)
      setSessionState(storeSessionId, 'error')
      throw err
    }
  }, [sessionId, deviceId, onAudioLevel, processQueue, startTimeRef, accumulatedPauseRef, setSessionState])

  const stop = useCallback(async () => {
    stoppedRef.current = true
    queueRef.current = []
    processingRef.current = false

    if (vadRef.current) {
      vadRef.current.pause()
      vadRef.current = null
    }

    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop())
      streamRef.current = null
    }

    if (audioContextRef.current) {
      audioContextRef.current.close().catch(() => {})
      audioContextRef.current = null
    }

    nativeUnsubs.current.forEach((fn) => fn())
    nativeUnsubs.current = []

    try {
      await api.geminiVad.stopNativeStream(sessionId)
    } catch { /* ignore */ }

    try {
      await api.whisper.stop(sessionId)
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
