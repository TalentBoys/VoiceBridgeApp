import { useState, useEffect, useCallback } from 'react'
import {
  ArrowRightLeft, Volume2, VolumeX, Copy, Check, Upload,
  FileAudio, X, Download, Play, Loader2
} from 'lucide-react'
import { open, save } from '@tauri-apps/plugin-dialog'
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow'
import { useSettingsStore } from '../../stores/settingsStore'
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

const VALID_EXTENSIONS = ['mp3', 'wav', 'm4a', 'ogg', 'flac', 'webm', 'mp4']

function getLangLabel(code: string, t?: (key: string) => string): string {
  if (code === 'auto' && t) return t('common.autoDetect')
  const lang = SUPPORTED_LANGUAGES.find((l) => l.code === code)
  if (lang) return lang.label
  return code
}

function extractFileName(filePath: string): string {
  const parts = filePath.replace(/\\/g, '/').split('/')
  return parts[parts.length - 1] || filePath
}

/** Play base64 PCM16 audio at 24kHz using Web Audio API */
async function playPcmBase64(base64: string): Promise<void> {
  const binary = atob(base64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)

  const int16 = new Int16Array(bytes.buffer)
  const float32 = new Float32Array(int16.length)
  for (let i = 0; i < int16.length; i++) float32[i] = int16[i] / 32768

  const ctx = new AudioContext({ sampleRate: 24000 })
  const buffer = ctx.createBuffer(1, float32.length, 24000)
  buffer.getChannelData(0).set(float32)
  const source = ctx.createBufferSource()
  source.buffer = buffer
  source.connect(ctx.destination)
  source.start()
  source.onended = () => ctx.close()
}

export function TranscribeView() {
  const { t } = useTranslation()
  const { settings } = useSettingsStore()

  // File selection
  const [selectedFile, setSelectedFile] = useState<{ path: string; name: string } | null>(null)
  const [isDragging, setIsDragging] = useState(false)

  // Language
  const [sourceLang, setSourceLang] = useState('auto')
  const [targetLang, setTargetLang] = useState('en')

  // Processing state
  const [status, setStatus] = useState<'idle' | 'transcribing' | 'translating' | 'done' | 'error'>('idle')
  const [error, setError] = useState('')

  // Results
  const [originalText, setOriginalText] = useState('')
  const [translatedText, setTranslatedText] = useState('')

  // TTS
  const [enableTTS, setEnableTTS] = useState(false)
  const [ttsTestPassed, setTtsTestPassed] = useState(false)
  const [ttsTesting, setTtsTesting] = useState(false)
  const [ttsAudioBase64, setTtsAudioBase64] = useState('')
  const [isTtsGenerating, setIsTtsGenerating] = useState(false)

  // History
  const [history, setHistory] = useState<HistoryEntry[]>([])
  const [showHistory, setShowHistory] = useState(false)

  // Copy feedback
  const [copiedId, setCopiedId] = useState('')

  // Load history on mount
  useEffect(() => {
    api.learning.historyList().then((data) => setHistory(data as HistoryEntry[])).catch(console.error)
  }, [])

  // Drag-and-drop via Tauri native events
  useEffect(() => {
    const webview = getCurrentWebviewWindow()
    const unlistenPromise = webview.onDragDropEvent((event) => {
      if (event.payload.type === 'enter' || event.payload.type === 'over') {
        setIsDragging(true)
      } else if (event.payload.type === 'drop') {
        setIsDragging(false)
        const paths = event.payload.paths
        if (paths.length > 0) {
          const path = paths[0]
          const ext = path.split('.').pop()?.toLowerCase() || ''
          if (VALID_EXTENSIONS.includes(ext)) {
            setSelectedFile({ path, name: extractFileName(path) })
            setOriginalText('')
            setTranslatedText('')
            setTtsAudioBase64('')
            setTtsTestPassed(false)
            setStatus('idle')
            setError('')
          } else {
            setError(t('learning.error.unsupportedFormat'))
          }
        }
      } else if (event.payload.type === 'leave') {
        setIsDragging(false)
      }
    })
    return () => {
      unlistenPromise.then((fn) => fn())
    }
  }, [t])

  const handleFileSelect = useCallback(async () => {
    const result = await open({
      multiple: false,
      filters: [{
        name: 'Audio/Video',
        extensions: VALID_EXTENSIONS
      }]
    })
    if (result) {
      const path = result as string
      setSelectedFile({ path, name: extractFileName(path) })
      setOriginalText('')
      setTranslatedText('')
      setTtsAudioBase64('')
      setTtsTestPassed(false)
      setStatus('idle')
      setError('')
    }
  }, [])

  const handleRemoveFile = () => {
    setSelectedFile(null)
    setOriginalText('')
    setTranslatedText('')
    setTtsAudioBase64('')
    setTtsTestPassed(false)
    setStatus('idle')
    setError('')
  }

  const handleTranscribe = useCallback(async () => {
    if (!selectedFile) return
    setError('')
    setOriginalText('')
    setTranslatedText('')
    setTtsAudioBase64('')

    try {
      setStatus('transcribing')
      const transcript = await api.learning.transcribeFile(
        selectedFile.path,
        sourceLang === 'auto' ? undefined : sourceLang
      )
      setOriginalText(transcript)

      setStatus('translating')
      const translation = await api.learning.translate(transcript, sourceLang, targetLang)
      setTranslatedText(translation)

      setStatus('done')

      // Auto-save to history
      api.learning
        .historyAdd({
          sourceLang,
          targetLang,
          originalText: transcript.trim(),
          translatedText: translation.trim()
        })
        .then((entry) => {
          setHistory((prev) => [entry as HistoryEntry, ...prev])
        })
        .catch(console.error)
    } catch (err) {
      setStatus('error')
      const msg = err instanceof Error ? err.message : String(err)
      if (msg.includes('25MB')) {
        setError(t('learning.error.fileTooLarge'))
      } else if (msg.includes('Unsupported')) {
        setError(t('learning.error.unsupportedFormat'))
      } else if (status === 'transcribing') {
        setError(t('learning.error.transcriptionFailed'))
      } else {
        setError(t('learning.error.translationFailed'))
      }
    }
  }, [selectedFile, sourceLang, targetLang, t, status])

  const swapLanguages = () => {
    if (status === 'transcribing' || status === 'translating') return
    const newSource = targetLang
    const newTarget = sourceLang === 'auto' ? 'zh' : sourceLang
    setSourceLang(newSource)
    setTargetLang(newTarget)
  }

  // Download scripts
  const handleDownload = useCallback(async (type: 'bilingual' | 'original' | 'translation') => {
    let content = ''
    let defaultName = ''
    const srcLabel = getLangLabel(sourceLang, t)
    const tgtLabel = getLangLabel(targetLang, t)

    if (type === 'bilingual') {
      content = `=== ${srcLabel} ===\n\n${originalText}\n\n=== ${tgtLabel} ===\n\n${translatedText}`
      defaultName = 'bilingual-script.txt'
    } else if (type === 'original') {
      content = originalText
      defaultName = 'original-script.txt'
    } else {
      content = translatedText
      defaultName = 'translation-script.txt'
    }

    const path = await save({
      filters: [{ name: 'Text', extensions: ['txt'] }],
      defaultPath: defaultName
    })
    if (path) {
      try {
        await api.learning.saveFile(path, content)
      } catch {
        setError(t('learning.error.saveFailed'))
      }
    }
  }, [originalText, translatedText, sourceLang, targetLang, t])

  // TTS test
  const handleTtsTest = useCallback(async () => {
    setTtsTesting(true)
    try {
      const sampleText = translatedText.slice(0, 100) || 'Hello, this is a TTS test.'
      const base64Audio = await api.tts.synthesize({
        text: sampleText,
        voice: settings.audio.ttsVoice,
        model: settings.audio.ttsModel
      })
      await playPcmBase64(base64Audio)
      setTtsTestPassed(true)
    } catch {
      setError(t('learning.error.ttsFailed'))
      setTtsTestPassed(false)
    } finally {
      setTtsTesting(false)
    }
  }, [translatedText, settings.audio.ttsVoice, settings.audio.ttsModel, t])

  // TTS generate full audio
  const handleTtsGenerate = useCallback(async () => {
    if (!translatedText) return
    setIsTtsGenerating(true)
    try {
      const base64Audio = await api.tts.synthesize({
        text: translatedText,
        voice: settings.audio.ttsVoice,
        model: settings.audio.ttsModel
      })
      setTtsAudioBase64(base64Audio)
    } catch {
      setError(t('learning.error.ttsFailed'))
    } finally {
      setIsTtsGenerating(false)
    }
  }, [translatedText, settings.audio.ttsVoice, settings.audio.ttsModel, t])

  // Download TTS audio as WAV
  const handleTtsDownload = useCallback(async () => {
    if (!ttsAudioBase64) return
    const path = await save({
      filters: [{ name: 'WAV Audio', extensions: ['wav'] }],
      defaultPath: 'tts-audio.wav'
    })
    if (path) {
      try {
        await api.learning.saveWav(path, ttsAudioBase64)
      } catch {
        setError(t('learning.error.saveFailed'))
      }
    }
  }, [ttsAudioBase64, t])

  // Play TTS for history entry
  const handlePlayTTS = async (text: string) => {
    try {
      const base64Audio = await api.tts.synthesize({
        text,
        voice: settings.audio.ttsVoice,
        model: settings.audio.ttsModel
      })
      await playPcmBase64(base64Audio)
    } catch (err) {
      console.error('TTS failed:', err)
    }
  }

  // Copy to clipboard
  const handleCopy = async (text: string, id: string) => {
    try {
      await navigator.clipboard.writeText(text)
    } catch {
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

  const isProcessing = status === 'transcribing' || status === 'translating'
  const hasResults = status === 'done' && (originalText || translatedText)

  // ── History view ──
  if (showHistory) {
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
            {history.length > 0 && (
              <button
                onClick={() => setShowHistory(true)}
                className="text-sm text-primary hover:underline"
              >
                {t('learning.history.title')} ({history.length})
              </button>
            )}
            {isProcessing && (
              <span className="text-sm text-muted-foreground flex items-center gap-2">
                <Loader2 size={14} className="animate-spin" />
                {status === 'transcribing' ? t('learning.status.transcribing') : t('learning.status.translating')}
              </span>
            )}
            {status === 'done' && (
              <span className="text-sm text-green-600">{t('learning.status.done')}</span>
            )}
          </div>
        </div>
      </div>

      {/* Language pair + TTS toggle */}
      <div className="px-6 py-3 flex items-center justify-center gap-4 border-b border-border">
        <select
          value={sourceLang}
          onChange={(e) => setSourceLang(e.target.value)}
          disabled={isProcessing}
          className="px-3 py-2 rounded-lg border border-border bg-background text-sm disabled:opacity-50"
        >
          {SUPPORTED_LANGUAGES.map((lang) => (
            <option key={lang.code} value={lang.code}>
              {lang.code === 'auto' ? t('common.autoDetect') : lang.label}
            </option>
          ))}
        </select>

        <button
          onClick={swapLanguages}
          disabled={isProcessing}
          className="p-2 rounded-full hover:bg-muted transition-colors disabled:opacity-50"
        >
          <ArrowRightLeft size={18} className="text-muted-foreground" />
        </button>

        <select
          value={targetLang}
          onChange={(e) => setTargetLang(e.target.value)}
          disabled={isProcessing}
          className="px-3 py-2 rounded-lg border border-border bg-background text-sm disabled:opacity-50"
        >
          {SUPPORTED_LANGUAGES.filter((l) => l.code !== 'auto').map((lang) => (
            <option key={lang.code} value={lang.code}>
              {lang.label}
            </option>
          ))}
        </select>

        <button
          onClick={() => setEnableTTS((prev) => !prev)}
          className={cn(
            'p-2 rounded-full transition-colors',
            enableTTS
              ? 'bg-primary/10 text-primary hover:bg-primary/20'
              : 'text-muted-foreground hover:bg-muted'
          )}
          title={enableTTS ? t('learning.tts.enabled') : t('learning.tts.disabled')}
        >
          {enableTTS ? <Volume2 size={18} /> : <VolumeX size={18} />}
        </button>
      </div>

      {/* Error display */}
      {error && (
        <div className="mx-6 mt-3 p-3 rounded-lg bg-destructive/10 border border-destructive/20">
          <p className="text-sm text-destructive">{error}</p>
        </div>
      )}

      {/* Main content */}
      <div className="flex-1 overflow-hidden flex flex-col">
        {/* Drop zone / file selector (shown when no results) */}
        {!hasResults && (
          <div className="flex-1 flex flex-col items-center justify-center p-6 gap-4">
            {/* Drop zone */}
            <button
              onClick={handleFileSelect}
              disabled={isProcessing}
              className={cn(
                'w-full max-w-lg border-2 border-dashed rounded-xl p-10 transition-all',
                'flex flex-col items-center justify-center gap-3 cursor-pointer',
                isDragging && 'border-primary bg-primary/5 scale-[1.02]',
                !isDragging && !isProcessing && 'border-border hover:border-primary/50 hover:bg-muted/30',
                isProcessing && 'opacity-50 cursor-not-allowed'
              )}
            >
              {isDragging ? (
                <>
                  <Upload size={40} className="text-primary" />
                  <p className="text-sm font-medium text-primary">{t('learning.dropzone.dragging')}</p>
                </>
              ) : (
                <>
                  <FileAudio size={40} className="text-muted-foreground" />
                  <p className="text-sm font-medium">{t('learning.dropzone.title')}</p>
                  <p className="text-xs text-muted-foreground">{t('learning.dropzone.description')}</p>
                  <p className="text-xs text-muted-foreground/60">{t('learning.dropzone.hint')}</p>
                </>
              )}
            </button>

            {/* Selected file info */}
            {selectedFile && (
              <div className="flex items-center gap-3 px-4 py-3 rounded-lg border border-border bg-muted/30 max-w-lg w-full">
                <FileAudio size={18} className="text-primary flex-shrink-0" />
                <span className="text-sm flex-1 truncate">{selectedFile.name}</span>
                {!isProcessing && (
                  <button
                    onClick={handleRemoveFile}
                    className="p-1 rounded-full hover:bg-muted transition-colors"
                  >
                    <X size={14} className="text-muted-foreground" />
                  </button>
                )}
              </div>
            )}

            {/* Transcribe button */}
            {selectedFile && !isProcessing && (
              <button
                onClick={handleTranscribe}
                className="px-6 py-2.5 rounded-lg bg-primary text-primary-foreground text-sm font-medium hover:bg-primary/90 transition-colors"
              >
                {t('learning.file.transcribe')}
              </button>
            )}

            {/* Processing indicator */}
            {isProcessing && (
              <div className="flex items-center gap-2 text-sm text-muted-foreground">
                <Loader2 size={16} className="animate-spin" />
                {status === 'transcribing' ? t('learning.status.transcribing') : t('learning.status.translating')}
              </div>
            )}
          </div>
        )}

        {/* Results: side-by-side panels */}
        {hasResults && (
          <>
            <div className="flex-1 grid grid-cols-2 divide-x divide-border min-h-0">
              {/* Left: original */}
              <div className="flex flex-col min-h-0">
                <div className="px-4 py-2 border-b border-border bg-muted/30">
                  <div className="flex items-center justify-between">
                    <p className="text-xs font-medium text-muted-foreground">
                      {getLangLabel(sourceLang, t)} · {t('learning.original')}
                    </p>
                    {originalText && (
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
                <div className="flex-1 overflow-y-auto p-4">
                  <p className="text-sm leading-relaxed whitespace-pre-wrap text-foreground/80">
                    {originalText}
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
                    {translatedText && (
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
                          title={t('learning.tts.playPreview')}
                        >
                          <Volume2 size={12} className="text-primary" />
                        </button>
                      </div>
                    )}
                  </div>
                </div>
                <div className="flex-1 overflow-y-auto p-4">
                  <p className="text-sm leading-relaxed whitespace-pre-wrap text-primary">
                    {translatedText}
                  </p>
                </div>
              </div>
            </div>

            {/* Action bar: downloads + TTS */}
            <div className="px-6 py-3 border-t border-border bg-muted/20 flex items-center justify-between flex-wrap gap-3">
              {/* Download buttons */}
              <div className="flex items-center gap-2">
                <span className="text-xs text-muted-foreground mr-1">{t('learning.download.title')}:</span>
                <button
                  onClick={() => handleDownload('bilingual')}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-border text-xs hover:bg-muted transition-colors"
                >
                  <Download size={12} /> {t('learning.download.bilingual')}
                </button>
                <button
                  onClick={() => handleDownload('original')}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-border text-xs hover:bg-muted transition-colors"
                >
                  <Download size={12} /> {t('learning.download.originalOnly')}
                </button>
                <button
                  onClick={() => handleDownload('translation')}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-border text-xs hover:bg-muted transition-colors"
                >
                  <Download size={12} /> {t('learning.download.translationOnly')}
                </button>
              </div>

              {/* TTS section */}
              {enableTTS && (
                <div className="flex items-center gap-2">
                  <button
                    onClick={handleTtsTest}
                    disabled={ttsTesting}
                    className={cn(
                      'flex items-center gap-1.5 px-3 py-1.5 rounded-md border text-xs transition-colors',
                      ttsTestPassed
                        ? 'border-green-500/30 text-green-600 bg-green-500/5'
                        : 'border-border hover:bg-muted'
                    )}
                  >
                    {ttsTesting ? (
                      <Loader2 size={12} className="animate-spin" />
                    ) : ttsTestPassed ? (
                      <Check size={12} />
                    ) : (
                      <Play size={12} />
                    )}
                    {ttsTesting ? t('learning.tts.testing') : ttsTestPassed ? t('learning.tts.testSuccess') : t('learning.tts.test')}
                  </button>

                  {ttsTestPassed && !ttsAudioBase64 && (
                    <button
                      onClick={handleTtsGenerate}
                      disabled={isTtsGenerating}
                      className="flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-border text-xs hover:bg-muted transition-colors"
                    >
                      {isTtsGenerating ? (
                        <Loader2 size={12} className="animate-spin" />
                      ) : (
                        <Volume2 size={12} />
                      )}
                      {isTtsGenerating ? t('learning.tts.generating') : t('learning.tts.generate')}
                    </button>
                  )}

                  {ttsAudioBase64 && (
                    <button
                      onClick={handleTtsDownload}
                      className="flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-primary text-primary-foreground text-xs hover:bg-primary/90 transition-colors"
                    >
                      <Download size={12} /> {t('learning.tts.downloadAudio')}
                    </button>
                  )}
                </div>
              )}

              {/* New file button */}
              <button
                onClick={handleRemoveFile}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-border text-xs hover:bg-muted transition-colors"
              >
                <FileAudio size={12} /> {t('learning.file.newFile')}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
