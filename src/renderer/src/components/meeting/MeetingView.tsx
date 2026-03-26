import { useState, useEffect, useRef, useCallback, useMemo } from 'react'
import { AlertCircle, Volume2, VolumeX, Bot, MessageSquareText, ShieldOff, Headphones, Mic, Monitor, ToggleLeft, ToggleRight } from 'lucide-react'
import { useMeeting } from '../../hooks/useMeeting'
import { useAudioCapture } from '../../hooks/useAudioCapture'
import { useAudioPlayback } from '../../hooks/useAudioPlayback'
import { useSettingsStore } from '../../stores/settingsStore'
import { useMeetingStore } from '../../stores/meetingStore'
import { useAudioDevices } from '../../hooks/useAudioDevices'
import { TranscriptPanel } from './TranscriptPanel'
import { MeetingControls } from './MeetingControls'
import { cn } from '../../lib/utils'
import { SUPPORTED_LANGUAGES } from '../../lib/constants'
import { api } from '../../lib/tauri-bridge'
import { useTranslation } from '../../i18n'

export function MeetingView() {
  const { settings, updateSettings } = useSettingsStore()
  const { devices, outputDevices, virtualOutputDevices } = useAudioDevices()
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
  const [forceFallback, setForceFallback] = useState(false)

  // TTS state for interpretation mode
  const [enableTTS, setEnableTTS] = useState(true)
  const enableTTSRef = useRef(enableTTS)
  enableTTSRef.current = enableTTS

  // Custom TTS must be configured for interpretation mode
  const ttsConfigured = Boolean(settings.api.ttsUrl)

  // TTS queue for interpretation mode
  const ttsSentRef = useRef<Set<string>>(new Set())
  const ttsQueueRef = useRef<Array<{ id: string; audioPromise: Promise<string> }>>([])
  const ttsDrainingRef = useRef(false)
  const ttsGenerationRef = useRef(0)

  const isRecording = meetingSession.isRecording

  // Detect loop: interpretation output == meeting input
  const loopDetected = useMemo(() => {
    if (!meetingModeEnabled || !interpModeEnabled) return false
    if (!meetingInputDeviceId || !interpOutputDeviceId) return false
    // Compare device IDs
    return meetingInputDeviceId === interpOutputDeviceId
  }, [meetingModeEnabled, interpModeEnabled, meetingInputDeviceId, interpOutputDeviceId])

  // Meeting mode audio capture
  const { setMuted: setMeetingCaptureMuted } = useAudioCapture({
    sessionId: 'meeting',
    deviceId: meetingInputDeviceId,
    sampleRate: settings.audio.sampleRate,
    noiseGateThreshold: noiseGate,
    onAudioLevel: meetingSession.setAudioLevel,
    enabled: isRecording && meetingModeEnabled && meetingSession.sessionState === 'connected'
  })

  // Interpretation mode audio capture
  const { setMuted: setInterpCaptureMuted } = useAudioCapture({
    sessionId: 'interpretation',
    deviceId: interpInputDeviceId,
    sampleRate: settings.audio.sampleRate,
    noiseGateThreshold: noiseGate,
    onAudioLevel: interpSession.setAudioLevel,
    enabled: isRecording && interpModeEnabled && interpSession.sessionState === 'connected'
  })

  // Mute captures when paused
  const isPaused = meetingSession.isPaused
  useEffect(() => {
    setMeetingCaptureMuted(isPaused)
    setInterpCaptureMuted(isPaused)
  }, [isPaused, setMeetingCaptureMuted, setInterpCaptureMuted])

  // TTS playback for interpretation mode (output to selected device)
  const { playChunk, playChunkAsync, stop: stopPlayback, setMirrorDevice } = useAudioPlayback(24000)
  const playChunkRef = useRef(playChunk)
  playChunkRef.current = playChunk
  const playChunkAsyncRef = useRef(playChunkAsync)
  playChunkAsyncRef.current = playChunkAsync

  // Route TTS output to interpretation output device
  useEffect(() => {
    setMirrorDevice(interpOutputDeviceId)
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

  // Duration timer
  useEffect(() => {
    if (!isRecording || isPaused) return
    const timer = setInterval(() => {
      const elapsed = Date.now() - meetingSession.startTimeRef.current - meetingSession.accumulatedPauseRef.current
      useMeetingStore.getState().setDuration(elapsed)
    }, 1000)
    return () => clearInterval(timer)
  }, [isRecording, isPaused])

  // Handle mode toggle during active session
  const toggleMeetingMode = useCallback(async () => {
    const newValue = !meetingModeEnabled
    setMeetingModeEnabled(newValue)
    if (isRecording) {
      if (newValue) {
        await meetingSession.connectSession({
          sourceLanguage: meetingSourceLang,
          targetLanguage: meetingTargetLang,
          enableTTS: false,
        })
      } else {
        await meetingSession.disconnectSession()
      }
    }
  }, [meetingModeEnabled, isRecording, meetingSession, meetingSourceLang, meetingTargetLang])

  const toggleInterpMode = useCallback(async () => {
    const newValue = !interpModeEnabled
    setInterpModeEnabled(newValue)
    if (isRecording) {
      if (newValue) {
        // Always connect with enableTTS=false — TTS is handled by the custom
        // synthesize queue (api.tts.synthesize), not the Realtime API inline audio.
        await interpSession.connectSession({
          sourceLanguage: interpSourceLang,
          targetLanguage: interpTargetLang,
          enableTTS: false,
        })
      } else {
        ttsGenerationRef.current++
        ttsQueueRef.current = []
        ttsDrainingRef.current = false
        stopPlayback()
        await interpSession.disconnectSession()
      }
    }
  }, [interpModeEnabled, isRecording, interpSession, interpSourceLang, interpTargetLang, stopPlayback])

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

              {/* Loop warning */}
              {loopDetected && (
                <div className="flex items-start gap-2 p-2 rounded bg-red-500/10 border border-red-500/20">
                  <AlertCircle size={14} className="text-red-500 mt-0.5 shrink-0" />
                  <span className="text-xs text-red-600 dark:text-red-400">
                    {t('meeting.loopWarning')}
                  </span>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Shared toolbar: translation mode + noise gate */}
      <div className="px-6 py-2 flex items-center gap-4 border-b border-border">
        {/* Translation mode toggle */}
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
      </div>

      {/* Transcript */}
      <TranscriptPanel
        entries={allEntries}
        currentTranslation={currentTranslation}
        translatingEntryId={translatingEntryId}
        showSourceTag={showBothModes}
      />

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
          ttsSentRef.current.clear()
          ttsQueueRef.current = []
          ttsDrainingRef.current = false
          ttsGenerationRef.current++

          // Create meeting record
          await meetingSession.startMeeting({
            sourceLanguage: meetingSourceLang,
            targetLanguage: meetingTargetLang,
          })

          // Connect enabled sessions
          if (meetingModeEnabled) {
            await meetingSession.connectSession({
              sourceLanguage: meetingSourceLang,
              targetLanguage: meetingTargetLang,
              enableTTS: false,
            })
          }
          if (interpModeEnabled && ttsConfigured) {
            await interpSession.connectSession({
              sourceLanguage: interpSourceLang,
              targetLanguage: interpTargetLang,
              enableTTS: false,
            })
          }
        }}
        onStop={async () => {
          setIsEnding(true)
          ttsGenerationRef.current++
          ttsQueueRef.current = []
          ttsDrainingRef.current = false
          stopPlayback()

          // Disconnect all sessions in parallel with a timeout so stopMeeting
          // always runs even if WebSocket close hangs.
          const withTimeout = (p: Promise<void>, ms: number) =>
            Promise.race([p, new Promise<void>((r) => setTimeout(r, ms))])

          try {
            const disconnects: Promise<void>[] = []
            // Always disconnect sessions that are not in 'disconnected' state,
            // regardless of mode toggle, to avoid orphaned WebSocket connections.
            if (meetingSession.sessionState !== 'disconnected') {
              disconnects.push(withTimeout(meetingSession.disconnectSession(), 3000))
            }
            if (interpSession.sessionState !== 'disconnected') {
              disconnects.push(withTimeout(interpSession.disconnectSession(), 3000))
            }
            await Promise.all(disconnects)
          } catch (e) {
            console.warn('Error during session disconnect:', e)
          } finally {
            await meetingSession.stopMeeting()
            setIsEnding(false)
          }
        }}
        onPause={meetingSession.pauseMeeting}
        onResume={meetingSession.resumeMeeting}
      />
    </div>
  )
}
