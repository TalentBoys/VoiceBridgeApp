import { useState, useEffect, useRef, useCallback, useMemo } from 'react'
import { AlertCircle, Volume2, VolumeX, Bot, MessageSquareText, ShieldOff, Headphones, Mic, MicOff, Monitor, ToggleLeft, ToggleRight, Bug, HelpCircle, ExternalLink, X, RefreshCw } from 'lucide-react'
import { useMeeting } from '../../hooks/useMeeting'
import { useAudioCapture } from '../../hooks/useAudioCapture'
import { useAudioPlayback } from '../../hooks/useAudioPlayback'
import { useGeminiVad } from '../../hooks/useGeminiVad'
import { useLocalWhisper } from '../../hooks/useLocalWhisper'
import { useSettingsStore } from '../../stores/settingsStore'
import { useMeetingStore } from '../../stores/meetingStore'
import { useAudioDevices } from '../../hooks/useAudioDevices'
import { TranscriptPanel } from './TranscriptPanel'
import { MeetingControls } from './MeetingControls'
import { cn } from '../../lib/utils'
import { SUPPORTED_LANGUAGES } from '../../lib/constants'
import { api } from '../../lib/tauri-bridge'
import { useTranslation } from '../../i18n'
import { useToast } from '../ui/toast'

export function MeetingView() {
  const { settings, updateSettings } = useSettingsStore()
  const { devices, outputDevices, virtualOutputDevices, refresh: refreshDevices } = useAudioDevices()
  const { t } = useTranslation()

  // Two independent sessions
  const meetingSession = useMeeting('meeting')
  const interpSession = useMeeting('interpretation')

  // Mode toggles
  const [meetingModeEnabled, setMeetingModeEnabled] = useState(true)
  const [interpModeEnabled, setInterpModeEnabled] = useState(false)

  // Per-mode device selection — synced back to settings store
  const [meetingInputDeviceId, setMeetingInputDeviceIdLocal] = useState(settings.audio.inputDeviceId)
  const [interpInputDeviceId, setInterpInputDeviceId] = useState('')
  const [interpOutputDeviceId, setInterpOutputDeviceId] = useState('')

  // Per-mode language pairs — synced back to settings store
  const [meetingSourceLang, setMeetingSourceLangLocal] = useState(settings.translation.sourceLanguage)
  const [meetingTargetLang, setMeetingTargetLangLocal] = useState(settings.translation.targetLanguage)
  const [interpSourceLang, setInterpSourceLang] = useState(settings.translation.targetLanguage)
  const [interpTargetLang, setInterpTargetLang] = useState(settings.translation.sourceLanguage)

  // Sync meeting settings back to store so Settings page reflects changes
  const setMeetingInputDeviceId = useCallback((id: string) => {
    setMeetingInputDeviceIdLocal(id)
    updateSettings({ audio: { ...settings.audio, inputDeviceId: id } })
  }, [settings.audio, updateSettings])

  const setMeetingSourceLang = useCallback((lang: string) => {
    setMeetingSourceLangLocal(lang)
    updateSettings({ translation: { ...settings.translation, sourceLanguage: lang } })
  }, [settings.translation, updateSettings])

  const setMeetingTargetLang = useCallback((lang: string) => {
    setMeetingTargetLangLocal(lang)
    updateSettings({ translation: { ...settings.translation, targetLanguage: lang } })
  }, [settings.translation, updateSettings])

  // Keep local state in sync when settings change from Settings page
  useEffect(() => {
    setMeetingInputDeviceIdLocal(settings.audio.inputDeviceId)
  }, [settings.audio.inputDeviceId])

  useEffect(() => {
    setMeetingSourceLangLocal(settings.translation.sourceLanguage)
  }, [settings.translation.sourceLanguage])

  useEffect(() => {
    setMeetingTargetLangLocal(settings.translation.targetLanguage)
  }, [settings.translation.targetLanguage])

  // Shared controls
  const [noiseGate, setNoiseGate] = useState(settings.audio.noiseGateThreshold)
  const [forceFallback, setForceFallback] = useState(settings.translation.translationMethod === 'flash')

  // TTS state for interpretation mode
  const [enableTTS, setEnableTTS] = useState(true)
  const enableTTSRef = useRef(enableTTS)
  enableTTSRef.current = enableTTS

  // Mic toggle for interpretation mode (default: on, AEC handles echo cancellation)
  const [interpMicOpen, setInterpMicOpen] = useState(true)

  // Secondary mic for mixing into meeting audio
  const [secondaryMicEnabled, setSecondaryMicEnabled] = useState(settings.meeting.enableSecondaryMic)
  const [secondaryMicDeviceId, setSecondaryMicDeviceIdLocal] = useState(settings.meeting.secondaryMicDeviceId)
  const [secondaryMicOpen, setSecondaryMicOpen] = useState(true)
  const secondaryMicEnabledRef = useRef(secondaryMicEnabled)
  secondaryMicEnabledRef.current = secondaryMicEnabled
  const secondaryMicDeviceIdRef = useRef(secondaryMicDeviceId)
  secondaryMicDeviceIdRef.current = secondaryMicDeviceId

  const setSecondaryMicDeviceId = useCallback((id: string) => {
    setSecondaryMicDeviceIdLocal(id)
    updateSettings({ meeting: { ...settings.meeting, secondaryMicDeviceId: id } })
  }, [settings.meeting, updateSettings])

  const toggleSecondaryMic = useCallback((enabled: boolean) => {
    setSecondaryMicEnabled(enabled)
    updateSettings({ meeting: { ...settings.meeting, enableSecondaryMic: enabled } })
  }, [settings.meeting, updateSettings])

  // Custom TTS must be configured for interpretation mode
  const ttsConfigured = Boolean(settings.api.ttsUrl)

  // Debug log panel
  const [showDebug, setShowDebug] = useState(false)
  const [showModeGuide, setShowModeGuide] = useState(false)
  const modeGuideRef = useRef<HTMLDivElement>(null)
  const debugLogsRef = useRef<Array<{ time: string; msg: string }>>([])
  const [debugLogs, setDebugLogs] = useState<Array<{ time: string; msg: string }>>([])
  const debugLog = useCallback((msg: string) => {
    const entry = { time: new Date().toLocaleTimeString('en', { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit', fractionalSecondDigits: 3 } as Intl.DateTimeFormatOptions), msg }
    debugLogsRef.current = [...debugLogsRef.current.slice(-200), entry]
    setDebugLogs([...debugLogsRef.current])
  }, [])
  const debugLogRef = useRef(debugLog)
  debugLogRef.current = debugLog
  const debugPanelRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (debugPanelRef.current) {
      debugPanelRef.current.scrollTop = debugPanelRef.current.scrollHeight
    }
  }, [debugLogs])

  // Close mode guide popover on outside click
  useEffect(() => {
    if (!showModeGuide) return
    const handler = (e: MouseEvent) => {
      if (modeGuideRef.current && !modeGuideRef.current.contains(e.target as Node)) {
        setShowModeGuide(false)
      }
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [showModeGuide])

  // TTS queue for interpretation mode
  const ttsSentRef = useRef<Set<string>>(new Set())
  const ttsQueueRef = useRef<Array<{ id: string; audioPromise: Promise<string> }>>([])
  const ttsDrainingRef = useRef(false)
  const ttsGenerationRef = useRef(0)

  const isRecording = meetingSession.isRecording
  const isLocalVadGemini = settings.translation.translationMethod === 'localVadGemini'
  const isLocalWhisper = settings.translation.translationMethod === 'localWhisper'
  const isVadBased = isLocalVadGemini || isLocalWhisper

  // Gemini VAD hooks (used when translationMethod === 'localVadGemini')
  const myMicFrameCountRef = useRef(0)
  const onMyMicAudioLevel = useCallback((level: number) => {
    myMicFrameCountRef.current++
    // Log every 100 frames so we can tell if audio is flowing
    if (myMicFrameCountRef.current % 100 === 1) {
      debugLogRef.current(`[mymic] frame #${myMicFrameCountRef.current}, level=${level.toFixed(3)}`)
    }
  }, [])
  const geminiVadMeeting = useGeminiVad({
    sessionId: 'meeting',
    sourceLanguage: meetingSourceLang,
    targetLanguage: meetingTargetLang,
    deviceId: meetingInputDeviceId,
    sampleRate: settings.audio.sampleRate,
    noiseGateThreshold: noiseGate,
    onAudioLevel: meetingSession.setAudioLevel,
    startTimeRef: meetingSession.startTimeRef,
    accumulatedPauseRef: meetingSession.accumulatedPauseRef,
  })
  const geminiVadInterp = useGeminiVad({
    sessionId: 'interpretation',
    sourceLanguage: interpSourceLang,
    targetLanguage: interpTargetLang,
    deviceId: interpInputDeviceId,
    sampleRate: settings.audio.sampleRate,
    noiseGateThreshold: noiseGate,
    onAudioLevel: interpSession.setAudioLevel,
    startTimeRef: interpSession.startTimeRef,
    accumulatedPauseRef: interpSession.accumulatedPauseRef,
  })
  // MyMic: independent VAD instance using default mic, entries go into meeting store
  const geminiVadMyMic = useGeminiVad({
    sessionId: 'mymic',
    targetSessionId: 'meeting',
    sourceLanguage: meetingSourceLang,
    targetLanguage: meetingTargetLang,
    deviceId: secondaryMicDeviceId,
    sampleRate: settings.audio.sampleRate,
    noiseGateThreshold: noiseGate,
    onAudioLevel: onMyMicAudioLevel,
    startTimeRef: meetingSession.startTimeRef,
    accumulatedPauseRef: meetingSession.accumulatedPauseRef,
  })

  // Local Whisper hooks (used when translationMethod === 'localWhisper')
  const whisperMeeting = useLocalWhisper({
    sessionId: 'meeting',
    sourceLanguage: meetingSourceLang,
    targetLanguage: meetingTargetLang,
    deviceId: meetingInputDeviceId,
    sampleRate: settings.audio.sampleRate,
    noiseGateThreshold: noiseGate,
    onAudioLevel: meetingSession.setAudioLevel,
    startTimeRef: meetingSession.startTimeRef,
    accumulatedPauseRef: meetingSession.accumulatedPauseRef,
  })
  const whisperInterp = useLocalWhisper({
    sessionId: 'interpretation',
    sourceLanguage: interpSourceLang,
    targetLanguage: interpTargetLang,
    deviceId: interpInputDeviceId,
    sampleRate: settings.audio.sampleRate,
    noiseGateThreshold: noiseGate,
    onAudioLevel: interpSession.setAudioLevel,
    startTimeRef: interpSession.startTimeRef,
    accumulatedPauseRef: interpSession.accumulatedPauseRef,
  })
  // MyMic: independent Whisper VAD instance using default mic
  const whisperMyMic = useLocalWhisper({
    sessionId: 'mymic',
    targetSessionId: 'meeting',
    sourceLanguage: meetingSourceLang,
    targetLanguage: meetingTargetLang,
    deviceId: secondaryMicDeviceId,
    sampleRate: settings.audio.sampleRate,
    noiseGateThreshold: noiseGate,
    onAudioLevel: onMyMicAudioLevel,
    startTimeRef: meetingSession.startTimeRef,
    accumulatedPauseRef: meetingSession.accumulatedPauseRef,
  })

  // Meeting mode audio capture (disabled when using VAD-based modes — VAD handles capture)
  const meetingCaptureEnabled = isRecording && meetingModeEnabled && meetingSession.sessionState === 'connected' && !isVadBased
  const { setMuted: setMeetingCaptureMuted } = useAudioCapture({
    sessionId: 'meeting',
    deviceId: meetingInputDeviceId,
    sampleRate: settings.audio.sampleRate,
    noiseGateThreshold: noiseGate,
    onAudioLevel: meetingSession.setAudioLevel,
    enabled: meetingCaptureEnabled
  })

  // Interpretation mode audio capture (disabled when using VAD-based modes)
  const interpCaptureEnabled = isRecording && interpModeEnabled && interpSession.sessionState === 'connected' && !isVadBased
  const { setMuted: setInterpCaptureMuted } = useAudioCapture({
    sessionId: 'interpretation',
    deviceId: interpInputDeviceId,
    sampleRate: settings.audio.sampleRate,
    noiseGateThreshold: noiseGate,
    onAudioLevel: interpSession.setAudioLevel,
    enabled: interpCaptureEnabled,
    echoCancellation: true
  })

  // Debug: track audio capture enabled state
  useEffect(() => {
    debugLogRef.current(`[capture] meeting: enabled=${meetingCaptureEnabled} (recording=${isRecording}, mode=${meetingModeEnabled}, ws=${meetingSession.sessionState})`)
  }, [meetingCaptureEnabled, isRecording, meetingModeEnabled, meetingSession.sessionState])
  useEffect(() => {
    debugLogRef.current(`[capture] interp: enabled=${interpCaptureEnabled} (recording=${isRecording}, mode=${interpModeEnabled}, ws=${interpSession.sessionState})`)
  }, [interpCaptureEnabled, isRecording, interpModeEnabled, interpSession.sessionState])

  // Mute meeting capture when paused
  const isPaused = meetingSession.isPaused
  useEffect(() => {
    setMeetingCaptureMuted(isPaused)
    geminiVadMeeting.setMuted(isPaused)
    whisperMeeting.setMuted(isPaused)
  }, [isPaused, setMeetingCaptureMuted, geminiVadMeeting, whisperMeeting])

  // Mute interpretation capture when paused OR when mic toggle is off
  useEffect(() => {
    setInterpCaptureMuted(isPaused || !interpMicOpen)
    geminiVadInterp.setMuted(isPaused || !interpMicOpen)
    whisperInterp.setMuted(isPaused || !interpMicOpen)
  }, [isPaused, interpMicOpen, setInterpCaptureMuted, geminiVadInterp, whisperInterp])

  // Mute secondary mic when paused or toggled off
  // For VAD modes: mute/unmute the MyMic hook instances
  // For GPT Realtime: mute/unmute the Rust ring buffer mixer
  useEffect(() => {
    if (isVadBased) {
      geminiVadMyMic.setMuted(isPaused || !secondaryMicOpen)
      whisperMyMic.setMuted(isPaused || !secondaryMicOpen)
    } else if (secondaryMicEnabled && isRecording) {
      api.realtime.setSecondaryMicMuted('meeting', isPaused || !secondaryMicOpen).catch(() => {})
    }
  }, [isPaused, secondaryMicOpen, secondaryMicEnabled, isRecording, isVadBased, geminiVadMyMic, whisperMyMic])

  // Debug: monitor all realtime events for both sessions
  useEffect(() => {
    const unsubs: (() => void)[] = []

    // Listen for Rust-side debug logs
    unsubs.push(
      api.realtime.onDebugLog(({ msg }) => {
        debugLogRef.current(`[rust] ${msg}`)
      })
    )

    for (const sid of ['meeting', 'interpretation'] as const) {
      unsubs.push(
        api.realtime.onStateChanged(sid, ({ state }) => {
          debugLogRef.current(`[${sid}] state → ${state}`)
        })
      )
      unsubs.push(
        api.realtime.onOriginalTranscript(sid, ({ text }) => {
          debugLogRef.current(`[${sid}] transcript: "${text.slice(0, 80)}"`)
        })
      )
      unsubs.push(
        api.realtime.onTranslationDelta(sid, ({ text }) => {
          debugLogRef.current(`[${sid}] delta: "${text.slice(0, 40)}"`)
        })
      )
      unsubs.push(
        api.realtime.onTranslationDone(sid, ({ text }) => {
          debugLogRef.current(`[${sid}] translation done: "${text.slice(0, 80)}"`)
        })
      )
      unsubs.push(
        api.realtime.onError(sid, (error) => {
          debugLogRef.current(`[${sid}] ERROR: ${JSON.stringify(error).slice(0, 200)}`)
        })
      )
      unsubs.push(
        api.realtime.onResponseDone(sid, (data) => {
          const d = data as Record<string, unknown>
          const status = d?.status_details || d?.status || ''
          debugLogRef.current(`[${sid}] response.done status=${JSON.stringify(status).slice(0, 100)}`)
        })
      )
    }
    return () => unsubs.forEach((fn) => fn())
  }, [])

  // TTS playback for interpretation mode (output to selected device)
  const { playChunk, playChunkAsync, stop: stopPlayback, setMirrorDevice } = useAudioPlayback(24000)
  const playChunkRef = useRef(playChunk)
  playChunkRef.current = playChunk
  const playChunkAsyncRef = useRef(playChunkAsync)
  playChunkAsyncRef.current = playChunkAsync

  // Route TTS output exclusively to interpretation output device
  useEffect(() => {
    setMirrorDevice(interpOutputDeviceId, true)
  }, [interpOutputDeviceId, setMirrorDevice])

  // No need to listen for Realtime API audio deltas on interpretation session —
  // TTS is handled entirely via api.tts.synthesize queue (custom Qwen TTS).

  // Drain TTS queue
  const drainTtsQueue = useCallback(() => {
    if (ttsDrainingRef.current) return
    ttsDrainingRef.current = true
    const gen = ttsGenerationRef.current

    const processNext = () => {
      if (ttsGenerationRef.current !== gen || !enableTTSRef.current) {
        ttsDrainingRef.current = false
        return
      }
      const item = ttsQueueRef.current[0]
      if (!item) {
        ttsDrainingRef.current = false
        return
      }
      item.audioPromise
        .then((base64Audio) => {
          if (ttsGenerationRef.current !== gen || !enableTTSRef.current) {
            ttsDrainingRef.current = false
            return
          }
          ttsQueueRef.current.shift()
          return playChunkAsyncRef.current(base64Audio).then(() => {
            processNext()
          })
        })
        .catch(() => {
          ttsQueueRef.current.shift()
          processNext()
        })
    }
    processNext()
  }, [])

  // Enqueue TTS for interpretation entries
  const interpEntries = interpSession.entries
  useEffect(() => {
    if (!enableTTS || !isRecording || !interpModeEnabled) return

    for (const entry of interpEntries) {
      if (!entry.translatedText || ttsSentRef.current.has(entry.id)) continue
      ttsSentRef.current.add(entry.id)

      const lang = SUPPORTED_LANGUAGES.find((l) => l.code === interpTargetLang)?.englishName || interpTargetLang
      const audioPromise = api.tts.synthesize({
        text: entry.translatedText,
        voice: settings.audio.ttsVoice,
        model: settings.audio.ttsModel,
        language: lang
      })
      ttsQueueRef.current.push({ id: entry.id, audioPromise })
    }
    drainTtsQueue()
  }, [interpEntries, enableTTS, isRecording, interpModeEnabled, interpTargetLang, settings.audio.ttsVoice, settings.audio.ttsModel, drainTtsQueue])

  // Merge all entries for the transcript panel
  const meetingEntries = useMeetingStore((s) => s.sessions.meeting.entries)
  const interpEntries2 = useMeetingStore((s) => s.sessions.interpretation.entries)
  const allEntries = useMemo(() => {
    const all = [...meetingEntries, ...interpEntries2]
    return all.sort((a, b) => a.timestamp - b.timestamp)
  }, [meetingEntries, interpEntries2])
  // Determine the currently streaming translation — show from whichever session is active
  const currentTranslation = meetingSession.currentTranslation || interpSession.currentTranslation
  const translatingEntryId = meetingSession.translatingEntryId || interpSession.translatingEntryId
  const showBothModes = meetingModeEnabled && interpModeEnabled

  // Duration timer — pick the earliest non-zero startTime across active sessions
  useEffect(() => {
    if (!isRecording || isPaused) return
    const timer = setInterval(() => {
      const mStart = meetingSession.startTimeRef.current
      const iStart = interpSession.startTimeRef.current
      const startTime = mStart && iStart ? Math.min(mStart, iStart) : mStart || iStart
      if (!startTime) return
      const pause = mStart ? meetingSession.accumulatedPauseRef.current : interpSession.accumulatedPauseRef.current
      const elapsed = Date.now() - startTime - pause
      useMeetingStore.getState().setDuration(Math.max(0, elapsed))
    }, 1000)
    return () => clearInterval(timer)
  }, [isRecording, isPaused])

  // Handle mode toggle during active session
  const toggleMeetingMode = useCallback(async () => {
    const newValue = !meetingModeEnabled
    setMeetingModeEnabled(newValue)
    if (isRecording) {
      if (newValue) {
        await meetingSession.startMeeting({
          sourceLanguage: meetingSourceLang,
          targetLanguage: meetingTargetLang,
        })
        if (isLocalVadGemini) {
          try { await geminiVadMeeting.start() } catch (e) { console.error('Gemini VAD meeting toggle start failed:', e) }
          if (secondaryMicEnabledRef.current) {
            try { await geminiVadMyMic.start() } catch (e) { console.error('MyMic VAD toggle start failed:', e) }
          }
        } else if (isLocalWhisper) {
          try { await whisperMeeting.start() } catch (e) { console.error('Whisper meeting toggle start failed:', e) }
          if (secondaryMicEnabledRef.current) {
            try { await whisperMyMic.start() } catch (e) { console.error('MyMic Whisper toggle start failed:', e) }
          }
        } else {
          await meetingSession.connectSession({
            sourceLanguage: meetingSourceLang,
            targetLanguage: meetingTargetLang,
            enableTTS: false,
          })
        }
      } else {
        if (isLocalVadGemini) {
          await geminiVadMeeting.stop()
          if (geminiVadMyMic.isActive) await geminiVadMyMic.stop()
        } else if (isLocalWhisper) {
          await whisperMeeting.stop()
          if (whisperMyMic.isActive) await whisperMyMic.stop()
        } else {
          await meetingSession.disconnectSession()
        }
        await meetingSession.stopMeeting()
      }
    }
  }, [meetingModeEnabled, isRecording, meetingSession, meetingSourceLang, meetingTargetLang, isLocalVadGemini, isLocalWhisper, geminiVadMeeting, whisperMeeting, geminiVadMyMic, whisperMyMic])

  const toggleInterpMode = useCallback(async () => {
    const newValue = !interpModeEnabled
    setInterpModeEnabled(newValue)
    if (isRecording) {
      if (newValue) {
        await interpSession.startMeeting({
          sourceLanguage: interpSourceLang,
          targetLanguage: interpTargetLang,
        })
        if (isLocalVadGemini) {
          try { await geminiVadInterp.start() } catch (e) { console.error('Gemini VAD interp toggle start failed:', e) }
        } else if (isLocalWhisper) {
          try { await whisperInterp.start() } catch (e) { console.error('Whisper interp toggle start failed:', e) }
        } else {
          await interpSession.connectSession({
            sourceLanguage: interpSourceLang,
            targetLanguage: interpTargetLang,
            enableTTS: false,
          })
        }
      } else {
        ttsGenerationRef.current++
        ttsQueueRef.current = []
        ttsDrainingRef.current = false
        stopPlayback()
        setInterpMicOpen(true)
        if (isLocalVadGemini) {
          await geminiVadInterp.stop()
        } else if (isLocalWhisper) {
          await whisperInterp.stop()
        } else {
          await interpSession.disconnectSession()
        }
        await interpSession.stopMeeting()
      }
    }
  }, [interpModeEnabled, isRecording, interpSession, interpSourceLang, interpTargetLang, stopPlayback, isLocalVadGemini, isLocalWhisper, geminiVadInterp, whisperInterp])

  // Combined session state for controls bar
  const combinedSessionState = (() => {
    if (meetingModeEnabled && meetingSession.sessionState === 'connected') return 'connected'
    if (interpModeEnabled && interpSession.sessionState === 'connected') return 'connected'
    if (meetingModeEnabled && meetingSession.sessionState === 'connecting') return 'connecting'
    if (interpModeEnabled && interpSession.sessionState === 'connecting') return 'connecting'
    if (meetingModeEnabled && meetingSession.sessionState === 'error') return 'error'
    if (interpModeEnabled && interpSession.sessionState === 'error') return 'error'
    return 'disconnected'
  })() as 'disconnected' | 'connecting' | 'connected' | 'error'

  const combinedAudioLevel = Math.max(
    meetingModeEnabled ? meetingSession.audioLevel : 0,
    interpModeEnabled ? interpSession.audioLevel : 0
  )

  const duration = useMeetingStore((s) => s.duration)
  const isEnding = useMeetingStore((s) => s.isEnding)
  const setIsEnding = useMeetingStore((s) => s.setIsEnding)
  const clearEntries = useMeetingStore((s) => s.clearEntries)
  const { showToast, ToastContainer } = useToast()

  return (
    <div className="h-full flex flex-col">
      {/* Header */}
      <div className="px-6 py-4 border-b border-border">
        <h1 className="text-lg font-semibold">{t('common.nav.meeting')}</h1>
        <p className="text-sm text-muted-foreground mt-1">
          {t('meeting.subtitle')}
        </p>
      </div>

      {/* Mode Cards */}
      <div className="px-4 py-3 space-y-2 border-b border-border">
        {/* Mode guide + refresh devices */}
        <div className="flex items-center gap-3">
          <div className="relative inline-block" ref={modeGuideRef}>
            <button
              onClick={() => setShowModeGuide(!showModeGuide)}
              className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground transition-colors"
            >
              <HelpCircle size={14} />
              <span>{t('meeting.modeGuide.trigger')}</span>
            </button>

          {showModeGuide && (
            <div className="absolute left-0 top-full mt-1 z-50 w-[420px] max-h-[70vh] overflow-y-auto rounded-lg border border-border bg-card text-card-foreground shadow-lg">
              <div className="flex items-center justify-between px-4 pt-3 pb-2">
                <h3 className="text-sm font-semibold">{t('meeting.modeGuide.title')}</h3>
                <button onClick={() => setShowModeGuide(false)} className="p-0.5 rounded hover:bg-muted text-muted-foreground">
                  <X size={14} />
                </button>
              </div>
              <div className="px-4 pb-4 space-y-3 text-xs">
                {/* Meeting Mode explanation */}
                <div className="rounded-md border border-blue-500/20 bg-blue-500/5 p-2.5 space-y-1">
                  <div className="flex items-center gap-1.5 font-medium text-blue-600 dark:text-blue-400">
                    <Monitor size={13} />
                    {t('meeting.meetingMode')}
                  </div>
                  <p className="text-muted-foreground">{t('meeting.modeGuide.meetingDesc')}</p>
                </div>

                {/* Interpretation Mode explanation */}
                <div className="rounded-md border border-green-500/20 bg-green-500/5 p-2.5 space-y-1">
                  <div className="flex items-center gap-1.5 font-medium text-green-600 dark:text-green-400">
                    <Mic size={13} />
                    {t('meeting.interpretationMode')}
                  </div>
                  <p className="text-muted-foreground">{t('meeting.modeGuide.interpDesc')}</p>
                </div>

                {/* System Audio Setup Guide */}
                <div className="border-t border-border pt-3 space-y-2">
                  <p className="font-medium text-foreground">{t('settings.audio.systemAudioGuide.title')}</p>
                  <p className="text-muted-foreground">{t('settings.audio.systemAudioGuide.intro')}</p>

                  <div className="space-y-1">
                    <p className="font-medium text-foreground">{t('settings.audio.systemAudioGuide.step1Title')}</p>
                    <p className="text-muted-foreground">{t('settings.audio.systemAudioGuide.step1Desc')}</p>
                    <a
                      href={t('settings.audio.systemAudioGuide.step1Link')}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-blue-500 hover:text-blue-600 hover:underline"
                    >
                      existential.audio/blackhole <ExternalLink size={10} />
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

                  <p className="text-[11px] text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/30 rounded px-2 py-1.5">
                    {t('settings.audio.systemAudioGuide.note')}
                  </p>
                </div>
              </div>
            </div>
          )}
        </div>

          <button
            onClick={refreshDevices}
            className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground transition-colors"
            title={t('meeting.refreshDevices')}
          >
            <RefreshCw size={13} />
            <span>{t('meeting.refreshDevices')}</span>
          </button>
        </div>

        {/* Meeting Mode Card */}
        <div className={cn(
          'rounded-lg border p-3 transition-colors',
          meetingModeEnabled ? 'border-blue-500/30 bg-blue-500/5' : 'border-border bg-muted/20'
        )}>
          <div className="flex items-center justify-between mb-2">
            <div className="flex items-center gap-2">
              <Monitor size={16} className={meetingModeEnabled ? 'text-blue-500' : 'text-muted-foreground'} />
              <span className="text-sm font-medium">{t('meeting.meetingMode')}</span>
              <span className="text-[10px] text-muted-foreground">{t('meeting.meetingModeDesc')}</span>
            </div>
            <button
              onClick={toggleMeetingMode}
              disabled={isRecording && !meetingModeEnabled && !interpModeEnabled}
              className="text-muted-foreground hover:text-foreground"
            >
              {meetingModeEnabled
                ? <ToggleRight size={28} className="text-blue-500" />
                : <ToggleLeft size={28} />}
            </button>
          </div>

          {meetingModeEnabled && (
            <div className="flex items-center gap-3 text-xs">
              {/* Input device */}
              <div className="flex items-center gap-1.5">
                <Headphones size={12} className="text-muted-foreground" />
                <select
                  value={meetingInputDeviceId}
                  onChange={(e) => setMeetingInputDeviceId(e.target.value)}
                  disabled={isRecording}
                  className="px-2 py-1 rounded border border-border bg-background text-xs max-w-[180px] disabled:opacity-50"
                >
                  <option value="">{t('meeting.selectDevice')}</option>
                  {devices.map((d) => (
                    <option key={d.deviceId} value={d.deviceId}>
                      {d.label}{d.isVirtualDevice ? ` (${d.virtualType || 'virtual'})` : ''}
                    </option>
                  ))}
                </select>
              </div>

              {/* Secondary mic toggle + device */}
              <div className="flex items-center gap-1.5 border-l border-border pl-2">
                {!isRecording && (
                  <label className="flex items-center gap-1 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={secondaryMicEnabled}
                      onChange={(e) => toggleSecondaryMic(e.target.checked)}
                      disabled={isRecording}
                      className="rounded border-border w-3 h-3"
                    />
                    <Mic size={11} className={secondaryMicEnabled ? 'text-blue-400' : 'text-muted-foreground'} />
                    <span className="text-[10px] text-muted-foreground">{t('meeting.secondaryMic')}</span>
                  </label>
                )}
                {secondaryMicEnabled && !isRecording && (
                  <select
                    value={secondaryMicDeviceId}
                    onChange={(e) => setSecondaryMicDeviceId(e.target.value)}
                    disabled={isRecording}
                    className="px-1.5 py-1 rounded border border-border bg-background text-xs max-w-[140px] disabled:opacity-50"
                  >
                    <option value="">{t('meeting.selectDevice')}</option>
                    {devices.filter(d => !d.isVirtualDevice).map((d) => (
                      <option key={d.deviceId} value={d.deviceId}>{d.label}</option>
                    ))}
                  </select>
                )}
                {isRecording && secondaryMicEnabled && (
                  <button
                    onClick={() => setSecondaryMicOpen((prev) => !prev)}
                    className={cn(
                      'flex items-center gap-1 px-2 py-1 rounded-full text-[11px] transition-colors',
                      secondaryMicOpen
                        ? 'bg-blue-500/10 text-blue-600 hover:bg-blue-500/20'
                        : 'bg-muted text-muted-foreground hover:bg-muted/80'
                    )}
                  >
                    {secondaryMicOpen ? <Mic size={11} /> : <MicOff size={11} />}
                    {secondaryMicOpen ? t('meeting.micOn') : t('meeting.micOff')}
                  </button>
                )}
              </div>

              {/* Language pair */}
              <select
                value={meetingSourceLang}
                onChange={(e) => setMeetingSourceLang(e.target.value)}
                disabled={isRecording}
                className="px-1.5 py-1 rounded border border-border bg-background text-xs disabled:opacity-50"
              >
                {SUPPORTED_LANGUAGES.map((l) => (
                  <option key={l.code} value={l.code}>{l.code === 'auto' ? t('common.autoDetect') : l.label}</option>
                ))}
              </select>
              <span className="text-muted-foreground">→</span>
              <select
                value={meetingTargetLang}
                onChange={(e) => setMeetingTargetLang(e.target.value)}
                disabled={isRecording}
                className="px-1.5 py-1 rounded border border-border bg-background text-xs disabled:opacity-50"
              >
                {SUPPORTED_LANGUAGES.filter((l) => l.code !== 'auto').map((l) => (
                  <option key={l.code} value={l.code}>{l.label}</option>
                ))}
              </select>

              {/* Session status */}
              {isRecording && (
                <span className={cn(
                  'text-[10px] px-1.5 py-0.5 rounded',
                  meetingSession.sessionState === 'connected' ? 'bg-green-500/10 text-green-600' :
                  meetingSession.sessionState === 'connecting' ? 'bg-yellow-500/10 text-yellow-600' :
                  'bg-muted text-muted-foreground'
                )}>
                  {t(`meeting.${meetingSession.sessionState}` as never)}
                </span>
              )}
            </div>
          )}
        </div>

        {/* Interpretation Mode Card */}
        <div className={cn(
          'rounded-lg border p-3 transition-colors',
          interpModeEnabled ? 'border-green-500/30 bg-green-500/5' : 'border-border bg-muted/20'
        )}>
          <div className="flex items-center justify-between mb-2">
            <div className="flex items-center gap-2">
              <Mic size={16} className={interpModeEnabled ? 'text-green-500' : 'text-muted-foreground'} />
              <span className="text-sm font-medium">{t('meeting.interpretationMode')}</span>
              <span className="text-[10px] px-1.5 py-0.5 rounded-full font-medium bg-amber-500/15 text-amber-600 dark:text-amber-400 border border-amber-500/20" title={t('meeting.experimentalTooltip')}>
                {t('meeting.experimentalTag')}
              </span>
              <span className="text-[10px] text-muted-foreground">{t('meeting.interpretationModeDesc')}</span>
            </div>
            <button
              onClick={toggleInterpMode}
              disabled={(isRecording && !interpModeEnabled && !meetingModeEnabled) || !ttsConfigured}
              className="text-muted-foreground hover:text-foreground disabled:opacity-40 disabled:cursor-not-allowed"
              title={!ttsConfigured ? t('meeting.ttsNotConfigured') : undefined}
            >
              {interpModeEnabled
                ? <ToggleRight size={28} className="text-green-500" />
                : <ToggleLeft size={28} />}
            </button>
          </div>

          {!ttsConfigured && (
            <div className="flex items-start gap-2 p-2 rounded bg-yellow-500/10 border border-yellow-500/20">
              <AlertCircle size={14} className="text-yellow-600 mt-0.5 shrink-0" />
              <span className="text-xs text-yellow-700 dark:text-yellow-400">
                {t('meeting.ttsNotConfigured')}
              </span>
            </div>
          )}

          {interpModeEnabled && (
            <div className="space-y-2">
              <div className="flex items-center gap-3 text-xs flex-wrap">
                {/* Input device (mic) */}
                <div className="flex items-center gap-1.5">
                  <Mic size={12} className="text-muted-foreground" />
                  <select
                    value={interpInputDeviceId}
                    onChange={(e) => setInterpInputDeviceId(e.target.value)}
                    disabled={isRecording}
                    className="px-2 py-1 rounded border border-border bg-background text-xs max-w-[160px] disabled:opacity-50"
                  >
                    <option value="">{t('meeting.defaultMic')}</option>
                    {devices.filter((d) => !d.isVirtualDevice).map((d) => (
                      <option key={d.deviceId} value={d.deviceId}>{d.label}</option>
                    ))}
                  </select>
                </div>

                {/* Output device */}
                <div className="flex items-center gap-1.5">
                  <Volume2 size={12} className="text-muted-foreground" />
                  <select
                    value={interpOutputDeviceId}
                    onChange={(e) => setInterpOutputDeviceId(e.target.value)}
                    disabled={isRecording}
                    className="px-2 py-1 rounded border border-border bg-background text-xs max-w-[160px] disabled:opacity-50"
                  >
                    <option value="">{t('meeting.speakerOnly')}</option>
                    {virtualOutputDevices.length > 0 && (
                      <optgroup label={t('meeting.virtualDevices')}>
                        {virtualOutputDevices.map((d) => (
                          <option key={d.deviceId} value={d.deviceId}>{d.label}</option>
                        ))}
                      </optgroup>
                    )}
                    <optgroup label={t('meeting.allOutputs')}>
                      {outputDevices.filter((d) => !d.isVirtualDevice).map((d) => (
                        <option key={d.deviceId} value={d.deviceId}>{d.label}</option>
                      ))}
                    </optgroup>
                  </select>
                </div>

                {/* Language pair */}
                <select
                  value={interpSourceLang}
                  onChange={(e) => setInterpSourceLang(e.target.value)}
                  disabled={isRecording}
                  className="px-1.5 py-1 rounded border border-border bg-background text-xs disabled:opacity-50"
                >
                  {SUPPORTED_LANGUAGES.map((l) => (
                    <option key={l.code} value={l.code}>{l.code === 'auto' ? t('common.autoDetect') : l.label}</option>
                  ))}
                </select>
                <span className="text-muted-foreground">→</span>
                <select
                  value={interpTargetLang}
                  onChange={(e) => setInterpTargetLang(e.target.value)}
                  disabled={isRecording}
                  className="px-1.5 py-1 rounded border border-border bg-background text-xs disabled:opacity-50"
                >
                  {SUPPORTED_LANGUAGES.filter((l) => l.code !== 'auto').map((l) => (
                    <option key={l.code} value={l.code}>{l.label}</option>
                  ))}
                </select>

                {/* TTS toggle */}
                <button
                  onClick={() => {
                    setEnableTTS((prev) => !prev)
                    if (enableTTS) stopPlayback()
                  }}
                  className={cn(
                    'flex items-center gap-1 px-2 py-1 rounded-full text-[11px] transition-colors',
                    enableTTS
                      ? 'bg-green-500/10 text-green-600 hover:bg-green-500/20'
                      : 'bg-muted text-muted-foreground hover:bg-muted/80'
                  )}
                >
                  {enableTTS ? <Volume2 size={11} /> : <VolumeX size={11} />}
                  {enableTTS ? t('meeting.ttsOn') : t('meeting.ttsOff')}
                </button>

                {/* Mic toggle — only visible when recording */}
                {isRecording && (
                  <button
                    onClick={() => setInterpMicOpen((prev) => !prev)}
                    className={cn(
                      'flex items-center gap-1 px-2 py-1 rounded-full text-[11px] transition-colors',
                      interpMicOpen
                        ? 'bg-green-500/10 text-green-600 hover:bg-green-500/20'
                        : 'bg-muted text-muted-foreground hover:bg-muted/80'
                    )}
                  >
                    {interpMicOpen ? <Mic size={11} /> : <MicOff size={11} />}
                    {interpMicOpen ? t('meeting.micOn') : t('meeting.micOff')}
                  </button>
                )}

                {/* Session status */}
                {isRecording && (
                  <span className={cn(
                    'text-[10px] px-1.5 py-0.5 rounded',
                    interpSession.sessionState === 'connected' ? 'bg-green-500/10 text-green-600' :
                    interpSession.sessionState === 'connecting' ? 'bg-yellow-500/10 text-yellow-600' :
                    'bg-muted text-muted-foreground'
                  )}>
                    {t(`meeting.${interpSession.sessionState}` as never)}
                  </span>
                )}
              </div>

            </div>
          )}
        </div>
      </div>

      {/* Shared toolbar: translation mode + noise gate */}
      <div className="px-6 py-2 flex items-center gap-4 border-b border-border">
        {/* Translation mode toggle (hidden for VAD-based modes since they handle everything locally) */}
        {!isVadBased && (
        <button
          onClick={() => {
            setForceFallback(!forceFallback)
            meetingSession.setForceFallback(!forceFallback)
            interpSession.setForceFallback(!forceFallback)
          }}
          className={cn(
            'flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs transition-colors',
            forceFallback
              ? 'bg-primary/10 text-primary hover:bg-primary/20'
              : 'bg-muted text-muted-foreground hover:bg-muted/80'
          )}
        >
          {forceFallback ? <MessageSquareText size={14} /> : <Bot size={14} />}
          {forceFallback ? t('meeting.fallbackOn') : t('meeting.fallbackOff')}
        </button>
        )}

        {/* Noise gate slider */}
        <div className="flex items-center gap-1.5">
          <ShieldOff size={14} className="text-muted-foreground shrink-0" />
          <input
            type="range"
            min={0}
            max={0.1}
            step={0.001}
            value={noiseGate}
            onChange={(e) => {
              const v = Number(e.target.value)
              setNoiseGate(v)
              updateSettings({ audio: { ...settings.audio, noiseGateThreshold: v } })
            }}
            className="w-20 h-1.5 accent-primary"
            title={t('meeting.noiseGate')}
          />
          <span className="text-[10px] text-muted-foreground font-mono w-8">
            {noiseGate.toFixed(3)}
          </span>
        </div>

        {/* Debug toggle */}
        <button
          onClick={() => setShowDebug(!showDebug)}
          className={cn(
            'flex items-center gap-1 px-2 py-1 rounded-full text-xs transition-colors ml-auto',
            showDebug ? 'bg-orange-500/10 text-orange-600' : 'bg-muted text-muted-foreground hover:bg-muted/80'
          )}
        >
          <Bug size={12} />
          Debug
        </button>
      </div>

      {/* Debug Log Panel */}
      {showDebug && (
        <div ref={debugPanelRef} className="border-b border-border bg-black/90 text-green-400 max-h-48 overflow-y-auto font-mono text-[10px] leading-tight p-2">
          <div className="flex justify-between items-center mb-1">
            <span className="text-orange-400 font-bold">Debug Log</span>
            <button onClick={() => { debugLogsRef.current = []; setDebugLogs([]) }} className="text-red-400 hover:text-red-300 text-[10px]">Clear</button>
          </div>
          {debugLogs.map((log, i) => (
            <div key={i} className={cn(
              log.msg.includes('ERROR') ? 'text-red-400' :
              log.msg.includes('speech_') ? 'text-orange-400' :
              log.msg.includes('[rust]') ? 'text-lime-400' :
              log.msg.includes('state') ? 'text-yellow-400' :
              log.msg.includes('transcript') ? 'text-cyan-400' :
              log.msg.includes('translation') || log.msg.includes('delta') ? 'text-blue-400' :
              log.msg.includes('capture') ? 'text-purple-400' :
              log.msg.includes('START') ? 'text-green-300 font-bold' :
              'text-green-400'
            )}>
              <span className="text-gray-500">{log.time}</span> {log.msg}
            </div>
          ))}
          {debugLogs.length === 0 && <div className="text-gray-600">No events yet. Start a meeting to see debug logs.</div>}
        </div>
      )}

      {/* Transcript */}
      {showBothModes ? (
        <div className="flex-1 flex gap-0 min-h-0 border rounded-lg overflow-hidden">
          {/* Meeting panel */}
          <div className="flex-1 flex flex-col min-w-0 border-r">
            <TranscriptPanel
              entries={meetingEntries}
              currentTranslation={meetingSession.currentTranslation}
              translatingEntryId={meetingSession.translatingEntryId}
              title={t('meeting.transcript.meetingPanel')}
              colorAccent="blue"
            />
          </div>
          {/* Interpretation panel */}
          <div className="flex-1 flex flex-col min-w-0">
            <TranscriptPanel
              entries={interpEntries2}
              currentTranslation={interpSession.currentTranslation}
              translatingEntryId={interpSession.translatingEntryId}
              title={t('meeting.transcript.interpPanel')}
              colorAccent="green"
            />
          </div>
        </div>
      ) : (
        <TranscriptPanel
          entries={allEntries}
          currentTranslation={currentTranslation}
          translatingEntryId={translatingEntryId}
        />
      )}

      {/* Controls */}
      <MeetingControls
        isRecording={isRecording}
        isPaused={isPaused}
        isEnding={isEnding}
        sessionState={combinedSessionState}
        audioLevel={combinedAudioLevel}
        noiseGateThreshold={noiseGate}
        duration={duration}
        onStart={async () => {
          debugLogRef.current(`--- START --- meetingMode=${meetingModeEnabled} interpMode=${interpModeEnabled}`)
          debugLogRef.current(`meetingInput=${meetingInputDeviceId} interpInput=${interpInputDeviceId}`)
          ttsSentRef.current.clear()
          ttsQueueRef.current = []
          ttsDrainingRef.current = false
          ttsGenerationRef.current++
          setInterpMicOpen(true)
          setSecondaryMicOpen(true)

          // Create meeting records for each enabled mode
          if (meetingModeEnabled) {
            debugLogRef.current(`Creating meeting record...`)
            await meetingSession.startMeeting({
              sourceLanguage: meetingSourceLang,
              targetLanguage: meetingTargetLang,
            })
          }
          if (interpModeEnabled && ttsConfigured) {
            debugLogRef.current(`Creating interpretation record...`)
            await interpSession.startMeeting({
              sourceLanguage: interpSourceLang,
              targetLanguage: interpTargetLang,
            })
          }
          debugLogRef.current(`Records created, connecting sessions...`)

          // Connect enabled sessions
          if (meetingModeEnabled) {
            if (isLocalVadGemini) {
              debugLogRef.current(`Starting Gemini VAD meeting session: ${meetingSourceLang}→${meetingTargetLang}`)
              try {
                await geminiVadMeeting.start()
                debugLogRef.current(`Gemini VAD meeting session started`)
              } catch (e) {
                debugLogRef.current(`Gemini VAD meeting FAILED: ${e instanceof Error ? e.message : String(e)}`)
              }
            } else if (isLocalWhisper) {
              debugLogRef.current(`Starting Whisper meeting session: ${meetingSourceLang}→${meetingTargetLang}`)
              try {
                await whisperMeeting.start()
                debugLogRef.current(`Whisper meeting session started`)
              } catch (e) {
                debugLogRef.current(`Whisper meeting FAILED: ${e instanceof Error ? e.message : String(e)}`)
              }
            } else {
              debugLogRef.current(`Connecting meeting session: ${meetingSourceLang}→${meetingTargetLang}`)
              await meetingSession.connectSession({
                sourceLanguage: meetingSourceLang,
                targetLanguage: meetingTargetLang,
                enableTTS: false,
              })
              debugLogRef.current(`Meeting session connected, state=${meetingSession.sessionState}`)
            }
          }
          if (interpModeEnabled && ttsConfigured) {
            if (isLocalVadGemini) {
              debugLogRef.current(`Starting Gemini VAD interp session: ${interpSourceLang}→${interpTargetLang}`)
              try {
                await geminiVadInterp.start()
                debugLogRef.current(`Gemini VAD interp session started`)
              } catch (e) {
                debugLogRef.current(`Gemini VAD interp FAILED: ${e instanceof Error ? e.message : String(e)}`)
              }
            } else if (isLocalWhisper) {
              debugLogRef.current(`Starting Whisper interp session: ${interpSourceLang}→${interpTargetLang}`)
              try {
                await whisperInterp.start()
                debugLogRef.current(`Whisper interp session started`)
              } catch (e) {
                debugLogRef.current(`Whisper interp FAILED: ${e instanceof Error ? e.message : String(e)}`)
              }
            } else {
              debugLogRef.current(`Connecting interp session: ${interpSourceLang}→${interpTargetLang}`)
              await interpSession.connectSession({
                sourceLanguage: interpSourceLang,
                targetLanguage: interpTargetLang,
                enableTTS: false,
              })
              debugLogRef.current(`Interp session connected, state=${interpSession.sessionState}`)
            }
          }
          debugLogRef.current(`--- START COMPLETE ---`)

          // Start secondary mic capture if enabled
          if (meetingModeEnabled && secondaryMicEnabledRef.current) {
            if (isVadBased) {
              // VAD modes: start independent MyMic VAD instance (uses default mic)
              debugLogRef.current(`Starting MyMic VAD instance (default mic)`)
              try {
                if (isLocalVadGemini) {
                  await geminiVadMyMic.start()
                } else {
                  await whisperMyMic.start()
                }
                debugLogRef.current(`MyMic VAD started`)
              } catch (e) {
                debugLogRef.current(`MyMic VAD FAILED: ${e instanceof Error ? e.message : String(e)}`)
              }
            } else if (secondaryMicDeviceIdRef.current) {
              // GPT Realtime: use Rust ring buffer mixer
              debugLogRef.current(`Starting secondary mic: ${secondaryMicDeviceIdRef.current}`)
              try {
                await api.realtime.startSecondaryMic('meeting', secondaryMicDeviceIdRef.current)
                debugLogRef.current(`Secondary mic started`)
              } catch (e) {
                debugLogRef.current(`Secondary mic FAILED: ${e instanceof Error ? e.message : String(e)}`)
              }
            }
          }
        }}
        onStop={async () => {
          setIsEnding(true)
          ttsGenerationRef.current++
          ttsQueueRef.current = []
          ttsDrainingRef.current = false
          stopPlayback()
          setInterpMicOpen(true)
          setSecondaryMicOpen(true)

          // Stop secondary mic
          api.realtime.stopSecondaryMic('meeting').catch(() => {})

          // Disconnect all sessions in parallel with a timeout so stopMeeting
          // always runs even if WebSocket close hangs.
          const withTimeout = (p: Promise<void>, ms: number) =>
            Promise.race([p, new Promise<void>((r) => setTimeout(r, ms))])

          try {
            const disconnects: Promise<void>[] = []
            // Stop Gemini VAD sessions if active
            if (geminiVadMeeting.isActive) {
              disconnects.push(withTimeout(geminiVadMeeting.stop(), 3000))
            }
            if (geminiVadInterp.isActive) {
              disconnects.push(withTimeout(geminiVadInterp.stop(), 3000))
            }
            if (geminiVadMyMic.isActive) {
              disconnects.push(withTimeout(geminiVadMyMic.stop(), 3000))
            }
            // Stop Whisper sessions if active
            if (whisperMeeting.isActive) {
              disconnects.push(withTimeout(whisperMeeting.stop(), 3000))
            }
            if (whisperInterp.isActive) {
              disconnects.push(withTimeout(whisperInterp.stop(), 3000))
            }
            if (whisperMyMic.isActive) {
              disconnects.push(withTimeout(whisperMyMic.stop(), 3000))
            }
            // Always disconnect WebSocket sessions that are not in 'disconnected' state,
            // regardless of mode toggle, to avoid orphaned WebSocket connections.
            if (meetingSession.sessionState !== 'disconnected' && !geminiVadMeeting.isActive && !whisperMeeting.isActive) {
              disconnects.push(withTimeout(meetingSession.disconnectSession(), 3000))
            }
            if (interpSession.sessionState !== 'disconnected' && !geminiVadInterp.isActive && !whisperInterp.isActive) {
              disconnects.push(withTimeout(interpSession.disconnectSession(), 3000))
            }
            await Promise.all(disconnects)
          } catch (e) {
            console.warn('Error during session disconnect:', e)
          } finally {
            // Stop both meetings (each is a no-op if no meeting exists for that session)
            await meetingSession.stopMeeting()
            await interpSession.stopMeeting()
            clearEntries()
            setIsEnding(false)
            showToast(t('meeting.savedToArchive'))
          }
        }}
        onPause={async () => {
          await meetingSession.pauseMeeting()
          await interpSession.pauseMeeting()
        }}
        onResume={async () => {
          await meetingSession.resumeMeeting()
          await interpSession.resumeMeeting()
        }}
      />
      {ToastContainer}
    </div>
  )
}
