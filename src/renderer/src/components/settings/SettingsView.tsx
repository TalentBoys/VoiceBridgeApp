import { useCallback, useEffect, useRef, useState } from 'react'
import { Check, ChevronDown, ChevronRight, Download, ExternalLink, Eye, EyeOff, FolderOpen, Loader2, Mic, Play, Plus, RefreshCw, Square, RotateCcw, Trash2, X, Activity } from 'lucide-react'
import { open } from '@tauri-apps/plugin-dialog'
import { useSettingsStore } from '../../stores/settingsStore'
import { useAudioDevices } from '../../hooks/useAudioDevices'
import { useTranslation, type Locale } from '../../i18n'
import { api, isTauri } from '../../lib/tauri-bridge'
import { getOrtWasmConfig, encodeWavBase64 } from '../../lib/audio-utils'
import {
  SUPPORTED_LANGUAGES,
  SUMMARY_MODELS,
  TRANSLATION_MODELS,
  TTS_VOICES,
  WHISPER_MODELS,
  DEFAULT_REALTIME_PROMPT,
  DEFAULT_FALLBACK_PROMPT,
  DEFAULT_GEMINI_VAD_PROMPT
} from '../../lib/constants'

// Language options for the display language selector
const DISPLAY_LANGUAGE_OPTIONS: Array<{ value: string; label: string }> = [
  { value: 'auto', label: 'Auto Detect' },
  { value: 'zh-CN', label: '简体中文' },
  { value: 'en', label: 'English' },
  { value: 'ja', label: '日本語' }
]

export function SettingsView() {
  const { settings, loaded, loadSettings, updateSettings } = useSettingsStore()
  const { devices, outputDevices, hasVirtualDevice, virtualDevices, refresh: refreshDevices, loading: devicesLoading } = useAudioDevices()
  const { t, setLocale } = useTranslation()

  // Toggle visibility of the API key field
  const [showTtsApiKey, setShowTtsApiKey] = useState(false)
  // Toggle visibility of the system audio setup guide
  const [showSystemAudioGuide, setShowSystemAudioGuide] = useState(false)

  // Qwen TTS speaker management
  const [qwenSpeakers, setQwenSpeakers] = useState<string[]>([])
  const [loadingSpeakers, setLoadingSpeakers] = useState(false)
  const [showSpeakerRegistration, setShowSpeakerRegistration] = useState(false)
  const [newSpeakerName, setNewSpeakerName] = useState('')
  const [newSpeakerRefText, setNewSpeakerRefText] = useState('')
  const [registeringStatus, setRegisteringStatus] = useState<'idle' | 'loading' | 'success' | 'error'>('idle')

  // TTS test state
  const [ttsTestStatus, setTtsTestStatus] = useState<'idle' | 'loading' | 'playing' | 'error'>('idle')
  const [ttsTestText, setTtsTestText] = useState('你好，这是一段TTS语音合成测试。Hello, this is a TTS test.')
  const [ttsLogs, setTtsLogs] = useState<string[]>([])
  const ttsTestCtxRef = useRef<AudioContext | null>(null)
  const ttsLogRef = useRef<HTMLPreElement | null>(null)
  const [ttsTestOutputDevice, setTtsTestOutputDevice] = useState('')

  // Recording state for speaker registration
  const [recordedAudioBlob, setRecordedAudioBlob] = useState<Blob | null>(null)
  const [isRecording, setIsRecording] = useState(false)
  const [recordingDuration, setRecordingDuration] = useState(0)
  const [cloneRecordDevice, setCloneRecordDevice] = useState('')
  const [cloneRecordLevel, setCloneRecordLevel] = useState(0)
  const cloneAnalyserRef = useRef<{ interval: ReturnType<typeof setInterval>; ctx: AudioContext } | null>(null)
  const mediaRecorderRef = useRef<MediaRecorder | null>(null)
  const recordingTimerRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const audioChunksRef = useRef<Blob[]>([])
  const audioPreviewRef = useRef<HTMLAudioElement | null>(null)

  // VAD test state
  const [vadTestRunning, setVadTestRunning] = useState(false)
  const [vadTestDevice, setVadTestDevice] = useState('')
  const [vadTestLevel, setVadTestLevel] = useState(0)
  const [vadTestLogs, setVadTestLogs] = useState<string[]>([])
  const [vadSegmentCount, setVadSegmentCount] = useState(0)
  const vadRef = useRef<import('@ricky0123/vad-web').MicVAD | null>(null)
  const vadStreamRef = useRef<MediaStream | null>(null)
  const vadAudioCtxRef = useRef<AudioContext | null>(null)
  const vadStoppedRef = useRef(true)
  const vadNativeUnsubsRef = useRef<Array<() => void>>([])
  const vadLogRef = useRef<HTMLPreElement | null>(null)
  const [vadTestSpeechProb, setVadTestSpeechProb] = useState(0)

  // Whisper test state (extends VAD test when in localWhisper mode)
  const isWhisperMode = settings.translation.translationMethod === 'localWhisper'
  const [whisperModelExists, setWhisperModelExists] = useState(false)
  const whisperTranscribingRef = useRef(false)
  const whisperModelLoadedRef = useRef(false)
  const whisperUnsubsRef = useRef<Array<() => void>>([])

  // Check whisper model status when in whisper mode
  useEffect(() => {
    if (!isWhisperMode) return
    const model = settings.whisper?.model || 'base'
    const checkModel = () => {
      api.whisper.checkModel(model)
        .then(({ exists }) => setWhisperModelExists(exists))
        .catch(() => setWhisperModelExists(false))
    }
    checkModel()
    // Re-check when a model is downloaded or deleted
    const unsub1 = api.whisper.onDownloadDone(() => checkModel())
    const unsub2 = api.whisper.onDownloadError(() => checkModel())
    return () => { unsub1(); unsub2() }
  }, [isWhisperMode, settings.whisper?.model])

  useEffect(() => {
    if (!loaded) {
      loadSettings()
    }
  }, [loaded, loadSettings])

  const isQwenTTS = !!settings.api.ttsUrl

  // Fetch Qwen speakers when TTS URL is configured
  useEffect(() => {
    if (isQwenTTS && loaded) {
      fetchSpeakers()
    }
  }, [isQwenTTS, loaded, settings.api.ttsUrl])

  // Cleanup VAD test on unmount or when switching away from localVadGemini
  useEffect(() => {
    if (settings.translation.translationMethod !== 'localVadGemini' && settings.translation.translationMethod !== 'localWhisper' && vadTestRunning) {
      handleVadTestStop()
    }
  }, [settings.translation.translationMethod])

  useEffect(() => {
    return () => {
      if (vadRef.current) {
        vadRef.current.pause()
        vadRef.current = null
      }
      if (vadStreamRef.current) {
        vadStreamRef.current.getTracks().forEach((t) => t.stop())
        vadStreamRef.current = null
      }
      if (vadAudioCtxRef.current) {
        vadAudioCtxRef.current.close().catch(() => {})
        vadAudioCtxRef.current = null
      }
      vadNativeUnsubsRef.current.forEach((fn) => fn())
      vadNativeUnsubsRef.current = []
      vadStoppedRef.current = true
      // Whisper cleanup
      whisperUnsubsRef.current.forEach((fn) => fn())
      whisperUnsubsRef.current = []
      whisperModelLoadedRef.current = false
      whisperTranscribingRef.current = false
      if (isTauri()) {
        api.whisper.stop('whisper-test').catch(() => {})
      }
    }
  }, [])

  function fetchSpeakers() {
    setLoadingSpeakers(true)
    api.tts.listSpeakers()
      .then((result) => setQwenSpeakers([...(result.builtin || []), ...(result.cached || [])]))
      .catch(() => setQwenSpeakers([]))
      .finally(() => setLoadingSpeakers(false))
  }

  async function handleRegisterSpeaker() {
    if (!newSpeakerName || !newSpeakerRefText || !recordedAudioBlob) return
    setRegisteringStatus('loading')
    try {
      // Convert recorded audio blob (mp4/webm) to WAV via AudioContext for server compatibility
      const arrayBuffer = await recordedAudioBlob.arrayBuffer()
      const audioCtx = new AudioContext()
      const audioBuffer = await audioCtx.decodeAudioData(arrayBuffer)
      await audioCtx.close()

      // Encode as WAV (PCM16 mono)
      const numFrames = audioBuffer.length
      const sampleRate = audioBuffer.sampleRate
      const channelData = audioBuffer.getChannelData(0)
      // WAV header: 44 bytes + PCM16 data
      const wavLength = 44 + numFrames * 2
      const wav = new ArrayBuffer(wavLength)
      const view = new DataView(wav)
      // RIFF header
      view.setUint32(0, 0x52494646, false) // "RIFF"
      view.setUint32(4, wavLength - 8, true)
      view.setUint32(8, 0x57415645, false) // "WAVE"
      // fmt chunk
      view.setUint32(12, 0x666d7420, false) // "fmt "
      view.setUint32(16, 16, true) // chunk size
      view.setUint16(20, 1, true) // PCM
      view.setUint16(22, 1, true) // mono
      view.setUint32(24, sampleRate, true)
      view.setUint32(28, sampleRate * 2, true) // byte rate
      view.setUint16(32, 2, true) // block align
      view.setUint16(34, 16, true) // bits per sample
      // data chunk
      view.setUint32(36, 0x64617461, false) // "data"
      view.setUint32(40, numFrames * 2, true)
      for (let i = 0; i < numFrames; i++) {
        const s = Math.max(-1, Math.min(1, channelData[i]))
        view.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7FFF, true)
      }

      const uint8 = new Uint8Array(wav)
      let binary = ''
      for (let i = 0; i < uint8.length; i++) {
        binary += String.fromCharCode(uint8[i])
      }
      const base64 = btoa(binary)
      await api.tts.registerSpeaker(newSpeakerName, base64, newSpeakerRefText)
      setRegisteringStatus('success')
      // Auto-select the new speaker
      updateSettings({ audio: { ...settings.audio, ttsVoice: newSpeakerName } })
      // Reset form
      setNewSpeakerName('')
      setNewSpeakerRefText('')
      setRecordedAudioBlob(null)
      setRecordingDuration(0)
      setShowSpeakerRegistration(false)
      // Refresh speaker list
      fetchSpeakers()
      setTimeout(() => setRegisteringStatus('idle'), 3000)
    } catch (err) {
      console.error('Speaker registration failed:', err)
      setRegisteringStatus('error')
      setTimeout(() => setRegisteringStatus('idle'), 3000)
    }
  }

  const startRecording = useCallback(async () => {
    try {
      // Resolve browser deviceId from app device name
      let browserDeviceId = ''
      const selectedDevice = cloneRecordDevice || settings.audio.inputDeviceId
      if (isTauri() && selectedDevice) {
        try {
          const mediaDevices = await navigator.mediaDevices.enumerateDevices()
          const audioInputs = mediaDevices.filter((d) => d.kind === 'audioinput')
          const match = audioInputs.find((d) => d.label === selectedDevice)
            || audioInputs.find((d) => d.label.includes(selectedDevice) || selectedDevice.includes(d.label))
          if (match) browserDeviceId = match.deviceId
        } catch { /* fallback to default */ }
      }

      const audioConstraints: MediaTrackConstraints = browserDeviceId
        ? { deviceId: { exact: browserDeviceId }, echoCancellation: true, noiseSuppression: true, autoGainControl: true }
        : { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
      const stream = await navigator.mediaDevices.getUserMedia({ audio: audioConstraints })

      // Audio level metering
      const levelCtx = new AudioContext()
      const levelSource = levelCtx.createMediaStreamSource(stream)
      const analyser = levelCtx.createAnalyser()
      analyser.fftSize = 2048
      levelSource.connect(analyser)
      const levelData = new Float32Array(analyser.fftSize)
      const levelInterval = setInterval(() => {
        analyser.getFloatTimeDomainData(levelData)
        let sum = 0
        for (let i = 0; i < levelData.length; i++) sum += levelData[i] * levelData[i]
        setCloneRecordLevel(Math.sqrt(sum / levelData.length))
      }, 100)
      cloneAnalyserRef.current = { interval: levelInterval, ctx: levelCtx }

      // Safari/WKWebView doesn't support webm — use mp4 (aac) if available
      const mimeType = MediaRecorder.isTypeSupported('audio/mp4') ? 'audio/mp4'
        : MediaRecorder.isTypeSupported('audio/webm') ? 'audio/webm'
        : ''
      const mediaRecorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream)
      audioChunksRef.current = []
      mediaRecorderRef.current = mediaRecorder

      mediaRecorder.ondataavailable = (e) => {
        if (e.data.size > 0) audioChunksRef.current.push(e.data)
      }
      mediaRecorder.onstop = () => {
        const actualMime = mediaRecorder.mimeType || 'audio/mp4'
        const blob = new Blob(audioChunksRef.current, { type: actualMime })
        setRecordedAudioBlob(blob)
        stream.getTracks().forEach((t) => t.stop())
      }

      mediaRecorder.start()
      setIsRecording(true)
      setRecordingDuration(0)
      setRecordedAudioBlob(null)
      recordingTimerRef.current = setInterval(() => {
        setRecordingDuration((d) => d + 1)
      }, 1000)
    } catch (err) {
      console.error('Failed to start recording:', err)
    }
  }, [cloneRecordDevice, settings.audio.inputDeviceId])

  const stopRecording = useCallback(() => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop()
    }
    setIsRecording(false)
    setCloneRecordLevel(0)
    if (cloneAnalyserRef.current) {
      clearInterval(cloneAnalyserRef.current.interval)
      cloneAnalyserRef.current.ctx.close().catch(() => {})
      cloneAnalyserRef.current = null
    }
    if (recordingTimerRef.current) {
      clearInterval(recordingTimerRef.current)
      recordingTimerRef.current = null
    }
  }, [])

  const playRecording = useCallback(async () => {
    if (!recordedAudioBlob) return
    if (audioPreviewRef.current) {
      audioPreviewRef.current.pause()
    }
    try {
      const arrayBuffer = await recordedAudioBlob.arrayBuffer()
      const audioCtx = new AudioContext()
      if (audioCtx.state === 'suspended') await audioCtx.resume()
      const audioBuffer = await audioCtx.decodeAudioData(arrayBuffer)
      const source = audioCtx.createBufferSource()
      source.buffer = audioBuffer
      source.connect(audioCtx.destination)
      source.onended = () => audioCtx.close()
      source.start()
    } catch (e) {
      console.error('Audio playback error:', e)
    }
  }, [recordedAudioBlob])

  const discardRecording = useCallback(() => {
    setRecordedAudioBlob(null)
    setRecordingDuration(0)
  }, [])

  if (!loaded) {
    return (
      <div className="flex items-center justify-center h-full text-muted-foreground">
        {t('common.loading')}
      </div>
    )
  }

  // Handle display language change, updating both settings and active locale
  function handleLanguageChange(value: string) {
    updateSettings({ language: value })
    if (value !== 'auto') {
      setLocale(value as Locale)
    }
  }

  // Open folder picker for recording directory
  async function handleBrowseRecordingDir() {
    const selected = await open({ directory: true, multiple: false })
    if (selected) {
      updateSettings({
        meeting: { ...settings.meeting, recordingDirectory: selected as string }
      })
    }
  }

  // VAD test helpers
  const VIRTUAL_DEVICE_PATTERN = /blackhole|loopback|soundflower|zoomaudio|teams audio/i

  function vadLog(msg: string) {
    const ts = new Date().toLocaleTimeString('en-US', { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit', fractionalSecondDigits: 3 } as Intl.DateTimeFormatOptions)
    setVadTestLogs(prev => [...prev, `[${ts}] ${msg}`])
    setTimeout(() => vadLogRef.current?.scrollTo(0, vadLogRef.current.scrollHeight), 0)
  }

  async function handleVadTestStart() {
    const testDeviceId = vadTestDevice || settings.audio.inputDeviceId
    setVadTestLogs([])
    setVadSegmentCount(0)
    setVadTestLevel(0)
    vadStoppedRef.current = false

    try {
      const isVirtual = isTauri() && VIRTUAL_DEVICE_PATTERN.test(testDeviceId)
      vadLog(`Device: "${testDeviceId || '(default)'}", virtual=${isVirtual}`)

      let stream: MediaStream

      if (isVirtual) {
        // Virtual device: native cpal capture -> synthetic MediaStream
        const audioCtx = new AudioContext({ sampleRate: 16000 })
        vadAudioCtxRef.current = audioCtx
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
          for (let i = written; i < output.length; i++) output[i] = 0
        }

        scriptNode.connect(dest)
        const gainNode = audioCtx.createGain()
        gainNode.gain.value = 0
        scriptNode.connect(gainNode)
        gainNode.connect(audioCtx.destination)

        const unsub1 = api.geminiVad.onNativeAudioChunk('vad-test', ({ audio }) => {
          const binary = atob(audio)
          const bytes = new Uint8Array(binary.length)
          for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
          const int16 = new Int16Array(bytes.buffer)
          const float32 = new Float32Array(int16.length)
          for (let i = 0; i < int16.length; i++) float32[i] = int16[i] / 32768.0
          pendingChunks.push(float32)
        })
        vadNativeUnsubsRef.current.push(unsub1)

        const unsub2 = api.geminiVad.onNativeAudioLevel('vad-test', ({ level }) => {
          if (!vadStoppedRef.current) setVadTestLevel(level)
        })
        vadNativeUnsubsRef.current.push(unsub2)

        let deviceName = testDeviceId
        if (isTauri()) {
          try {
            const devs = await api.audio.listInputDevices() as Array<{ name: string }>
            const match = devs.find((d) => d.name === testDeviceId)
            if (match) deviceName = match.name
          } catch { /* use as-is */ }
        }

        vadLog(`Starting native capture: "${deviceName}"`)
        await api.geminiVad.startNativeStream('vad-test', deviceName)
        stream = dest.stream
      } else {
        // Physical mic: getUserMedia
        let browserDeviceId = testDeviceId
        if (isTauri() && testDeviceId) {
          try {
            const mediaDevices = await navigator.mediaDevices.enumerateDevices()
            const audioInputs = mediaDevices.filter((d) => d.kind === 'audioinput')
            const match = audioInputs.find((d) => d.label === testDeviceId)
              || audioInputs.find((d) => d.label.includes(testDeviceId) || testDeviceId.includes(d.label))
            if (match) {
              browserDeviceId = match.deviceId
              vadLog(`Resolved: "${testDeviceId}" → "${match.label}"`)
            } else {
              vadLog(`No browser match for "${testDeviceId}", using default`)
              browserDeviceId = ''
            }
          } catch { /* use as-is */ }
        }

        vadLog(`getUserMedia deviceId="${browserDeviceId || '(default)'}"`)
        const mediaStream = await navigator.mediaDevices.getUserMedia({
          audio: browserDeviceId
            ? { deviceId: { exact: browserDeviceId }, channelCount: 1, sampleRate: { ideal: 16000 }, echoCancellation: true, noiseSuppression: true, autoGainControl: true }
            : { channelCount: 1, sampleRate: { ideal: 16000 }, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        })
        stream = mediaStream
        vadLog(`getUserMedia OK, tracks=${stream.getAudioTracks().length}`)

        // Level metering
        const audioCtx = new AudioContext({ sampleRate: 16000 })
        vadAudioCtxRef.current = audioCtx
        const source = audioCtx.createMediaStreamSource(stream)
        const analyser = audioCtx.createAnalyser()
        analyser.fftSize = 2048
        source.connect(analyser)
        const dataArray = new Float32Array(analyser.fftSize)
        const levelInterval = setInterval(() => {
          if (vadStoppedRef.current) { clearInterval(levelInterval); return }
          analyser.getFloatTimeDomainData(dataArray)
          let sum = 0
          for (let i = 0; i < dataArray.length; i++) sum += dataArray[i] * dataArray[i]
          setVadTestLevel(Math.sqrt(sum / dataArray.length))
        }, 100)
      }

      vadStreamRef.current = stream

      // Init MicVAD
      vadLog('Initializing MicVAD (Silero v5)...')
      const capturedStream = stream
      let segCount = 0

      // Fetch ORT WASM config (blob URL workaround for Tauri's WKWebView)
      const { ortConfig } = await getOrtWasmConfig()
      vadLog('ORT WASM config ready (blob URL)')

      const { MicVAD } = await import('@ricky0123/vad-web')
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
          if (!vadStoppedRef.current) setVadTestSpeechProb(probs.isSpeech)
        },
        onSpeechStart: () => {
          vadLog(`🎙 ${t('settings.vadTest.speechStart')}`)
        },
        onSpeechEnd: (audio: Float32Array) => {
          if (vadStoppedRef.current) return
          segCount++
          const durationMs = Math.round((audio.length / 16000) * 1000)
          vadLog(`✂ ${t('settings.vadTest.speechEnd')} #${segCount}: ${audio.length} ${t('settings.vadTest.samples')}, ${t('settings.vadTest.duration')}=${durationMs}ms`)
          setVadSegmentCount(segCount)

          // Whisper transcription when in localWhisper mode
          if (whisperModelLoadedRef.current && !whisperTranscribingRef.current) {
            whisperTranscribingRef.current = true
            vadLog(`⏳ ${t('settings.whisperTest.transcribing')}`)
            const wavBase64 = encodeWavBase64(audio, 16000)
            const srcLang = settings.translation.sourceLanguage
            api.whisper.transcribe('whisper-test', wavBase64, srcLang)
              .catch((err: unknown) => {
                vadLog(`Whisper ERROR: ${err instanceof Error ? err.message : String(err)}`)
                whisperTranscribingRef.current = false
              })
          }
        },
      })

      vad.start()
      vadRef.current = vad
      setVadTestRunning(true)
      vadLog('MicVAD started. Listening for speech...')

      // Load whisper model when in localWhisper mode
      if (isWhisperMode) {
        vadLog(t('settings.whisperTest.modelLoading'))
        try {
          await api.whisper.start('whisper-test')
          whisperModelLoadedRef.current = true
          vadLog(t('settings.whisperTest.modelLoaded'))
        } catch (err) {
          vadLog(`Whisper ERROR: ${err instanceof Error ? err.message : String(err)}`)
          whisperModelLoadedRef.current = false
        }

        // Subscribe to whisper events
        const unsub1 = api.whisper.onTranscript('whisper-test', ({ text }) => {
          vadLog(`📝 ${t('settings.whisperTest.transcriptResult')}: "${text}"`)
        })
        const unsub2 = api.whisper.onDone('whisper-test', () => {
          whisperTranscribingRef.current = false
        })
        const unsub3 = api.whisper.onError('whisper-test', ({ error }) => {
          whisperTranscribingRef.current = false
          vadLog(`Whisper ERROR: ${error}`)
        })
        whisperUnsubsRef.current = [unsub1, unsub2, unsub3]
      }
    } catch (err) {
      vadLog(`ERROR: ${err instanceof Error ? err.message : String(err)}`)
      setVadTestRunning(false)
    }
  }

  async function handleVadTestStop() {
    vadStoppedRef.current = true
    setVadTestRunning(false)
    setVadTestLevel(0)
    setVadTestSpeechProb(0)

    if (vadRef.current) {
      vadRef.current.pause()
      vadRef.current = null
    }
    if (vadStreamRef.current) {
      vadStreamRef.current.getTracks().forEach((t) => t.stop())
      vadStreamRef.current = null
    }
    if (vadAudioCtxRef.current) {
      await vadAudioCtxRef.current.close().catch(() => {})
      vadAudioCtxRef.current = null
    }
    vadNativeUnsubsRef.current.forEach((fn) => fn())
    vadNativeUnsubsRef.current = []
    if (isTauri()) {
      try { await api.geminiVad.stopNativeStream('vad-test') } catch { /* ignore */ }
    }
    // Whisper cleanup
    whisperUnsubsRef.current.forEach((fn) => fn())
    whisperUnsubsRef.current = []
    if (whisperModelLoadedRef.current) {
      whisperModelLoadedRef.current = false
      whisperTranscribingRef.current = false
      if (isTauri()) {
        try { await api.whisper.stop('whisper-test') } catch { /* ignore */ }
      }
    }
    vadLog('VAD test stopped.')
  }

  // TTS test: synthesize text and play it, logging each step
  function ttsLog(msg: string) {
    const ts = new Date().toLocaleTimeString('en-US', { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit', fractionalSecondDigits: 3 } as Intl.DateTimeFormatOptions)
    setTtsLogs(prev => [...prev, `[${ts}] ${msg}`])
    // auto-scroll
    setTimeout(() => ttsLogRef.current?.scrollTo(0, ttsLogRef.current.scrollHeight), 0)
  }

  async function handleTtsTest() {
    if (!ttsTestText.trim()) return
    setTtsTestStatus('loading')
    setTtsLogs([])
    const text = ttsTestText.trim()
    const lang = isQwenTTS ? 'Chinese' : 'English'
    ttsLog(`Sending: voice=${settings.audio.ttsVoice}, model=${settings.audio.ttsModel}, lang=${lang}`)
    ttsLog(`Text (${text.length} chars): "${text.length > 80 ? text.slice(0, 80) + '...' : text}"`)
    ttsLog(`Endpoint: ${isQwenTTS ? settings.api.ttsUrl + ' (Qwen stream-text)' : 'OpenAI'}`)
    ttsLog(`Output device: ${ttsTestOutputDevice || '(System Default Speaker)'}`)

    const t0 = Date.now()
    try {
      ttsLog('Calling api.tts.synthesize()...')
      const base64Audio = await api.tts.synthesize({
        text,
        voice: settings.audio.ttsVoice,
        model: settings.audio.ttsModel,
        language: lang
      })
      const elapsed = Date.now() - t0
      ttsLog(`Response received in ${elapsed}ms`)
      ttsLog(`Base64 length: ${base64Audio.length} chars`)

      const binaryStr = atob(base64Audio)
      const byteLen = binaryStr.length
      const sampleCount = Math.floor(byteLen / 2)
      const durSec = (sampleCount / 24000).toFixed(2)
      ttsLog(`Decoded: ${byteLen} bytes → ${sampleCount} PCM16 samples → ${durSec}s @ 24kHz`)

      if (byteLen === 0) {
        ttsLog('ERROR: Audio data is empty!')
        setTtsTestStatus('error')
        return
      }

      // Show first few bytes for format debugging
      const first16 = Array.from(binaryStr.slice(0, 16)).map(c => c.charCodeAt(0).toString(16).padStart(2, '0')).join(' ')
      ttsLog(`First 16 bytes (hex): ${first16}`)

      // Play
      setTtsTestStatus('playing')

      if (ttsTestOutputDevice) {
        // Use Rust cpal native output for specific device
        ttsLog(`Playing via native cpal → ${ttsTestOutputDevice}`)
        await api.audio.outputSetPrimary(ttsTestOutputDevice)
        await api.audio.playPcm(base64Audio)
        ttsLog(`Audio pushed to ${ttsTestOutputDevice}, waiting ${durSec}s...`)
        await new Promise(resolve => setTimeout(resolve, parseFloat(durSec) * 1000 + 200))
        await api.audio.outputStop()
        ttsLog('Playback finished.')
        setTtsTestStatus('idle')
      } else {
        // Use Web Audio API for default speaker
        ttsLog('Playing via Web Audio (default speaker)...')
        const bytes = new Uint8Array(binaryStr.length)
        for (let i = 0; i < binaryStr.length; i++) {
          bytes[i] = binaryStr.charCodeAt(i)
        }
        const int16 = new Int16Array(bytes.buffer)
        const float32 = new Float32Array(int16.length)
        for (let i = 0; i < int16.length; i++) {
          float32[i] = int16[i] / 0x8000
        }

        const maxAmp = float32.reduce((m, v) => Math.max(m, Math.abs(v)), 0)
        ttsLog(`Max amplitude: ${maxAmp.toFixed(4)} ${maxAmp < 0.01 ? '(SILENT!)' : ''}`)

        if (!ttsTestCtxRef.current || ttsTestCtxRef.current.state === 'closed') {
          ttsTestCtxRef.current = new AudioContext({ sampleRate: 24000 })
        }
        const ctx = ttsTestCtxRef.current
        ttsLog(`AudioContext: state=${ctx.state}, sampleRate=${ctx.sampleRate}`)
        const buf = ctx.createBuffer(1, float32.length, 24000)
        buf.copyToChannel(float32, 0)
        const source = ctx.createBufferSource()
        source.buffer = buf
        source.connect(ctx.destination)
        source.onended = () => {
          ttsLog('Playback finished.')
          setTtsTestStatus('idle')
        }
        source.start()
      }
    } catch (err: unknown) {
      const elapsed = Date.now() - t0
      const msg = err instanceof Error ? err.message : String(err)
      ttsLog(`FAILED after ${elapsed}ms: ${msg}`)
      setTtsTestStatus('error')
    }
  }

  return (
    <div className="h-full overflow-y-auto">
      <div className="max-w-2xl mx-auto px-6 py-6 space-y-8">
        <div>
          <h1 className="text-lg font-semibold">{t('settings.title')}</h1>
          <p className="text-sm text-muted-foreground mt-1">{t('settings.subtitle')}</p>
        </div>

        {/* Translation Method — top-level selector */}
        <Section title={t('settings.translation.translationMethod')}>
          <Field label={t('settings.translation.translationMethod')}>
            <select
              value={settings.translation.translationMethod || 'flash'}
              onChange={(e) =>
                updateSettings({
                  translation: { ...settings.translation, translationMethod: e.target.value as 'flash' | 'realtime' | 'localVadGemini' | 'localWhisper' }
                })
              }
              className="input-field"
            >
              <option value="flash">{t('settings.translation.methodFlash')}</option>
              <option value="realtime">{t('settings.translation.methodRealtime')}</option>
              <option value="localVadGemini">{t('settings.translation.methodLocalVadGemini')}</option>
              <option value="localWhisper">{t('settings.translation.methodLocalWhisper')}</option>
            </select>
            <p className="text-xs text-muted-foreground mt-1">
              {t('settings.translation.translationMethodDesc')}
            </p>
          </Field>
        </Section>

        {/* Whisper Model — only in localWhisper mode */}
        {settings.translation.translationMethod === 'localWhisper' && (
        <WhisperModelSection settings={settings} updateSettings={updateSettings} t={t} />
        )}

        {/* API Settings */}
        <Section title={t('settings.sections.api')}>
          {/* Warning banners */}
          {!settings.api.realtimeUrl && settings.translation.translationMethod !== 'localVadGemini' && settings.translation.translationMethod !== 'localWhisper' && (
            <div className="rounded-md border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-600 dark:text-red-400">
              {t('settings.api.warningRealtimeMissing')}
            </div>
          )}
          {!settings.api.fallbackUrl && settings.translation.translationMethod !== 'realtime' && (
            <div className="rounded-md border border-yellow-500/30 bg-yellow-500/10 px-4 py-3 text-sm text-yellow-700 dark:text-yellow-400">
              {t('settings.api.warningFastTranslationMissing')}
            </div>
          )}
          {!settings.api.summaryUrl && (
            <div className="rounded-md border border-yellow-500/30 bg-yellow-500/10 px-4 py-3 text-sm text-yellow-700 dark:text-yellow-400">
              {t('settings.api.warningSummaryMissing')}
            </div>
          )}

          {/* 1. Realtime API — hidden in localVadGemini and localWhisper modes */}
          {settings.translation.translationMethod !== 'localVadGemini' && settings.translation.translationMethod !== 'localWhisper' && (
          <ApiEndpointGroup
            label={t('settings.api.realtimeUrl')}
            desc={t('settings.api.realtimeUrlDesc')}
            url={settings.api.realtimeUrl}
            urlPlaceholder={t('settings.api.realtimeUrlPlaceholder')}
            onUrlChange={(v) => updateSettings({ api: { ...settings.api, realtimeUrl: v } })}
            apiKey={settings.api.apiKey}
            apiKeyLabel={t('settings.api.apiKey')}
            apiKeyDesc={t('settings.api.apiKeyDesc')}
            apiKeyPlaceholder={t('settings.api.apiKeyPlaceholder')}
            onApiKeyChange={(v) => updateSettings({ api: { ...settings.api, apiKey: v } })}
            onTest={() => api.apiTest.realtime()}
            t={t}
          />
          )}

          {/* 2. Fast Translation API — hidden in "All by GPT Realtime" mode */}
          {settings.translation.translationMethod !== 'realtime' && (
          <ApiEndpointGroup
            label={t('settings.api.fastTranslationUrl')}
            desc={t('settings.api.fastTranslationUrlDesc')}
            url={settings.api.fallbackUrl}
            urlPlaceholder={t('settings.api.fastTranslationUrlPlaceholder')}
            onUrlChange={(v) => updateSettings({ api: { ...settings.api, fallbackUrl: v } })}
            apiKey={settings.api.fallbackApiKey}
            apiKeyLabel={t('settings.api.fastTranslationApiKey')}
            apiKeyDesc={t('settings.api.fastTranslationApiKeyDesc')}
            apiKeyPlaceholder={t('settings.api.fastTranslationApiKeyPlaceholder')}
            onApiKeyChange={(v) => updateSettings({ api: { ...settings.api, fallbackApiKey: v } })}
            onTest={() => api.apiTest.fastTranslation()}
            t={t}
            modelConfig={{
              label: t('settings.api.translationModel'),
              value: settings.providers.translation,
              onChange: (v) => updateSettings({ providers: { ...settings.providers, translation: v } }),
              staticModels: TRANSLATION_MODELS,
              recommendedId: 'gemini-2.5-flash-lite',
            }}
          />
          )}

          {/* 3. Summary API */}
          <ApiEndpointGroup
            label={t('settings.api.summaryUrl')}
            desc={t('settings.api.summaryUrlDesc')}
            url={settings.api.summaryUrl}
            urlPlaceholder={t('settings.api.summaryUrlPlaceholder')}
            onUrlChange={(v) => updateSettings({ api: { ...settings.api, summaryUrl: v } })}
            apiKey={settings.api.summaryApiKey}
            apiKeyLabel={t('settings.api.summaryApiKey')}
            apiKeyDesc={t('settings.api.summaryApiKeyDesc')}
            apiKeyPlaceholder={t('settings.api.summaryApiKeyPlaceholder')}
            onApiKeyChange={(v) => updateSettings({ api: { ...settings.api, summaryApiKey: v } })}
            onTest={() => api.apiTest.summary()}
            t={t}
            modelConfig={{
              label: t('settings.api.summaryModel'),
              value: settings.providers.summary,
              onChange: (v) => updateSettings({ providers: { ...settings.providers, summary: v } }),
              staticModels: SUMMARY_MODELS,
              recommendedId: 'anthropic--claude-4.6-opus',
            }}
          />
        </Section>

        {/* Translation Settings */}
        <Section title={t('settings.sections.translation')}>
          <Field label={t('settings.translation.sourceLanguage')}>
            <select
              value={settings.translation.sourceLanguage}
              onChange={(e) =>
                updateSettings({
                  translation: { ...settings.translation, sourceLanguage: e.target.value }
                })
              }
              className="input-field"
            >
              {SUPPORTED_LANGUAGES.map((lang) => {
                const label = lang.code === 'auto' ? t('common.autoDetect') : lang.label
                return (
                  <option key={lang.code} value={lang.code}>
                    {label}
                  </option>
                )
              })}
            </select>
          </Field>
          <Field label={t('settings.translation.targetLanguage')}>
            <select
              value={settings.translation.targetLanguage}
              onChange={(e) =>
                updateSettings({
                  translation: { ...settings.translation, targetLanguage: e.target.value }
                })
              }
              className="input-field"
            >
              {SUPPORTED_LANGUAGES.filter((l) => l.code !== 'auto').map((lang) => (
                <option key={lang.code} value={lang.code}>
                  {lang.label}
                </option>
              ))}
            </select>
          </Field>
          <Field label={`${t('settings.translation.contextCount')}: ${settings.translation.contextCount ?? 1}`}>
            <input
              type="range"
              min={0}
              max={5}
              step={1}
              value={settings.translation.contextCount ?? 1}
              onChange={(e) =>
                updateSettings({
                  translation: { ...settings.translation, contextCount: Number(e.target.value) }
                })
              }
              className="w-full accent-primary"
            />
            <div className="flex justify-between text-xs text-muted-foreground mt-1">
              <span>0 ({t('settings.translation.contextCountOff')})</span>
              <span>5</span>
            </div>
            <p className="text-xs text-muted-foreground mt-1">
              {t('settings.translation.contextCountDesc')}
            </p>
          </Field>
          {settings.translation.translationMethod !== 'localVadGemini' && settings.translation.translationMethod !== 'localWhisper' && (
          <Field label={t('settings.translation.realtimePrompt')}>
            <textarea
              value={settings.translation.realtimePrompt}
              onChange={(e) =>
                updateSettings({
                  translation: { ...settings.translation, realtimePrompt: e.target.value }
                })
              }
              className="input-field min-h-[120px] resize-y font-mono text-xs"
              placeholder={DEFAULT_REALTIME_PROMPT}
              rows={5}
            />
            <div className="flex items-center justify-between mt-1">
              <p className="text-xs text-muted-foreground">
                {t('settings.translation.realtimePromptDesc')}
              </p>
              {settings.translation.realtimePrompt && (
                <button
                  type="button"
                  onClick={() => updateSettings({ translation: { ...settings.translation, realtimePrompt: '' } })}
                  className="text-xs text-blue-500 hover:text-blue-600 hover:underline shrink-0 ml-2"
                >
                  {t('settings.translation.resetPrompt')}
                </button>
              )}
            </div>
          </Field>
          )}
          <Field label={t('settings.translation.fallbackPrompt')}>
            <textarea
              value={settings.translation.fallbackPrompt}
              onChange={(e) =>
                updateSettings({
                  translation: { ...settings.translation, fallbackPrompt: e.target.value }
                })
              }
              className="input-field min-h-[100px] resize-y font-mono text-xs"
              placeholder={settings.translation.translationMethod === 'localVadGemini' ? DEFAULT_GEMINI_VAD_PROMPT : DEFAULT_FALLBACK_PROMPT}
              rows={4}
            />
            <div className="flex items-center justify-between mt-1">
              <p className="text-xs text-muted-foreground">
                {t('settings.translation.fallbackPromptDesc')}
              </p>
              {settings.translation.fallbackPrompt && (
                <button
                  type="button"
                  onClick={() => updateSettings({ translation: { ...settings.translation, fallbackPrompt: '' } })}
                  className="text-xs text-blue-500 hover:text-blue-600 hover:underline shrink-0 ml-2"
                >
                  {t('settings.translation.resetPrompt')}
                </button>
              )}
            </div>
          </Field>
        </Section>

        {/* Audio Settings */}
        <Section title={t('settings.sections.audio')}>
          <Field label={t('settings.audio.inputDevice')}>
            <div className="flex items-center gap-2">
            <select
              value={settings.audio.inputDeviceId}
              onChange={(e) =>
                updateSettings({
                  audio: { ...settings.audio, inputDeviceId: e.target.value }
                })
              }
              className="input-field flex-1"
            >
              <option value="">{t('settings.audio.autoSelect')}</option>
              {devices.map((d) => {
                // Keep device tags in English since they are technical device names
                let tag = ''
                if (d.isVirtualDevice) {
                  switch (d.virtualType) {
                    case 'blackhole': tag = ' (BlackHole)'; break
                    case 'teams': tag = ' (Teams Audio)'; break
                    case 'zoom': tag = ' (Zoom Audio)'; break
                    case 'loopback': tag = ' (Loopback)'; break
                    case 'soundflower': tag = ' (Soundflower)'; break
                    default: tag = ` (${t('settings.audio.virtualDeviceTip')})`
                  }
                }
                return (
                  <option key={d.deviceId} value={d.deviceId}>
                    {d.label}{tag}
                  </option>
                )
              })}
            </select>
            <button
              type="button"
              onClick={refreshDevices}
              disabled={devicesLoading}
              className="p-2 rounded-md border border-border hover:bg-accent text-muted-foreground hover:text-foreground transition-colors disabled:opacity-50"
              title={t('settings.audio.refreshDevices')}
            >
              <RefreshCw size={16} className={devicesLoading ? 'animate-spin' : ''} />
            </button>
            </div>
            {hasVirtualDevice && !settings.audio.inputDeviceId && (
              <p className="text-xs text-blue-600 mt-1">
                {t('settings.audio.virtualDeviceDetected', {
                  devices: virtualDevices.map((d) => d.label).join(', ')
                })}
              </p>
            )}
            {!hasVirtualDevice && !settings.audio.inputDeviceId && (
              <p className="text-xs text-muted-foreground mt-1">
                {t('settings.audio.noVirtualDeviceHint')}
              </p>
            )}
            {settings.audio.inputDeviceId && (
              <p className="text-xs text-muted-foreground mt-1">
                {devices.find((d) => d.deviceId === settings.audio.inputDeviceId)?.isVirtualDevice
                  && t('settings.audio.usingVirtualDevice')}
                {!devices.find((d) => d.deviceId === settings.audio.inputDeviceId)?.isVirtualDevice
                  && t('settings.audio.usingPhysicalMic')}
              </p>
            )}
          </Field>
          {/* System Audio Setup Guide */}
          <div className="rounded-lg border border-border overflow-hidden">
            <button
              type="button"
              onClick={() => setShowSystemAudioGuide(!showSystemAudioGuide)}
              className="w-full flex items-center gap-2 px-3 py-2.5 text-sm text-muted-foreground hover:text-foreground hover:bg-accent/50 transition-colors"
            >
              {showSystemAudioGuide
                ? <ChevronDown className="w-4 h-4 shrink-0" />
                : <ChevronRight className="w-4 h-4 shrink-0" />}
              <span className="font-medium">{t('settings.audio.systemAudioGuide.title')}</span>
            </button>
            {showSystemAudioGuide && (
              <div className="px-4 pb-4 pt-1 space-y-3 text-sm border-t border-border bg-muted/30">
                <p className="text-muted-foreground">{t('settings.audio.systemAudioGuide.intro')}</p>

                <div className="space-y-1">
                  <p className="font-medium text-foreground">{t('settings.audio.systemAudioGuide.step1Title')}</p>
                  <p className="text-muted-foreground">{t('settings.audio.systemAudioGuide.step1Desc')}</p>
                  <a
                    href={t('settings.audio.systemAudioGuide.step1Link')}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-blue-500 hover:text-blue-600 hover:underline text-xs"
                  >
                    github.com/existentialaudio/blackhole <ExternalLink className="w-3 h-3" />
                  </a>
                </div>

                <div className="space-y-1">
                  <p className="font-medium text-foreground">{t('settings.audio.systemAudioGuide.step2Title')}</p>
                  <ol className="list-decimal list-inside space-y-0.5 text-muted-foreground">
                    <li>{t('settings.audio.systemAudioGuide.step2Desc1')}</li>
                    <li>{t('settings.audio.systemAudioGuide.step2Desc2')}</li>
                    <li>{t('settings.audio.systemAudioGuide.step2Desc3')}</li>
                    <li>{t('settings.audio.systemAudioGuide.step2Desc4')}</li>
                  </ol>
                </div>

                <div className="space-y-1">
                  <p className="font-medium text-foreground">{t('settings.audio.systemAudioGuide.step3Title')}</p>
                  <ol className="list-decimal list-inside space-y-0.5 text-muted-foreground">
                    <li>{t('settings.audio.systemAudioGuide.step3Desc1')}</li>
                    <li>{t('settings.audio.systemAudioGuide.step3Desc2')}</li>
                    <li>{t('settings.audio.systemAudioGuide.step3Desc3')}</li>
                  </ol>
                </div>

                <div className="space-y-1">
                  <p className="font-medium text-foreground">{t('settings.audio.systemAudioGuide.step4Title')}</p>
                  <p className="text-muted-foreground">{t('settings.audio.systemAudioGuide.step4Desc')}</p>
                </div>

                <p className="text-xs text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/30 rounded px-2 py-1.5">
                  {t('settings.audio.systemAudioGuide.note')}
                </p>
              </div>
            )}
          </div>
          <Field label={t('settings.audio.sampleRate')}>
            <select
              value={settings.audio.sampleRate}
              onChange={(e) =>
                updateSettings({
                  audio: { ...settings.audio, sampleRate: Number(e.target.value) }
                })
              }
              className="input-field"
            >
              <option value={24000}>24000 Hz {t('common.recommended')}</option>
              <option value={16000}>16000 Hz</option>
              <option value={44100}>44100 Hz</option>
              <option value={48000}>48000 Hz</option>
            </select>
          </Field>
          <Field label={t('settings.audio.noiseGate')}>
            <div className="flex items-center gap-3">
              <input
                type="range"
                min={0}
                max={0.1}
                step={0.001}
                value={settings.audio.noiseGateThreshold}
                onChange={(e) =>
                  updateSettings({
                    audio: { ...settings.audio, noiseGateThreshold: Math.round(Number(e.target.value) * 1000) / 1000 }
                  })
                }
                className="flex-1 h-2 accent-primary"
              />
              <span className="text-xs text-muted-foreground w-12 text-right font-mono">
                {settings.audio.noiseGateThreshold.toFixed(3)}
              </span>
            </div>
            <p className="text-xs text-muted-foreground mt-1">
              {t('settings.audio.noiseGateDesc')}
            </p>
          </Field>
          {/* Realtime server VAD settings — hidden in VAD-based modes */}
          {settings.translation.translationMethod !== 'localVadGemini' && settings.translation.translationMethod !== 'localWhisper' && (<>
          <Field label={t('settings.audio.silenceDuration')}>
            <div className="flex items-center gap-3">
              <input
                type="range"
                min={100}
                max={2000}
                step={50}
                value={settings.audio.silenceDurationMs}
                onChange={(e) =>
                  updateSettings({
                    audio: { ...settings.audio, silenceDurationMs: Number(e.target.value) }
                  })
                }
                className="flex-1 h-2 accent-primary"
              />
              <span className="text-xs text-muted-foreground w-16 text-right font-mono">
                {settings.audio.silenceDurationMs} ms
              </span>
            </div>
            <p className="text-xs text-muted-foreground mt-1">
              {t('settings.audio.silenceDurationDesc')}
            </p>
          </Field>
          <Field label={t('settings.audio.vadThreshold')}>
            <div className="flex items-center gap-3">
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={settings.audio.vadThreshold}
                onChange={(e) =>
                  updateSettings({
                    audio: { ...settings.audio, vadThreshold: Math.round(Number(e.target.value) * 100) / 100 }
                  })
                }
                className="flex-1 h-2 accent-primary"
              />
              <span className="text-xs text-muted-foreground w-12 text-right font-mono">
                {settings.audio.vadThreshold.toFixed(2)}
              </span>
            </div>
            <p className="text-xs text-muted-foreground mt-1">
              {t('settings.audio.vadThresholdDesc')}
            </p>
          </Field>
          </>)}
        </Section>

        {/* Local VAD Test — shown in VAD-based modes */}
        {(settings.translation.translationMethod === 'localVadGemini' || settings.translation.translationMethod === 'localWhisper') && (
        <div id="vad-whisper-test">
        <Section title={isWhisperMode ? `${t('settings.sections.vadTest')} + Whisper` : t('settings.sections.vadTest')}>
          <p className="text-xs text-muted-foreground -mt-2">{isWhisperMode ? t('settings.whisperTest.desc') : t('settings.vadTest.desc')}</p>
          {isWhisperMode && !whisperModelExists && (
            <div className="rounded-md border border-yellow-500/30 bg-yellow-500/10 px-4 py-3 text-xs text-yellow-700 dark:text-yellow-400">
              {t('settings.whisperTest.modelNotDownloaded')}
            </div>
          )}
          <Field label={t('settings.vadTest.device')}>
            <div className="flex items-center gap-2">
              <select
                value={vadTestDevice}
                onChange={(e) => setVadTestDevice(e.target.value)}
                className="input-field flex-1"
                disabled={vadTestRunning}
              >
                <option value="">{settings.audio.inputDeviceId ? `${t('settings.audio.autoSelect')} (${settings.audio.inputDeviceId})` : t('settings.audio.autoSelect')}</option>
                {devices.map((d) => {
                  let tag = ''
                  if (d.isVirtualDevice) {
                    switch (d.virtualType) {
                      case 'blackhole': tag = ' (BlackHole)'; break
                      case 'teams': tag = ' (Teams Audio)'; break
                      case 'zoom': tag = ' (Zoom Audio)'; break
                      case 'loopback': tag = ' (Loopback)'; break
                      case 'soundflower': tag = ' (Soundflower)'; break
                      default: tag = ` (${t('settings.audio.virtualDeviceTip')})`
                    }
                  }
                  return (
                    <option key={d.deviceId} value={d.deviceId}>
                      {d.label}{tag}
                    </option>
                  )
                })}
              </select>
              <button
                type="button"
                onClick={refreshDevices}
                disabled={devicesLoading || vadTestRunning}
                className="p-2 rounded-md border border-border hover:bg-accent text-muted-foreground hover:text-foreground transition-colors disabled:opacity-50"
                title={t('settings.audio.refreshDevices')}
              >
                <RefreshCw size={16} className={devicesLoading ? 'animate-spin' : ''} />
              </button>
            </div>
          </Field>
          {/* Audio level meter */}
          <div className="space-y-1">
            <div className="flex items-center justify-between">
              <label className="text-xs text-muted-foreground">{t('settings.vadTest.audioLevel')}</label>
              <span className="text-[10px] font-mono text-muted-foreground">{vadTestLevel.toFixed(4)}</span>
            </div>
            <div className="h-2 rounded-full bg-muted overflow-hidden">
              <div
                className="h-full rounded-full transition-all duration-75"
                style={{
                  width: `${Math.min(vadTestLevel * 2000, 100)}%`,
                  backgroundColor: vadTestLevel > 0.02 ? '#22c55e' : vadTestLevel > 0.005 ? '#eab308' : '#6b7280',
                }}
              />
            </div>
          </div>
          {/* Speech probability meter */}
          <div className="space-y-1">
            <div className="flex items-center justify-between">
              <label className="text-xs text-muted-foreground">{t('settings.vadTest.speechProb')}</label>
              <span className="text-[10px] font-mono text-muted-foreground">{(vadTestSpeechProb * 100).toFixed(1)}%</span>
            </div>
            <div className="h-2 rounded-full bg-muted overflow-hidden">
              <div
                className="h-full rounded-full transition-all duration-75"
                style={{
                  width: `${vadTestSpeechProb * 100}%`,
                  backgroundColor: vadTestSpeechProb > settings.audio.localVadPositiveThreshold ? '#22c55e' : vadTestSpeechProb > settings.audio.localVadNegativeThreshold ? '#eab308' : '#6b7280',
                }}
              />
            </div>
          </div>
          {/* Status + controls */}
          <div className="flex items-center gap-2">
            {!vadTestRunning ? (
              <button
                onClick={handleVadTestStart}
                disabled={isWhisperMode && !whisperModelExists}
                className="px-3 py-1.5 text-xs rounded-md bg-primary text-primary-foreground hover:bg-primary/90 flex items-center gap-1.5 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <Activity size={12} />
                {t('settings.vadTest.start')}
              </button>
            ) : (
              <button
                onClick={handleVadTestStop}
                className="px-3 py-1.5 text-xs rounded-md bg-red-500 text-white hover:bg-red-600 flex items-center gap-1.5"
              >
                <Square size={12} />
                {t('settings.vadTest.stop')}
              </button>
            )}
            <span className={`text-xs font-medium ${vadTestRunning ? 'text-green-500' : 'text-muted-foreground'}`}>
              {vadTestRunning ? t('settings.vadTest.running') : t('settings.vadTest.stopped')}
            </span>
            {vadTestRunning && (
              <span className="text-xs text-muted-foreground ml-auto">
                {t('settings.vadTest.segments')}: {vadSegmentCount}
              </span>
            )}
          </div>
          {/* Debug log */}
          {vadTestLogs.length > 0 && (
            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <label className="text-xs text-muted-foreground">Debug Log</label>
                <button
                  onClick={() => setVadTestLogs([])}
                  className="px-2 py-0.5 text-[10px] rounded text-muted-foreground hover:bg-muted"
                >
                  {t('settings.vadTest.clearLog')}
                </button>
              </div>
              <pre
                ref={vadLogRef}
                className="text-[11px] p-3 rounded-md font-mono break-all whitespace-pre-wrap bg-zinc-950 text-green-400 dark:bg-zinc-950 dark:text-green-400 max-h-64 overflow-y-auto border border-zinc-800"
              >
                {vadTestLogs.join('\n')}
              </pre>
            </div>
          )}
          {/* Local VAD Parameters */}
          <div className="border-t border-border pt-4 mt-4 space-y-4">
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-medium">VAD Parameters</h4>
              <button
                onClick={() => {
                  updateSettings({
                    audio: {
                      ...settings.audio,
                      localVadPositiveThreshold: 0.5,
                      localVadNegativeThreshold: 0.35,
                      localVadMinSpeechFrames: 3,
                      localVadPreSpeechPadFrames: 1,
                      localVadRedemptionFrames: 8,
                    }
                  })
                }}
                className="px-2 py-1 text-[10px] rounded text-muted-foreground hover:bg-muted flex items-center gap-1"
              >
                <RotateCcw size={10} />
                {t('settings.vadTest.resetDefaults')}
              </button>
            </div>
            {/* Positive threshold */}
            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <label className="text-xs text-muted-foreground">{t('settings.vadTest.positiveThreshold')}</label>
                <span className="text-[10px] font-mono text-muted-foreground">{settings.audio.localVadPositiveThreshold.toFixed(2)}</span>
              </div>
              <input
                type="range"
                min="0.1"
                max="0.95"
                step="0.05"
                value={settings.audio.localVadPositiveThreshold}
                onChange={(e) => updateSettings({ audio: { ...settings.audio, localVadPositiveThreshold: parseFloat(e.target.value) } })}
                className="w-full h-1.5 accent-primary"
              />
              <p className="text-[10px] text-muted-foreground">{t('settings.vadTest.positiveThresholdDesc')}</p>
            </div>
            {/* Negative threshold */}
            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <label className="text-xs text-muted-foreground">{t('settings.vadTest.negativeThreshold')}</label>
                <span className="text-[10px] font-mono text-muted-foreground">{settings.audio.localVadNegativeThreshold.toFixed(2)}</span>
              </div>
              <input
                type="range"
                min="0.05"
                max="0.9"
                step="0.05"
                value={settings.audio.localVadNegativeThreshold}
                onChange={(e) => updateSettings({ audio: { ...settings.audio, localVadNegativeThreshold: parseFloat(e.target.value) } })}
                className="w-full h-1.5 accent-primary"
              />
              <p className="text-[10px] text-muted-foreground">{t('settings.vadTest.negativeThresholdDesc')}</p>
            </div>
            {/* Min speech frames */}
            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <label className="text-xs text-muted-foreground">{t('settings.vadTest.minSpeechFrames')}</label>
                <span className="text-[10px] font-mono text-muted-foreground">{settings.audio.localVadMinSpeechFrames}</span>
              </div>
              <input
                type="range"
                min="1"
                max="10"
                step="1"
                value={settings.audio.localVadMinSpeechFrames}
                onChange={(e) => updateSettings({ audio: { ...settings.audio, localVadMinSpeechFrames: parseInt(e.target.value) } })}
                className="w-full h-1.5 accent-primary"
              />
              <p className="text-[10px] text-muted-foreground">{t('settings.vadTest.minSpeechFramesDesc')}</p>
            </div>
            {/* Pre-speech pad frames */}
            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <label className="text-xs text-muted-foreground">{t('settings.vadTest.preSpeechPadFrames')}</label>
                <span className="text-[10px] font-mono text-muted-foreground">{settings.audio.localVadPreSpeechPadFrames}</span>
              </div>
              <input
                type="range"
                min="0"
                max="10"
                step="1"
                value={settings.audio.localVadPreSpeechPadFrames}
                onChange={(e) => updateSettings({ audio: { ...settings.audio, localVadPreSpeechPadFrames: parseInt(e.target.value) } })}
                className="w-full h-1.5 accent-primary"
              />
              <p className="text-[10px] text-muted-foreground">{t('settings.vadTest.preSpeechPadFramesDesc')}</p>
            </div>
            {/* Redemption frames */}
            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <label className="text-xs text-muted-foreground">{t('settings.vadTest.redemptionFrames')}</label>
                <span className="text-[10px] font-mono text-muted-foreground">{settings.audio.localVadRedemptionFrames}</span>
              </div>
              <input
                type="range"
                min="1"
                max="20"
                step="1"
                value={settings.audio.localVadRedemptionFrames}
                onChange={(e) => updateSettings({ audio: { ...settings.audio, localVadRedemptionFrames: parseInt(e.target.value) } })}
                className="w-full h-1.5 accent-primary"
              />
              <p className="text-[10px] text-muted-foreground">{t('settings.vadTest.redemptionFramesDesc')}</p>
            </div>
            <p className="text-[10px] text-muted-foreground italic">
              {(settings.translation.translationMethod === 'localVadGemini' || settings.translation.translationMethod === 'localWhisper') ?
                '* Parameter changes apply on next VAD test start or meeting start.' :
                '* These parameters only affect Local VAD modes.'}
            </p>
          </div>
        </Section>
        </div>
        )}
        <Section title={t('settings.sections.tts')}>
          <Field label={t('settings.api.ttsUrl')}>
            <input
              type="text"
              value={settings.api.ttsUrl}
              onChange={(e) =>
                updateSettings({ api: { ...settings.api, ttsUrl: e.target.value } })
              }
              className="input-field"
              placeholder={t('settings.api.ttsUrlPlaceholder')}
            />
            <p className="text-xs text-muted-foreground mt-1">{t('settings.api.ttsUrlDesc')}</p>
          </Field>
          {settings.api.ttsUrl && (
            <Field label={t('settings.api.ttsApiKey')}>
              <div className="relative">
                <input
                  type={showTtsApiKey ? 'text' : 'password'}
                  value={settings.api.ttsApiKey}
                  onChange={(e) =>
                    updateSettings({ api: { ...settings.api, ttsApiKey: e.target.value } })
                  }
                  className="input-field pr-10"
                  placeholder={t('settings.api.ttsApiKeyPlaceholder')}
                />
                <button
                  type="button"
                  onClick={() => setShowTtsApiKey(!showTtsApiKey)}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground p-1"
                >
                  {showTtsApiKey ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
            </Field>
          )}
          <Field label={t('settings.tts.voice')}>
            {isQwenTTS ? (
              <>
                <div className="flex items-center gap-2">
                  <select
                    value={settings.audio.ttsVoice}
                    onChange={(e) =>
                      updateSettings({
                        audio: { ...settings.audio, ttsVoice: e.target.value }
                      })
                    }
                    className="input-field flex-1"
                    disabled={loadingSpeakers}
                  >
                    {loadingSpeakers ? (
                      <option>{t('settings.tts.loadingSpeakers')}</option>
                    ) : qwenSpeakers.length === 0 ? (
                      <option value="">{t('settings.tts.noSpeakers')}</option>
                    ) : (
                      qwenSpeakers.map((name) => (
                        <option key={name} value={name}>{name}</option>
                      ))
                    )}
                  </select>
                  <button
                    type="button"
                    onClick={fetchSpeakers}
                    disabled={loadingSpeakers}
                    className="p-2 rounded-md border border-border hover:bg-accent text-muted-foreground hover:text-foreground transition-colors disabled:opacity-50"
                    title={t('settings.tts.refreshSpeakers')}
                  >
                    <RefreshCw size={16} className={loadingSpeakers ? 'animate-spin' : ''} />
                  </button>
                </div>
                {/* Speaker Registration */}
                <div className="mt-3 rounded-lg border border-border overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setShowSpeakerRegistration(!showSpeakerRegistration)}
                    className="w-full flex items-center gap-2 px-3 py-2.5 text-sm text-muted-foreground hover:text-foreground hover:bg-accent/50 transition-colors"
                  >
                    {showSpeakerRegistration
                      ? <ChevronDown className="w-4 h-4 shrink-0" />
                      : <Plus className="w-4 h-4 shrink-0" />}
                    <span className="font-medium">{t('settings.tts.registerSpeaker')}</span>
                  </button>
                  {showSpeakerRegistration && (
                    <div className="px-4 pb-4 pt-2 space-y-3 border-t border-border bg-muted/30">
                      <p className="text-xs text-muted-foreground">{t('settings.tts.registerSpeakerDesc')}</p>
                      <div className="space-y-1.5">
                        <label className="text-xs text-muted-foreground">{t('settings.tts.speakerName')}</label>
                        <input
                          type="text"
                          value={newSpeakerName}
                          onChange={(e) => setNewSpeakerName(e.target.value)}
                          className="input-field"
                          placeholder={t('settings.tts.speakerNamePlaceholder')}
                        />
                      </div>
                      <div className="space-y-1.5">
                        <label className="text-xs text-muted-foreground">{t('settings.tts.refText')}</label>
                        <input
                          type="text"
                          value={newSpeakerRefText}
                          onChange={(e) => setNewSpeakerRefText(e.target.value)}
                          className="input-field"
                          placeholder={t('settings.tts.refTextPlaceholder')}
                        />
                      </div>
                      <div className="space-y-1.5">
                        <label className="text-xs text-muted-foreground">{t('settings.tts.refAudio')}</label>
                        <select
                          value={cloneRecordDevice}
                          onChange={(e) => setCloneRecordDevice(e.target.value)}
                          className="input-field text-xs"
                          disabled={isRecording}
                        >
                          <option value="">{settings.audio.inputDeviceId ? `${t('settings.audio.autoSelect')} (${settings.audio.inputDeviceId})` : t('settings.audio.autoSelect')}</option>
                          {devices.filter((d) => !d.isVirtualDevice).map((d) => (
                            <option key={d.deviceId} value={d.deviceId}>{d.label}</option>
                          ))}
                        </select>
                        <div className="flex items-center gap-2">
                          {!isRecording && !recordedAudioBlob && (
                            <button
                              type="button"
                              onClick={startRecording}
                              className="px-3 py-1.5 text-sm border border-border rounded-md hover:bg-accent transition-colors flex items-center gap-1.5"
                            >
                              <Mic className="w-3.5 h-3.5" />
                              {t('settings.tts.record')}
                            </button>
                          )}
                          {isRecording && (
                            <>
                              <button
                                type="button"
                                onClick={stopRecording}
                                className="px-3 py-1.5 text-sm border border-red-400 text-red-600 rounded-md hover:bg-red-50 dark:hover:bg-red-950 transition-colors flex items-center gap-1.5"
                              >
                                <Square className="w-3.5 h-3.5" />
                                {t('settings.tts.stopRecording')}
                              </button>
                              <span className="text-xs text-red-600 font-mono animate-pulse">
                                {t('settings.tts.recording')} {recordingDuration}s
                              </span>
                            </>
                          )}
                          {!isRecording && recordedAudioBlob && (
                            <>
                              <button
                                type="button"
                                onClick={playRecording}
                                className="px-3 py-1.5 text-sm border border-border rounded-md hover:bg-accent transition-colors flex items-center gap-1.5"
                              >
                                <Play className="w-3.5 h-3.5" />
                                {t('settings.tts.playRecording')}
                              </button>
                              <button
                                type="button"
                                onClick={discardRecording}
                                className="px-3 py-1.5 text-sm border border-border rounded-md hover:bg-accent transition-colors flex items-center gap-1.5 text-muted-foreground"
                              >
                                <RotateCcw className="w-3.5 h-3.5" />
                                {t('settings.tts.reRecord')}
                              </button>
                              <span className="text-xs text-muted-foreground">{recordingDuration}s</span>
                            </>
                          )}
                        </div>
                        {isRecording && (
                          <div className="h-1.5 rounded-full bg-muted overflow-hidden">
                            <div
                              className="h-full rounded-full transition-all duration-75"
                              style={{
                                width: `${Math.min(cloneRecordLevel * 500, 100)}%`,
                                backgroundColor: cloneRecordLevel > 0.05 ? '#22c55e' : cloneRecordLevel > 0.01 ? '#eab308' : '#6b7280',
                              }}
                            />
                          </div>
                        )}
                      </div>
                      <div className="flex items-center gap-2 pt-1">
                        <button
                          type="button"
                          onClick={handleRegisterSpeaker}
                          disabled={registeringStatus === 'loading' || !newSpeakerName || !newSpeakerRefText || !recordedAudioBlob}
                          className="px-4 py-1.5 text-sm bg-primary text-primary-foreground rounded-md hover:bg-primary/90 transition-colors disabled:opacity-50"
                        >
                          {registeringStatus === 'loading' ? t('settings.tts.registering') : t('settings.tts.registerButton')}
                        </button>
                        {registeringStatus === 'success' && (
                          <span className="text-xs text-green-600">{t('settings.tts.registerSuccess')}</span>
                        )}
                        {registeringStatus === 'error' && (
                          <span className="text-xs text-red-600">{t('settings.tts.registerError')}</span>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              </>
            ) : (
              <select
                value={settings.audio.ttsVoice}
                onChange={(e) =>
                  updateSettings({
                    audio: { ...settings.audio, ttsVoice: e.target.value }
                  })
                }
                className="input-field"
              >
                {TTS_VOICES.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.label}
                  </option>
                ))}
              </select>
            )}
          </Field>
          {!isQwenTTS && (
          <Field label={t('settings.tts.model')}>
            <select
              value={settings.audio.ttsModel}
              onChange={(e) =>
                updateSettings({
                  audio: { ...settings.audio, ttsModel: e.target.value }
                })
              }
              className="input-field"
            >
              <option value="tts-1">{t('settings.audio.ttsModelFast')}</option>
              <option value="tts-1-hd">{t('settings.audio.ttsModelHd')}</option>
            </select>
          </Field>
          )}
          {/* TTS Debug Panel */}
          <Field label="TTS Test">
            <textarea
              value={ttsTestText}
              onChange={(e) => setTtsTestText(e.target.value)}
              rows={2}
              className="input-field font-mono text-xs resize-none"
              placeholder="Enter text to synthesize..."
            />
            <div className="mt-2">
              <label className="text-xs text-muted-foreground mb-1 block">Output Device</label>
              <select
                value={ttsTestOutputDevice}
                onChange={(e) => setTtsTestOutputDevice(e.target.value)}
                className="input-field text-xs"
              >
                <option value="">System Default (Web Audio)</option>
                {outputDevices.map((d) => (
                  <option key={d.deviceId} value={d.deviceId}>
                    {d.label}{d.isVirtualDevice ? ' (Virtual)' : ''}
                  </option>
                ))}
              </select>
              {ttsTestOutputDevice && (
                <p className="text-[10px] text-muted-foreground mt-1">
                  Native cpal output — audio will play exclusively on this device
                </p>
              )}
            </div>
            <div className="flex items-center gap-2 mt-2">
              <button
                onClick={handleTtsTest}
                disabled={ttsTestStatus === 'loading' || ttsTestStatus === 'playing' || !ttsTestText.trim()}
                className="px-3 py-1.5 text-xs rounded-md bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-50 flex items-center gap-1.5"
              >
                {ttsTestStatus === 'loading' && <RefreshCw size={12} className="animate-spin" />}
                {ttsTestStatus === 'playing' && <Play size={12} />}
                {ttsTestStatus === 'loading' ? 'Synthesizing...' : ttsTestStatus === 'playing' ? 'Playing...' : 'Test TTS'}
              </button>
              {ttsLogs.length > 0 && (
                <button
                  onClick={() => setTtsLogs([])}
                  className="px-2 py-1.5 text-xs rounded-md text-muted-foreground hover:bg-muted"
                >
                  Clear
                </button>
              )}
            </div>
            {ttsLogs.length > 0 && (
              <pre
                ref={ttsLogRef}
                className="text-[11px] mt-2 p-3 rounded-md font-mono break-all whitespace-pre-wrap bg-zinc-950 text-green-400 dark:bg-zinc-950 dark:text-green-400 max-h-48 overflow-y-auto border border-zinc-800"
              >
                {ttsLogs.join('\n')}
              </pre>
            )}
          </Field>
        </Section>

        {/* Recording Settings */}
        <Section title={t('settings.sections.recording')}>
          <Field label={t('settings.recording.enable')}>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={settings.meeting.enableRecording}
                onChange={(e) =>
                  updateSettings({
                    meeting: { ...settings.meeting, enableRecording: e.target.checked }
                  })
                }
                className="rounded border-border"
              />
              <span className="text-sm text-muted-foreground">{t('settings.recording.enableDesc')}</span>
            </label>
          </Field>
          <Field label={t('settings.recording.directory')}>
            <div className="flex gap-2">
              <input
                type="text"
                value={settings.meeting.recordingDirectory}
                onChange={(e) =>
                  updateSettings({
                    meeting: { ...settings.meeting, recordingDirectory: e.target.value }
                  })
                }
                className="input-field flex-1"
                placeholder={t('settings.recording.directoryPlaceholder')}
              />
              <button
                type="button"
                onClick={handleBrowseRecordingDir}
                className="px-3 py-2 text-sm border border-border rounded-md hover:bg-accent transition-colors flex items-center gap-1.5"
              >
                <FolderOpen className="w-4 h-4" />
                {t('settings.recording.browse')}
              </button>
            </div>
            <p className="text-xs text-muted-foreground mt-1">
              {t('settings.recording.directoryDesc')}
            </p>
          </Field>
        </Section>

        {/* Theme Settings */}
        <Section title={t('settings.sections.appearance')}>
          <Field label={t('settings.appearance.theme')}>
            <select
              value={settings.theme}
              onChange={(e) =>
                updateSettings({ theme: e.target.value as 'light' | 'dark' | 'system' })
              }
              className="input-field"
            >
              <option value="system">{t('settings.appearance.themeOptions.system')}</option>
              <option value="light">{t('settings.appearance.themeOptions.light')}</option>
              <option value="dark">{t('settings.appearance.themeOptions.dark')}</option>
            </select>
          </Field>
        </Section>

        {/* Language Settings */}
        <Section title={t('settings.sections.language')}>
          <Field label={t('settings.language.label')}>
            <select
              value={settings.language || 'auto'}
              onChange={(e) => handleLanguageChange(e.target.value)}
              className="input-field"
            >
              {DISPLAY_LANGUAGE_OPTIONS.map((opt) => {
                // For auto option, use translated label; others show native language name
                let label = opt.label
                if (opt.value === 'auto') {
                  label = t('settings.language.options.auto')
                }
                return (
                  <option key={opt.value} value={opt.value}>
                    {label}
                  </option>
                )
              })}
            </select>
            <p className="text-xs text-muted-foreground mt-1">
              {t('settings.language.desc')}
            </p>
          </Field>
        </Section>
      </div>
    </div>
  )
}

function WhisperModelSection({ settings, updateSettings, t }: {
  settings: ReturnType<typeof useSettingsStore.getState>['settings']
  updateSettings: ReturnType<typeof useSettingsStore.getState>['updateSettings']
  t: (key: string) => string
}) {
  const [modelStatus, setModelStatus] = useState<Record<string, { exists: boolean; size: number }>>({})
  const [downloading, setDownloading] = useState<string | null>(null)
  const [downloadProgress, setDownloadProgress] = useState(0)
  const [downloadError, setDownloadError] = useState<string | null>(null)

  const selectedModel = settings.whisper?.model || 'base'

  // Check model status on mount and when model changes
  useEffect(() => {
    const checkAll = async () => {
      const status: Record<string, { exists: boolean; size: number }> = {}
      for (const m of WHISPER_MODELS) {
        try {
          const result = await api.whisper.checkModel(m.id)
          status[m.id] = result
        } catch {
          status[m.id] = { exists: false, size: 0 }
        }
      }
      setModelStatus(status)
    }
    checkAll()
  }, [])

  // Listen for download events
  useEffect(() => {
    const unsubs: Array<() => void> = []
    unsubs.push(
      api.whisper.onDownloadProgress(({ percent }) => {
        setDownloadProgress(percent)
      })
    )
    unsubs.push(
      api.whisper.onDownloadDone(({ model, size }) => {
        setDownloading(null)
        setDownloadProgress(0)
        setModelStatus((prev) => ({ ...prev, [model]: { exists: true, size } }))
      })
    )
    unsubs.push(
      api.whisper.onDownloadError(({ error }) => {
        console.error('Model download error:', error)
        setDownloading(null)
        setDownloadProgress(0)
        setDownloadError(error)
      })
    )
    return () => unsubs.forEach((fn) => fn())
  }, [])

  const handleDownload = async (model: string) => {
    setDownloading(model)
    setDownloadProgress(0)
    setDownloadError(null)
    try {
      await api.whisper.downloadModel(model)
    } catch (e) {
      console.error('Download failed:', e)
      setDownloading(null)
      setDownloadError(String(e))
    }
  }

  const handleDelete = async (model: string) => {
    try {
      await api.whisper.deleteModel(model)
      setModelStatus((prev) => ({ ...prev, [model]: { exists: false, size: 0 } }))
    } catch (e) {
      console.error('Delete failed:', e)
    }
  }

  return (
    <Section title={t('settings.sections.whisperModel')}>
      <Field label={t('settings.whisper.model')}>
        <select
          value={selectedModel}
          onChange={(e) =>
            updateSettings({
              whisper: { ...settings.whisper, model: e.target.value as 'tiny' | 'base' }
            })
          }
          className="input-field"
        >
          {WHISPER_MODELS.map((m) => (
            <option key={m.id} value={m.id}>{m.label}</option>
          ))}
        </select>
        <p className="text-xs text-muted-foreground mt-1">
          {t('settings.whisper.modelDesc')}
        </p>
      </Field>

      {/* Model download status for each model */}
      <div className="space-y-2">
        {WHISPER_MODELS.map((m) => {
          const status = modelStatus[m.id]
          const isDownloading = downloading === m.id
          return (
            <div key={m.id} className="flex items-center justify-between rounded-lg border border-border px-3 py-2">
              <div className="flex items-center gap-2">
                <span className="text-sm font-medium">{m.label}</span>
                {status?.exists ? (
                  <span className="text-xs text-green-600 dark:text-green-400 flex items-center gap-1">
                    <Check size={12} />
                    {t('settings.whisper.downloaded')} ({(status.size / 1024 / 1024).toFixed(0)}MB)
                  </span>
                ) : (
                  <span className="text-xs text-muted-foreground">
                    {t('settings.whisper.notDownloaded')}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2">
                {isDownloading ? (
                  <div className="flex items-center gap-2">
                    <div className="w-24 h-1.5 bg-muted rounded-full overflow-hidden">
                      <div
                        className="h-full bg-primary rounded-full transition-all duration-300"
                        style={{ width: `${downloadProgress}%` }}
                      />
                    </div>
                    <span className="text-xs text-muted-foreground w-8">{downloadProgress}%</span>
                    <Loader2 size={14} className="animate-spin text-primary" />
                  </div>
                ) : status?.exists ? (
                  <button
                    onClick={() => handleDelete(m.id)}
                    className="flex items-center gap-1 px-2 py-1 text-xs rounded border border-red-500/30 text-red-600 dark:text-red-400 hover:bg-red-500/10 transition-colors"
                  >
                    <Trash2 size={12} />
                    {t('settings.whisper.delete')}
                  </button>
                ) : (
                  <button
                    onClick={() => handleDownload(m.id)}
                    disabled={downloading !== null}
                    className="flex items-center gap-1 px-2 py-1 text-xs rounded border border-primary/30 text-primary hover:bg-primary/10 transition-colors disabled:opacity-50"
                  >
                    <Download size={12} />
                    {t('settings.whisper.download')}
                  </button>
                )}
              </div>
            </div>
          )
        })}
      </div>
      {downloadError && (
        <p className="text-xs text-red-600 dark:text-red-400 mt-1 break-all">{downloadError}</p>
      )}
      {modelStatus[selectedModel]?.exists && (
        <button
          onClick={() => {
            const el = document.getElementById('vad-whisper-test')
            if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' })
          }}
          className="flex items-center gap-1.5 px-3 py-1.5 text-xs rounded-md border border-primary/30 text-primary hover:bg-primary/10 transition-colors"
        >
          <Activity size={12} />
          {t('settings.whisper.testModel')}
        </button>
      )}
    </Section>
  )
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="space-y-4">
      <h2 className="text-sm font-semibold text-foreground">{title}</h2>
      <div className="space-y-4 pl-1">{children}</div>
    </div>
  )
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <label className="text-sm text-muted-foreground">{label}</label>
      {children}
    </div>
  )
}

function ApiEndpointGroup({
  label,
  desc,
  url,
  urlPlaceholder,
  onUrlChange,
  apiKey,
  apiKeyLabel,
  apiKeyDesc,
  apiKeyPlaceholder,
  onApiKeyChange,
  onTest,
  t,
  modelConfig,
}: {
  label: string
  desc: string
  url: string
  urlPlaceholder: string
  onUrlChange: (v: string) => void
  apiKey: string
  apiKeyLabel: string
  apiKeyDesc: string
  apiKeyPlaceholder: string
  onApiKeyChange: (v: string) => void
  onTest: () => Promise<string>
  t: (key: string) => string
  modelConfig?: {
    label: string
    value: string
    onChange: (v: string) => void
    staticModels: Array<{ id: string; label: string }>
    recommendedId?: string
  }
}) {
  const [showKey, setShowKey] = useState(false)
  const [testStatus, setTestStatus] = useState<'idle' | 'testing' | 'success' | 'error'>('idle')
  const [testError, setTestError] = useState('')
  const [remoteModels, setRemoteModels] = useState<string[]>([])
  const [loadingModels, setLoadingModels] = useState(false)

  const handleTest = async () => {
    setTestStatus('testing')
    setTestError('')
    try {
      await onTest()
      setTestStatus('success')
      setTimeout(() => setTestStatus('idle'), 3000)
    } catch (err: unknown) {
      setTestStatus('error')
      setTestError(err instanceof Error ? err.message : String(err))
      setTimeout(() => setTestStatus('idle'), 5000)
    }
  }

  const handleFetchModels = async () => {
    if (!url) return
    setLoadingModels(true)
    try {
      const models = await api.apiTest.listModels(url, apiKey)
      setRemoteModels(models)
    } catch {
      setRemoteModels([])
    } finally {
      setLoadingModels(false)
    }
  }

  // Merge static + remote models for the dropdown
  const mergedModels = (() => {
    if (!modelConfig) return []
    const staticIds = new Set(modelConfig.staticModels.map((m) => m.id))
    const items = modelConfig.staticModels.map((m) => ({
      id: m.id,
      label: m.id === modelConfig.recommendedId
        ? `${m.label} (${t('common.recommended')})`
        : m.label,
    }))
    for (const id of remoteModels) {
      if (!staticIds.has(id)) {
        items.push({ id, label: id })
      }
    }
    // Ensure current value is in list
    if (modelConfig.value && !items.some((m) => m.id === modelConfig.value)) {
      items.push({ id: modelConfig.value, label: modelConfig.value })
    }
    return items
  })()

  return (
    <div className="rounded-lg border border-border p-4 space-y-3">
      <div className="flex items-center justify-between">
        <label className="text-sm font-medium text-foreground">{label}</label>
        <button
          type="button"
          onClick={handleTest}
          disabled={!url || testStatus === 'testing'}
          className={`px-3 py-1 text-xs font-medium rounded-md border transition-colors flex items-center gap-1.5 disabled:opacity-50 disabled:cursor-not-allowed ${
            testStatus === 'success'
              ? 'border-green-500/50 bg-green-500/10 text-green-600 dark:text-green-400'
              : testStatus === 'error'
                ? 'border-red-500/50 bg-red-500/10 text-red-600 dark:text-red-400'
                : 'border-border hover:bg-accent'
          }`}
        >
          {testStatus === 'testing' && <Loader2 className="w-3 h-3 animate-spin" />}
          {testStatus === 'success' && <Check className="w-3 h-3" />}
          {testStatus === 'error' && <X className="w-3 h-3" />}
          {testStatus === 'idle' && t('settings.api.testButton')}
          {testStatus === 'testing' && t('settings.api.testing')}
          {testStatus === 'success' && t('settings.api.testSuccess')}
          {testStatus === 'error' && t('settings.api.testFailed')}
        </button>
      </div>
      <div>
        <input
          type="text"
          value={url}
          onChange={(e) => onUrlChange(e.target.value)}
          className="input-field"
          placeholder={urlPlaceholder}
        />
        <p className="text-xs text-muted-foreground mt-1">{desc}</p>
      </div>
      <div>
        <label className="text-sm text-muted-foreground">{apiKeyLabel}</label>
        <div className="relative mt-1">
          <input
            type={showKey ? 'text' : 'password'}
            value={apiKey}
            onChange={(e) => onApiKeyChange(e.target.value)}
            className="input-field pr-10"
            placeholder={apiKeyPlaceholder}
          />
          <button
            type="button"
            onClick={() => setShowKey(!showKey)}
            className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-muted-foreground hover:text-foreground transition-colors"
            title={showKey ? t('settings.api.apiKeyHide') : t('settings.api.apiKeyShow')}
          >
            {showKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
          </button>
        </div>
        <p className="text-xs text-muted-foreground mt-1">{apiKeyDesc}</p>
      </div>
      {modelConfig && (
        <div>
          <div className="flex items-center gap-2">
            <label className="text-sm text-muted-foreground">{modelConfig.label}</label>
            <button
              type="button"
              onClick={handleFetchModels}
              disabled={!url || loadingModels}
              className="p-0.5 text-muted-foreground hover:text-foreground transition-colors disabled:opacity-40"
              title={t('settings.api.fetchModels')}
            >
              <RefreshCw className={`w-3 h-3 ${loadingModels ? 'animate-spin' : ''}`} />
            </button>
          </div>
          <select
            value={modelConfig.value}
            onChange={(e) => modelConfig.onChange(e.target.value)}
            className="input-field mt-1"
          >
            {mergedModels.map((m) => (
              <option key={m.id} value={m.id}>{m.label}</option>
            ))}
          </select>
          {modelConfig.recommendedId && modelConfig.value !== modelConfig.recommendedId && (
            <p className="text-xs text-yellow-600 dark:text-yellow-400 mt-1">
              {t('settings.api.modelRecommendation')}: {modelConfig.staticModels.find(m => m.id === modelConfig.recommendedId)?.label || modelConfig.recommendedId}
            </p>
          )}
        </div>
      )}
      {testStatus === 'error' && testError && (
        <p className="text-xs text-red-500 dark:text-red-400 break-all">{testError}</p>
      )}
    </div>
  )
}
