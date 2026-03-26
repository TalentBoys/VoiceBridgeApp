import { useState, useEffect, useCallback, useRef } from 'react'
import { Mic, MicOff, ArrowRightLeft, Volume2, VolumeX, Copy, Check, Radio } from 'lucide-react'
import { useSettingsStore } from '../../stores/settingsStore'
import { useAudioCapture } from '../../hooks/useAudioCapture'
import { useAudioPlayback } from '../../hooks/useAudioPlayback'
import { useAudioDevices } from '../../hooks/useAudioDevices'
import { AudioLevelMeter } from '../shared/AudioLevelMeter'
import { StatusBadge } from '../shared/StatusBadge'
import { SUPPORTED_LANGUAGES } from '../../lib/constants'
import { cn } from '../../lib/utils'
import { api } from '../../lib/tauri-bridge'
import { useTranslation } from '../../i18n'

interface HistoryEntry {
  id: string
  date: string
  sourceLang: string
  targetLang: string
  originalText: string
  translatedText: string
}

function getLangLabel(code: string, t?: (key: string) => string): string {
  if (code === 'auto' && t) return t('common.autoDetect')
  const lang = SUPPORTED_LANGUAGES.find((l) => l.code === code)
  if (lang) return lang.label
  return code
}

export function LearningView() {
  const { t } = useTranslation()
  const { settings } = useSettingsStore()
  const [isActive, setIsActive] = useState(false)
  const [sessionState, setSessionState] = useState<string>('disconnected')
  const [error, setError] = useState('')
  const [sourceLang, setSourceLang] = useState('zh')
  const [targetLang, setTargetLang] = useState('en')
  const [audioLevel, setAudioLevel] = useState(0)
  const [enableTTS, setEnableTTS] = useState(false)

  // Continuous accumulated text for the entire session
  const [originalText, setOriginalText] = useState('')
  const [translatedText, setTranslatedText] = useState('')
  const [streamingTranslation, setStreamingTranslation] = useState('')

  // Refs for reading latest values inside stable callbacks
  const enableTTSRef = useRef(enableTTS)
  enableTTSRef.current = enableTTS
  const sourceLangRef = useRef(sourceLang)
  sourceLangRef.current = sourceLang
  const targetLangRef = useRef(targetLang)
  targetLangRef.current = targetLang
  const originalTextRef = useRef(originalText)
  originalTextRef.current = originalText
  const translatedTextRef = useRef(translatedText)
  translatedTextRef.current = translatedText

  // History
  const [history, setHistory] = useState<HistoryEntry[]>([])
  const [showHistory, setShowHistory] = useState(false)

  // Audio output: dual output to speakers + optional virtual device (Teams/Zoom)
  const [mirrorDeviceId, setMirrorDeviceId] = useState('')
  const { outputDevices, virtualOutputDevices } = useAudioDevices()
  const { playChunk, stop: stopPlayback, setMirrorDevice } = useAudioPlayback(24000)
  const playChunkRef = useRef(playChunk)
  playChunkRef.current = playChunk

  const originalScrollRef = useRef<HTMLDivElement>(null)
  const translatedScrollRef = useRef<HTMLDivElement>(null)

  // Audio capture — enable echo cancellation; setMuted controls mic suppression synchronously
  const { setMuted } = useAudioCapture({
    sessionId: 'meeting',
    deviceId: '',
    sampleRate: 24000,
    noiseGateThreshold: 0.01,
    onAudioLevel: setAudioLevel,
    onError: setError,
    enabled: isActive && sessionState === 'connected',
    echoCancellation: true
  })
  const setMutedRef = useRef(setMuted)
  setMutedRef.current = setMuted

  // Track pending translations for Chat API fallback
  const pendingTranslationsRef = useRef<Map<string, NodeJS.Timeout>>(new Map())
  const translationCountRef = useRef(0)
  const FALLBACK_DELAY_MS = 3000

  // Load history from main process on mount
  useEffect(() => {
    api.learning.historyList().then(setHistory).catch(console.error)
  }, [])

  // Register realtime event listeners — stable, mounted once
  useEffect(() => {
    const unsubs: (() => void)[] = []

    unsubs.push(
      api.realtime.onStateChanged('meeting', ({ state }) => {
        setSessionState(state)
      })
    )

    // Original speech transcript — append to continuous text + schedule fallback
    unsubs.push(
      api.realtime.onOriginalTranscript('meeting', ({ text }) => {
        if (!text.trim()) return
        const trimmed = text.trim()
        setOriginalText((prev) => {
          if (prev.length === 0) return trimmed
          return prev + '\n' + trimmed
        })

        // Track how many translations we expect vs how many have arrived
        const seqId = ++translationCountRef.current
        // Schedule Chat API fallback in case Realtime translation gets cancelled
        const timer = setTimeout(async () => {
          pendingTranslationsRef.current.delete(String(seqId))
          try {
            const translated = await api.realtime.translateText(
              trimmed,
              sourceLangRef.current,
              targetLangRef.current
            )
            if (translated) {
              setTranslatedText((prev) => {
                if (prev.length === 0) return translated
                return prev + '\n' + translated
              })
            }
          } catch (err) {
            console.error('[Learning] Fallback translation failed:', err)
          }
        }, FALLBACK_DELAY_MS)
        pendingTranslationsRef.current.set(String(seqId), timer)
      })
    )

    // Streaming translation delta
    unsubs.push(
      api.realtime.onTranslationDelta('meeting', ({ text }) => {
        setStreamingTranslation((prev) => prev + text)
      })
    )

    // Translation complete — cancel ALL pending fallback timers + append to accumulated text
    unsubs.push(
      api.realtime.onTranslationDone('meeting', ({ text }) => {
        // Realtime translation arrived — cancel all pending fallbacks to prevent duplicates
        const pending = pendingTranslationsRef.current
        if (pending.size > 0) {
          pending.forEach((timer) => clearTimeout(timer))
          pending.clear()
        }
        if (text.trim()) {
          setTranslatedText((prev) => {
            if (prev.length === 0) return text.trim()
            return prev + '\n' + text.trim()
          })
        }
        setStreamingTranslation('')
      })
    )

    // Custom TTS: when a final translation arrives and TTS is enabled,
    // synthesize via api.tts.synthesize (Qwen TTS), NOT the Realtime API.
    unsubs.push(
      api.realtime.onTranslationDone('meeting', ({ text: ttsText }) => {
        const trimmed = ttsText?.trim()
        if (!trimmed || !enableTTSRef.current) return
        setMutedRef.current(true)
        api.tts.synthesize({
          text: trimmed,
          voice: settings.audio.ttsVoice,
          model: settings.audio.ttsModel
        })
          .then((base64Audio) => {
            if (enableTTSRef.current) {
              playChunkRef.current(base64Audio)
            }
          })
          .catch((err) => console.error('[Learning] Custom TTS failed:', err))
          .finally(() => {
            setTimeout(() => setMutedRef.current(false), 600)
          })
      })
    )

    unsubs.push(
      api.realtime.onError('meeting', (err: unknown) => {
        console.error('Realtime error:', err)
        setError(t('learning.error.realtimeFailed'))
      })
    )

    return () => {
      unsubs.forEach((fn) => fn())
      // Clear all pending fallback timers
      pendingTranslationsRef.current.forEach((timer) => clearTimeout(timer))
      pendingTranslationsRef.current.clear()
    }
  }, [])

  // Auto-scroll
  useEffect(() => {
    if (originalScrollRef.current) {
      originalScrollRef.current.scrollTop = originalScrollRef.current.scrollHeight
    }
  }, [originalText])

  useEffect(() => {
    if (translatedScrollRef.current) {
      translatedScrollRef.current.scrollTop = translatedScrollRef.current.scrollHeight
    }
  }, [translatedText, streamingTranslation])

  const start = useCallback(async () => {
    setError('')
    setOriginalText('')
    setTranslatedText('')
    setStreamingTranslation('')
    setShowHistory(false)
    setIsActive(true)

    try {
      await api.realtime.connect({
        sessionId: 'meeting',
        sourceLanguage: sourceLang,
        targetLanguage: targetLang,
        enableTTS: false,
        ttsVoice: settings.audio.ttsVoice,
        silenceDurationMs: settings.audio.silenceDurationMs,
        vadThreshold: settings.audio.vadThreshold
      })
    } catch (err) {
      console.error('Failed to start:', err)
      setIsActive(false)
      setError(t('learning.error.connectionFailed'))
    }
  }, [sourceLang, targetLang, settings.audio.ttsVoice, t])

  const stop = useCallback(async () => {
    // Clear pending fallback timers
    pendingTranslationsRef.current.forEach((timer) => clearTimeout(timer))
    pendingTranslationsRef.current.clear()

    await api.realtime.disconnect('meeting')
    stopPlayback()
    setIsActive(false)
    setSessionState('disconnected')
    setAudioLevel(0)

    // Save session to persistent history via main process (read from refs, not state updaters)
    const curOriginal = originalTextRef.current
    const curTranslated = translatedTextRef.current
    if (curOriginal.trim() || curTranslated.trim()) {
      api.learning
        .historyAdd({
          sourceLang: sourceLangRef.current,
          targetLang: targetLangRef.current,
          originalText: curOriginal.trim(),
          translatedText: curTranslated.trim()
        })
        .then((entry) => {
          setHistory((prev) => [entry, ...prev])
        })
        .catch(console.error)
    }
  }, [stopPlayback])

  const swapLanguages = () => {
    if (isActive) return
    setSourceLang(targetLang)
    setTargetLang(sourceLang)
    setOriginalText('')
    setTranslatedText('')
    setError('')
  }

  const handlePlayTTS = async (text: string) => {
    // Stop any previous audio before playing new TTS
    stopPlayback()
    try {
      const base64Audio = await api.tts.synthesize({
        text,
        voice: settings.audio.ttsVoice,
        model: settings.audio.ttsModel
      })
      playChunk(base64Audio)
    } catch (err) {
      console.error('TTS failed:', err)
    }
  }

  // Copy text to clipboard with brief visual feedback
  const [copiedId, setCopiedId] = useState('')
  const handleCopy = async (text: string, id: string) => {
    try {
      await navigator.clipboard.writeText(text)
    } catch {
      // Fallback for clipboard API restrictions
      const textarea = document.createElement('textarea')
      textarea.value = text
      textarea.style.position = 'fixed'
      textarea.style.opacity = '0'
      document.body.appendChild(textarea)
      textarea.select()
      document.execCommand('copy')
      document.body.removeChild(textarea)
    }
    setCopiedId(id)
    setTimeout(() => setCopiedId(''), 1500)
  }

  const deleteHistory = async (id: string) => {
    await api.learning.historyDelete(id)
    setHistory((prev) => prev.filter((h) => h.id !== id))
  }

  const clearAllHistory = async () => {
    await api.learning.historyClear()
    setHistory([])
  }

  const hasContent = originalText || translatedText || streamingTranslation

  // ── History view ──
  if (showHistory && !isActive) {
    return (
      <div className="h-full flex flex-col">
        <div className="px-6 py-4 border-b border-border">
          <div className="flex items-center justify-between">
            <h1 className="text-lg font-semibold">{t('learning.history.title')}</h1>
            <div className="flex items-center gap-3">
              {history.length > 0 && (
                <button
                  onClick={clearAllHistory}
                  className="text-sm text-destructive hover:underline"
                >
                  {t('learning.history.clear')}
                </button>
              )}
              <button
                onClick={() => setShowHistory(false)}
                className="text-sm text-primary hover:underline"
              >
                {t('common.actions.back')}
              </button>
            </div>
          </div>
        </div>
        <div className="flex-1 overflow-y-auto px-6 py-4">
          {history.length === 0 && (
            <p className="text-center text-muted-foreground mt-10">{t('learning.history.empty')}</p>
          )}
          <div className="space-y-4">
            {history.map((entry) => (
              <div key={entry.id} className="border border-border rounded-lg p-4">
                <div className="flex items-center justify-between mb-3">
                  <span className="text-xs text-muted-foreground">{entry.date}</span>
                  <div className="flex items-center gap-2">
                    <span className="text-xs text-muted-foreground">
                      {getLangLabel(entry.sourceLang, t)} → {getLangLabel(entry.targetLang, t)}
                    </span>
                    <button
                      onClick={() => deleteHistory(entry.id)}
                      className="text-xs text-destructive hover:underline"
                    >
                      {t('common.actions.delete')}
                    </button>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="p-3 rounded bg-muted/50">
                    <div className="flex items-center justify-between mb-1">
                      <p className="text-xs text-muted-foreground">
                        {getLangLabel(entry.sourceLang, t)}
                      </p>
                      {entry.originalText && (
                        <button
                          onClick={() => handleCopy(entry.originalText, `hist-orig-${entry.id}`)}
                          className="p-1 rounded-full hover:bg-muted transition-colors"
                          title={t('common.actions.copy')}
                        >
                          {copiedId === `hist-orig-${entry.id}` ? (
                            <Check size={12} className="text-green-500" />
                          ) : (
                            <Copy size={12} className="text-muted-foreground" />
                          )}
                        </button>
                      )}
                    </div>
                    <p className="text-sm leading-relaxed whitespace-pre-wrap">
                      {entry.originalText || t('learning.noContent')}
                    </p>
                  </div>
                  <div className="p-3 rounded bg-primary/5">
                    <div className="flex items-center justify-between mb-1">
                      <p className="text-xs text-muted-foreground">
                        {getLangLabel(entry.targetLang, t)}
                      </p>
                      <div className="flex items-center gap-1">
                        {entry.translatedText && (
                          <button
                            onClick={() => handleCopy(entry.translatedText, `hist-trans-${entry.id}`)}
                            className="p-1 rounded-full hover:bg-muted transition-colors"
                            title={t('common.actions.copy')}
                          >
                            {copiedId === `hist-trans-${entry.id}` ? (
                              <Check size={12} className="text-green-500" />
                            ) : (
                              <Copy size={12} className="text-muted-foreground" />
                            )}
                          </button>
                        )}
                        {entry.translatedText && (
                          <button
                            onClick={() => handlePlayTTS(entry.translatedText)}
                            className="p-1 rounded-full hover:bg-muted transition-colors"
                            title={t('learning.history.playTTS')}
                          >
                            <Volume2 size={12} className="text-primary" />
                          </button>
                        )}
                      </div>
                    </div>
                    <p className="text-sm leading-relaxed text-primary whitespace-pre-wrap">
                      {entry.translatedText || t('learning.noContent')}
                    </p>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    )
  }

  // Compute TTS button title without ternary
  let ttsTitle = t('learning.ttsOff')
  if (enableTTS) {
    ttsTitle = t('learning.ttsOn')
  }

  // ── Main view ──
  return (
    <div className="h-full flex flex-col">
      {/* Header */}
      <div className="px-6 py-4 border-b border-border">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-lg font-semibold">{t('learning.title')}</h1>
            <p className="text-sm text-muted-foreground mt-1">{t('learning.subtitle')}</p>
          </div>
          <div className="flex items-center gap-3">
            {!isActive && history.length > 0 && (
              <button
                onClick={() => setShowHistory(true)}
                className="text-sm text-primary hover:underline"
              >
                {t('learning.history.title')} ({history.length})
              </button>
            )}
            {isActive && (
              <>
                <AudioLevelMeter level={audioLevel} bars={12} />
                <StatusBadge
                  status={sessionState === 'connected' ? 'connected' : 'connecting'}
                />
              </>
            )}
          </div>
        </div>
      </div>

      {/* Language pair + TTS toggle */}
      <div className="px-6 py-3 flex items-center justify-center gap-4 border-b border-border">
        <select
          value={sourceLang}
          onChange={(e) => setSourceLang(e.target.value)}
          disabled={isActive}
          className="px-3 py-2 rounded-lg border border-border bg-background text-sm disabled:opacity-50"
        >
          {SUPPORTED_LANGUAGES.filter((l) => l.code !== 'auto').map((lang) => (
            <option key={lang.code} value={lang.code}>
              {lang.label}
            </option>
          ))}
        </select>

        <button
          onClick={swapLanguages}
          disabled={isActive}
          className="p-2 rounded-full hover:bg-muted transition-colors disabled:opacity-50"
        >
          <ArrowRightLeft size={18} className="text-muted-foreground" />
        </button>

        <select
          value={targetLang}
          onChange={(e) => setTargetLang(e.target.value)}
          disabled={isActive}
          className="px-3 py-2 rounded-lg border border-border bg-background text-sm disabled:opacity-50"
        >
          {SUPPORTED_LANGUAGES.filter((l) => l.code !== 'auto').map((lang) => (
            <option key={lang.code} value={lang.code}>
              {lang.label}
            </option>
          ))}
        </select>

        <button
          onClick={() => {
            setEnableTTS((prev) => !prev)
            if (enableTTS) stopPlayback()
          }}
          className={cn(
            'p-2 rounded-full transition-colors',
            enableTTS
              ? 'bg-primary/10 text-primary hover:bg-primary/20'
              : 'text-muted-foreground hover:bg-muted'
          )}
          title={ttsTitle}
        >
          {enableTTS ? <Volume2 size={18} /> : <VolumeX size={18} />}
        </button>

        {/* Mirror output to virtual device (Teams/Zoom) */}
        {outputDevices.length > 0 && (
          <div className="flex items-center gap-2">
            <Radio size={16} className={cn(
              mirrorDeviceId ? 'text-green-500' : 'text-muted-foreground'
            )} />
            <select
              value={mirrorDeviceId}
              onChange={(e) => {
                setMirrorDeviceId(e.target.value)
                setMirrorDevice(e.target.value)
              }}
              className="px-2 py-1.5 rounded-lg border border-border bg-background text-xs"
              title={t('learning.mirrorOutputDesc')}
            >
              <option value="">{t('learning.speakerOnly')}</option>
              {virtualOutputDevices.length > 0 && (
                <optgroup label={t('learning.virtualDevices')}>
                  {virtualOutputDevices.map((d) => (
                    <option key={d.deviceId} value={d.deviceId}>
                      {d.label}
                    </option>
                  ))}
                </optgroup>
              )}
              <optgroup label={t('learning.allOutputs')}>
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

      {/* Error display */}
      {error && (
        <div className="mx-6 mt-3 p-3 rounded-lg bg-destructive/10 border border-destructive/20">
          <p className="text-sm text-destructive">{error}</p>
        </div>
      )}

      {/* Main content */}
      <div className="flex-1 overflow-hidden">
        {/* Empty states */}
        {!hasContent && !isActive && (
          <div className="h-full flex items-center justify-center text-muted-foreground">
            <div className="text-center">
              <p className="text-lg">{t('learning.emptyState.title')}</p>
              <p className="text-sm mt-2">{t('learning.emptyState.description')}</p>
            </div>
          </div>
        )}

        {!hasContent && isActive && sessionState !== 'connected' && (
          <div className="h-full flex items-center justify-center text-muted-foreground">
            <p className="text-sm">{t('common.status.connecting')}</p>
          </div>
        )}

        {!hasContent && isActive && sessionState === 'connected' && (
          <div className="h-full flex items-center justify-center text-muted-foreground">
            <div className="text-center">
              <p className="text-lg">{t('learning.startSpeaking')}</p>
              <p className="text-sm mt-2">{t('learning.autoTranslateHint')}</p>
            </div>
          </div>
        )}

        {/* Side-by-side: original + translation */}
        {hasContent && (
          <div className="h-full grid grid-cols-2 divide-x divide-border">
            {/* Left: original */}
            <div className="flex flex-col min-h-0">
              <div className="px-4 py-2 border-b border-border bg-muted/30">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-medium text-muted-foreground">
                    {getLangLabel(sourceLang, t)} · {t('learning.original')}
                  </p>
                  {originalText && !isActive && (
                    <button
                      onClick={() => handleCopy(originalText, 'main-original')}
                      className="p-1 rounded-full hover:bg-muted transition-colors"
                      title={t('learning.history.copyOriginal')}
                    >
                      {copiedId === 'main-original' ? (
                        <Check size={12} className="text-green-500" />
                      ) : (
                        <Copy size={12} className="text-muted-foreground" />
                      )}
                    </button>
                  )}
                </div>
              </div>
              <div ref={originalScrollRef} className="flex-1 overflow-y-auto p-4">
                <p className="text-sm leading-relaxed whitespace-pre-wrap text-foreground/80">
                  {originalText || (
                    <span className="text-muted-foreground italic">{t('learning.waitingRecognition')}</span>
                  )}
                </p>
              </div>
            </div>

            {/* Right: translation */}
            <div className="flex flex-col min-h-0">
              <div className="px-4 py-2 border-b border-border bg-primary/5">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-medium text-muted-foreground">
                    {getLangLabel(targetLang, t)} · {t('learning.translation')}
                  </p>
                  {translatedText && !isActive && (
                    <div className="flex items-center gap-1">
                      <button
                        onClick={() => handleCopy(translatedText, 'main-translated')}
                        className="p-1 rounded-full hover:bg-muted transition-colors"
                        title={t('learning.history.copyTranslation')}
                      >
                        {copiedId === 'main-translated' ? (
                          <Check size={12} className="text-green-500" />
                        ) : (
                          <Copy size={12} className="text-muted-foreground" />
                        )}
                      </button>
                      <button
                        onClick={() => handlePlayTTS(translatedText)}
                        className="p-1 rounded-full hover:bg-muted transition-colors"
                        title={t('learning.readAll')}
                      >
                        <Volume2 size={12} className="text-primary" />
                      </button>
                    </div>
                  )}
                </div>
              </div>
              <div ref={translatedScrollRef} className="flex-1 overflow-y-auto p-4">
                <p className="text-sm leading-relaxed whitespace-pre-wrap text-primary">
                  {translatedText}
                  {streamingTranslation && (
                    <span className="text-primary/60">
                      {translatedText ? '\n' : ''}
                      {streamingTranslation}
                      <span className="inline-block w-1 h-3.5 bg-primary/50 animate-pulse ml-0.5" />
                    </span>
                  )}
                  {!translatedText && !streamingTranslation && (
                    <span className="text-muted-foreground italic">{t('learning.waitingTranslation')}</span>
                  )}
                </p>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Mic button */}
      <div className="flex flex-col items-center gap-3 py-5 border-t border-border bg-muted/20">
        <button
          onClick={isActive ? stop : start}
          className={cn(
            'w-16 h-16 rounded-full flex items-center justify-center transition-all',
            isActive
              ? 'bg-red-500 hover:bg-red-600 text-white animate-pulse'
              : 'bg-primary hover:bg-primary/90 text-primary-foreground'
          )}
        >
          {isActive ? <MicOff size={28} /> : <Mic size={28} />}
        </button>
        <span className="text-xs text-muted-foreground">
          {isActive && t('learning.clickToStop')}
          {!isActive && t('learning.clickToStart')}
        </span>
      </div>
    </div>
  )
}
