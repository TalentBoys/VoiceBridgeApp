import { useState, useEffect, useRef, useCallback } from 'react'
import { AlertCircle, Info, Volume2, VolumeX, Radio, ArrowRightLeft } from 'lucide-react'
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

export function MeetingView() {
  const { settings } = useSettingsStore()
  const { devices, outputDevices, hasVirtualDevice, systemAudioDevice, virtualDevices, virtualOutputDevices } = useAudioDevices()

  const {
    currentMeeting,
    sessionState,
    entries,
    currentTranslation,
    translatingEntryId,
    audioLevel,
    duration,
    setAudioLevel,
    startMeeting,
    stopMeeting,
    pauseMeeting,
    resumeMeeting
  } = useMeeting()

  const isRecording = !!currentMeeting
  const isPaused = currentMeeting?.status === 'paused'

  // Local TTS toggle, initialized from global settings
  const [enableTTS, setEnableTTS] = useState(settings.audio.enableTTS)
  const enableTTSRef = useRef(enableTTS)
  enableTTSRef.current = enableTTS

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
    onAudioLevel: setAudioLevel,
    enabled: isRecording && sessionState === 'connected'
  })

  // Mute audio capture when paused (stream stays alive)
  useEffect(() => {
    setCaptureMuted(isPaused)
  }, [isPaused, setCaptureMuted])

  // TTS playback with optional mirror output
  const { playChunk, stop: stopPlayback, setMirrorDevice } = useAudioPlayback(24000)
  const playChunkRef = useRef(playChunk)
  playChunkRef.current = playChunk

  // Sync mirror device selection
  useEffect(() => {
    setMirrorDevice(mirrorDeviceId)
  }, [mirrorDeviceId, setMirrorDevice])

  // Listen to TTS audio deltas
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

  return (
    <div className="h-full flex flex-col">
      {/* Header */}
      <div className="px-6 py-4 border-b border-border">
        <h1 className="text-lg font-semibold">会议翻译</h1>
        <p className="text-sm text-muted-foreground mt-1">
          实时语音翻译 · 边说边译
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
              {lang.label}
            </option>
          ))}
        </select>

        <button
          onClick={swapLanguages}
          disabled={isRecording}
          className="p-1.5 rounded-full hover:bg-muted transition-colors disabled:opacity-50"
          title="交换语言"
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
          {enableTTS ? '朗读已开启' : '朗读已关闭'}
        </button>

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
              title="语音输出到 Teams/Zoom 等应用"
            >
              <option value="">仅扬声器</option>
              {virtualOutputDevices.length > 0 && (
                <optgroup label="虚拟设备">
                  {virtualOutputDevices.map((d) => (
                    <option key={d.deviceId} value={d.deviceId}>
                      {d.label}
                    </option>
                  ))}
                </optgroup>
              )}
              <optgroup label="全部输出">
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
            <p className="font-medium text-yellow-600">未选择音频输入设备</p>
            <p className="text-muted-foreground mt-1">
              请在「设置」中选择音频输入设备。可使用内置麦克风或虚拟音频设备。
            </p>
          </div>
        </div>
      )}

      {/* Virtual device hint when using mic */}
      {deviceId && !isCapturingSystemAudio && hasVirtualDevice && !isRecording && (
        <div className="mx-6 mt-4 p-3 rounded-lg bg-blue-500/5 border border-blue-500/15 flex items-start gap-3">
          <Info size={16} className="text-blue-500 mt-0.5 shrink-0" />
          <div className="text-xs text-muted-foreground">
            当前使用麦克风录音。如需捕获系统音频，可在「设置」中切换到
            {virtualDevices.map((d) => ` ${d.label}`).join('、')}。
          </div>
        </div>
      )}

      {/* Device info */}
      {deviceId && !isRecording && (
        <div className="px-6 pt-3">
          <span className="text-xs text-muted-foreground">
            音频输入: {selectedDeviceInfo?.label || deviceId}
            {isCapturingSystemAudio && ' (捕获系统音频)'}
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
        duration={duration}
        onStart={() => startMeeting({ sourceLanguage: sourceLang, targetLanguage: targetLang })}
        onStop={stopMeeting}
        onPause={pauseMeeting}
        onResume={resumeMeeting}
      />
    </div>
  )
}
