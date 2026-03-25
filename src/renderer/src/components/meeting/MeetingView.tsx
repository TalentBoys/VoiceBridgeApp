import { useState, useEffect, useRef, useCallback } from 'react'
import { AlertCircle, Info, Volume2, VolumeX, Radio, ArrowRightLeft, ShieldOff, Bot, MessageSquareText } from 'lucide-react'
import { useMeeting } from '../../hooks/useMeeting'
import { useAudioCapture } from '../../hooks/useAudioCapture'
import { useAudioPlayback } from '../../hooks/useAudioPlayback'
import { useSettingsStore } from '../../stores/settingsStore'
import { useAudioDevices } from '../../hooks/useAudioDevices'
import { TranscriptPanel } from './TranscriptPanel'
import { MeetingControls } from './MeetingControls'
import { cn } from '../../lib/utils'
import { SUPPORTED_LANGUAGES } from '../../lib/constants'
import { api } from '../../lib/tauri-bridge'
import { useTranslation } from '../../i18n'

export function MeetingView() {
  const { settings, updateSettings } = useSettingsStore()
  const { devices, outputDevices, hasVirtualDevice, systemAudioDevice, virtualDevices, virtualOutputDevices } = useAudioDevices()
  const { t } = useTranslation()

  const {
    currentMeeting,
    sessionState,
    entries,
    currentTranslation,
    translatingEntryId,
    audioLevel,
    duration,
    forceFallback,
    setAudioLevel,
    setForceFallback,
    startMeeting,
    stopMeeting,
    pauseMeeting,
    resumeMeeting
  } = useMeeting()

  // Track which entries have already been sent to TTS to avoid duplicates
  const ttsSentRef = useRef<Set<string>>(new Set())
  // Promise chain to ensure TTS audio plays in order even when requests resolve out of order
  const ttsPlayChainRef = useRef<Promise<void>>(Promise.resolve())
  // Incremented on stop/start to cancel stale TTS chains
  const ttsGenerationRef = useRef(0)

  const isRecording = !!currentMeeting
  const isPaused = currentMeeting?.status === 'paused'

  // Local TTS toggle, initialized from global settings
  const [enableTTS, setEnableTTS] = useState(settings.audio.enableTTS)
  const enableTTSRef = useRef(enableTTS)
  enableTTSRef.current = enableTTS

  // Local noise gate threshold, initialized from global settings
  const [noiseGate, setNoiseGate] = useState(settings.audio.noiseGateThreshold)

  // Local language pair, initialized from global settings
  const [sourceLang, setSourceLang] = useState(settings.translation.sourceLanguage)
  const [targetLang, setTargetLang] = useState(settings.translation.targetLanguage)

  const swapLanguages = useCallback(() => {
    if (isRecording) return
    setSourceLang(targetLang)
    setTargetLang(sourceLang)
  }, [isRecording, sourceLang, targetLang])

  // Mirror output for Teams/Zoom
  const [mirrorDeviceId, setMirrorDeviceId] = useState('')

  // Use user-selected device first; fallback to best virtual device
  const deviceId = settings.audio.inputDeviceId || systemAudioDevice?.deviceId || ''
  const hasSelectedDevice = !!settings.audio.inputDeviceId

  // Check if current device is a virtual device (can capture system audio)
  const selectedDeviceInfo = devices.find((d) => d.deviceId === deviceId)
  const isCapturingSystemAudio = selectedDeviceInfo?.isVirtualDevice || false

  // Audio capture — keep stream alive during pause (mute instead of stop)
  // to avoid Realtime API session timeout and stream rebuild overhead
  const { setMuted: setCaptureMuted } = useAudioCapture({
    deviceId,
    sampleRate: settings.audio.sampleRate,
    noiseGateThreshold: noiseGate,
    onAudioLevel: setAudioLevel,
    enabled: isRecording && sessionState === 'connected'
  })

  // Mute audio capture when paused (stream stays alive)
  useEffect(() => {
    setCaptureMuted(isPaused)
  }, [isPaused, setCaptureMuted])

  // TTS playback with optional mirror output
  const { playChunk, playChunkAsync, stop: stopPlayback, setMirrorDevice } = useAudioPlayback(24000)
  const playChunkRef = useRef(playChunk)
  playChunkRef.current = playChunk
  const playChunkAsyncRef = useRef(playChunkAsync)
  playChunkAsyncRef.current = playChunkAsync

  // Sync mirror device selection
  useEffect(() => {
    setMirrorDevice(mirrorDeviceId)
  }, [mirrorDeviceId, setMirrorDevice])

  // Listen to TTS audio deltas from Realtime API (inline audio)
  useEffect(() => {
    const unsub = api.realtime.onAudioDelta(({ audio }) => {
      if (enableTTSRef.current) {
        playChunkRef.current(audio)
      }
    })

    return () => {
      unsub()
      stopPlayback()
    }
  }, [stopPlayback])

  // Call external TTS server for each finalized translation.
  // Requests fire in parallel, but playback is sequenced via a Promise chain.
  useEffect(() => {
    if (!enableTTS || !isRecording) return

    const gen = ttsGenerationRef.current

    for (const entry of entries) {
      if (!entry.translatedText || ttsSentRef.current.has(entry.id)) continue
      ttsSentRef.current.add(entry.id)

      const lang = SUPPORTED_LANGUAGES.find((l) => l.code === targetLang)?.englishName || targetLang
      // Fire request immediately (parallel with other in-flight requests)
      const audioPromise = api.tts.synthesize({
        text: entry.translatedText,
        voice: settings.audio.ttsVoice,
        model: settings.audio.ttsModel,
        language: lang
      })

      // Chain playback: wait for previous audio to finish, then play this one
      ttsPlayChainRef.current = ttsPlayChainRef.current
        .then(() => audioPromise)
        .then((base64Audio) => {
          // Abort if meeting ended or TTS toggled off since this was queued
          if (ttsGenerationRef.current !== gen || !enableTTSRef.current) return
          return playChunkAsyncRef.current(base64Audio)
        })
        .catch((err) => {
          console.error('[MeetingView] TTS synthesis failed:', err)
        })
    }
  }, [entries, enableTTS, isRecording, targetLang, settings.audio.ttsVoice, settings.audio.ttsModel])

  return (
    <div className="h-full flex flex-col">
      {/* Header */}
      <div className="px-6 py-4 border-b border-border">
        <h1 className="text-lg font-semibold">{t('common.nav.meeting')}</h1>
        <p className="text-sm text-muted-foreground mt-1">
          {t('meeting.subtitle')}
        </p>
      </div>

      {/* Language pair + TTS + output device toolbar */}
      <div className="px-6 py-2.5 flex items-center gap-4 border-b border-border">
        {/* Source language */}
        <select
          value={sourceLang}
          onChange={(e) => setSourceLang(e.target.value)}
          disabled={isRecording}
          className="px-2.5 py-1.5 rounded-lg border border-border bg-background text-xs disabled:opacity-50"
        >
          {SUPPORTED_LANGUAGES.map((lang) => (
            <option key={lang.code} value={lang.code}>
              {lang.code === 'auto' ? t('common.autoDetect') : lang.label}
            </option>
          ))}
        </select>

        <button
          onClick={swapLanguages}
          disabled={isRecording}
          className="p-1.5 rounded-full hover:bg-muted transition-colors disabled:opacity-50"
          title={t('meeting.swapLanguages')}
        >
          <ArrowRightLeft size={14} className="text-muted-foreground" />
        </button>

        {/* Target language */}
        <select
          value={targetLang}
          onChange={(e) => setTargetLang(e.target.value)}
          disabled={isRecording}
          className="px-2.5 py-1.5 rounded-lg border border-border bg-background text-xs disabled:opacity-50"
        >
          {SUPPORTED_LANGUAGES.filter((l) => l.code !== 'auto').map((lang) => (
            <option key={lang.code} value={lang.code}>
              {lang.label}
            </option>
          ))}
        </select>

        <div className="w-px h-5 bg-border" />

        {/* TTS toggle */}
        <button
          onClick={() => {
            setEnableTTS((prev) => !prev)
            if (enableTTS) stopPlayback()
          }}
          className={cn(
            'flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs transition-colors',
            enableTTS
              ? 'bg-primary/10 text-primary hover:bg-primary/20'
              : 'bg-muted text-muted-foreground hover:bg-muted/80'
          )}
        >
          {enableTTS ? <Volume2 size={14} /> : <VolumeX size={14} />}
          {enableTTS ? t('meeting.ttsOn') : t('meeting.ttsOff')}
        </button>

        {/* Translation mode toggle: Realtime vs Chat API fallback */}
        <button
          onClick={() => setForceFallback(!forceFallback)}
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

        {/* Mirror output to virtual device (Teams/Zoom) */}
        {outputDevices.length > 0 && (
          <div className="flex items-center gap-2">
            <Radio size={14} className={cn(
              mirrorDeviceId ? 'text-green-500' : 'text-muted-foreground'
            )} />
            <select
              value={mirrorDeviceId}
              onChange={(e) => setMirrorDeviceId(e.target.value)}
              className="px-2 py-1.5 rounded-lg border border-border bg-background text-xs"
              title={t('meeting.mirrorOutputDesc')}
            >
              <option value="">{t('meeting.speakerOnly')}</option>
              {virtualOutputDevices.length > 0 && (
                <optgroup label={t('meeting.virtualDevices')}>
                  {virtualOutputDevices.map((d) => (
                    <option key={d.deviceId} value={d.deviceId}>
                      {d.label}
                    </option>
                  ))}
                </optgroup>
              )}
              <optgroup label={t('meeting.allOutputs')}>
                {outputDevices.filter((d) => !d.isVirtualDevice).map((d) => (
                  <option key={d.deviceId} value={d.deviceId}>
                    {d.label}
                  </option>
                ))}
              </optgroup>
            </select>
          </div>
        )}
      </div>

      {/* No device selected warning */}
      {!hasSelectedDevice && !systemAudioDevice && !isRecording && (
        <div className="mx-6 mt-4 p-3 rounded-lg bg-yellow-500/10 border border-yellow-500/20 flex items-start gap-3">
          <AlertCircle size={18} className="text-yellow-600 mt-0.5 shrink-0" />
          <div className="text-sm">
            <p className="font-medium text-yellow-600">{t('meeting.noInputDevice')}</p>
            <p className="text-muted-foreground mt-1">
              {t('meeting.noInputDeviceDesc')}
            </p>
          </div>
        </div>
      )}

      {/* Virtual device hint when using mic */}
      {deviceId && !isCapturingSystemAudio && hasVirtualDevice && !isRecording && (
        <div className="mx-6 mt-4 p-3 rounded-lg bg-blue-500/5 border border-blue-500/15 flex items-start gap-3">
          <Info size={16} className="text-blue-500 mt-0.5 shrink-0" />
          <div className="text-xs text-muted-foreground">
            {t('meeting.micHint')}
            {virtualDevices.map((d) => ` ${d.label}`).join(', ')}
          </div>
        </div>
      )}

      {/* Device info */}
      {deviceId && !isRecording && (
        <div className="px-6 pt-3">
          <span className="text-xs text-muted-foreground">
            {t('meeting.audioInput')}: {selectedDeviceInfo?.label || deviceId}
            {isCapturingSystemAudio && ` (${t('meeting.systemAudio')})`}
          </span>
        </div>
      )}

      {/* Transcript */}
      <TranscriptPanel
        entries={entries}
        currentTranslation={currentTranslation}
        translatingEntryId={translatingEntryId}
      />

      {/* Controls */}
      <MeetingControls
        isRecording={isRecording}
        isPaused={isPaused}
        sessionState={sessionState}
        audioLevel={audioLevel}
        noiseGateThreshold={noiseGate}
        duration={duration}
        onStart={() => {
          ttsSentRef.current.clear()
          ttsPlayChainRef.current = Promise.resolve()
          ttsGenerationRef.current++
          startMeeting({ sourceLanguage: sourceLang, targetLanguage: targetLang })
        }}
        onStop={() => {
          ttsGenerationRef.current++
          stopPlayback()
          stopMeeting()
        }}
        onPause={pauseMeeting}
        onResume={resumeMeeting}
      />
    </div>
  )
}
