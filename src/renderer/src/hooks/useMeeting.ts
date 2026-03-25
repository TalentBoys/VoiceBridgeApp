import { useEffect, useRef, useCallback, useState } from 'react'
import { useMeetingStore } from '../stores/meetingStore'
import { useSettingsStore } from '../stores/settingsStore'
import { v4 as uuidv4 } from 'uuid'
import { api } from '../lib/tauri-bridge'

// Time to wait for Realtime translation before falling back to Chat API
const TRANSLATION_FALLBACK_DELAY_MS = 3000

// Common Whisper hallucination patterns triggered by non-speech sounds
// (keyboard clicks, mouse clicks, background noise)
const HALLUCINATION_PATTERNS = [
  /^(bye[\s-]*)+\.?$/i,
  /^good[\s-]*bye\.?$/i,
  /^thank(s| you)\.?$/i,
  /^okay\.?$/i,
  /^yeah\.?$/i,
  /^hmm\.?$/i,
  /^uh\.?$/i,
  /^oh\.?$/i,
  /^(sub|字幕|翻译|翻譯).*?(amara|社群|志愿|志願)/i,
  /^you$/i,
  /^再见[。！]?$/i,
  /^さようなら[。]?$/i,
]

// Maximum allowed consecutive duplicates within a time window
const DEDUP_WINDOW_MS = 5000
const MAX_CONSECUTIVE_DUPES = 1

// Hook to manage the complete meeting lifecycle
export function useMeeting() {
  const {
    currentMeeting,
    sessionState,
    entries,
    currentTranslation,
    translatingEntryId,
    audioLevel,
    duration,
    setCurrentMeeting,
    setSessionState,
    addEntry,
    appendTranslationDelta,
    finalizeTranslation,
    setAudioLevel,
    setDuration,
    clearEntries
  } = useMeetingStore()

  const { settings } = useSettingsStore()
  const startTimeRef = useRef<number>(0)
  const pauseTimeRef = useRef<number>(0)
  const accumulatedPauseRef = useRef<number>(0)
  const lastEntryIdRef = useRef<string>('')
  // Track fallback timers so they can be cancelled when Realtime translation arrives
  const fallbackTimersRef = useRef<Map<string, NodeJS.Timeout>>(new Map())
  // Prevent reconnect when user intentionally stops the meeting
  const intentionalDisconnectRef = useRef(false)
  // Prevent concurrent reconnect attempts
  const reconnectingRef = useRef(false)
  // Track recent transcripts for deduplication
  const recentTranscriptsRef = useRef<{ text: string; time: number }[]>([])
  // Force all translations through Chat API fallback (skip Realtime translation)
  const forceFallbackRef = useRef(false)
  const [forceFallback, _setForceFallback] = useState(false)
  const setForceFallback = useCallback((val: boolean) => {
    forceFallbackRef.current = val
    _setForceFallback(val)
  }, [])

  const isRecording = !!currentMeeting
  const isPaused = currentMeeting?.status === 'paused'

  // Reactive timer: runs only when recording and not paused
  useEffect(() => {
    if (!isRecording || isPaused) return

    const timer = setInterval(() => {
      const elapsed = Date.now() - startTimeRef.current - accumulatedPauseRef.current
      setDuration(elapsed)
    }, 1000)

    return () => clearInterval(timer)
  }, [isRecording, isPaused, setDuration])

  // Cancel a pending fallback timer for a given entry
  const cancelFallbackTimer = useCallback((entryId: string) => {
    const timer = fallbackTimersRef.current.get(entryId)
    if (timer) {
      clearTimeout(timer)
      fallbackTimersRef.current.delete(entryId)
    }
  }, [])

  // Refs for reading latest language values inside stable callbacks
  const sourceLangRef = useRef(settings.translation.sourceLanguage)
  sourceLangRef.current = settings.translation.sourceLanguage
  const targetLangRef = useRef(settings.translation.targetLanguage)
  targetLangRef.current = settings.translation.targetLanguage

  // Schedule a Chat API fallback translation for an entry
  const scheduleFallback = useCallback(
    (entryId: string, originalText: string) => {
      const delay = forceFallbackRef.current ? 0 : TRANSLATION_FALLBACK_DELAY_MS
      const timer = setTimeout(async () => {
        fallbackTimersRef.current.delete(entryId)

        // Check if this entry already got a Realtime translation
        const state = useMeetingStore.getState()
        const entry = state.entries.find((e) => e.id === entryId)
        if (entry && entry.translatedText) return

        // Collect recent translated entries as context (up to 5)
        const context: [string, string][] = state.entries
          .filter((e) => e.id !== entryId && e.originalText && e.translatedText)
          .slice(-5)
          .map((e) => [e.originalText, e.translatedText])

        // Call Chat API fallback with context
        try {
          const translatedText = await api.realtime.translateText(
            originalText,
            sourceLangRef.current,
            targetLangRef.current,
            context
          )
          if (translatedText) {
            // Double-check entry still needs translation (Realtime may have arrived while we waited)
            const latest = useMeetingStore.getState()
            const current = latest.entries.find((e) => e.id === entryId)
            if (current && !current.translatedText) {
              finalizeTranslation(translatedText, entryId)
              api.meeting.updateLastEntry({ translatedText, entryId })
            }
          }
        } catch (err) {
          console.error('[useMeeting] Fallback translation failed:', err)
        }
      }, delay)

      fallbackTimersRef.current.set(entryId, timer)
    },
    [finalizeTranslation]
  )

  // Register realtime event listeners
  useEffect(() => {
    const unsubs: (() => void)[] = []

    unsubs.push(
      api.realtime.onStateChanged(({ state }) => {
        setSessionState(state as typeof sessionState)

        // Auto-reconnect when connection drops during active recording
        if (state === 'disconnected' && !intentionalDisconnectRef.current && !reconnectingRef.current) {
          const meeting = useMeetingStore.getState().currentMeeting
          if (meeting && meeting.status === 'recording') {
            reconnectingRef.current = true
            console.log('[useMeeting] Connection dropped during recording, auto-reconnecting...')
            api.realtime.connect({
              sourceLanguage: sourceLangRef.current,
              targetLanguage: targetLangRef.current,
              enableTTS: settings.audio.enableTTS,
              ttsVoice: settings.audio.ttsVoice,
              silenceDurationMs: settings.audio.silenceDurationMs,
              vadThreshold: settings.audio.vadThreshold
            }).then(() => {
              console.log('[useMeeting] Auto-reconnect succeeded')
            }).catch((err) => {
              console.error('[useMeeting] Auto-reconnect failed:', err)
            }).finally(() => {
              reconnectingRef.current = false
            })
          }
        }
      })
    )

    unsubs.push(
      api.realtime.onOriginalTranscript(({ text }) => {
        const trimmed = text.trim()
        if (!trimmed) return

        // Filter out known Whisper hallucinations (keyboard clicks, noise)
        if (HALLUCINATION_PATTERNS.some((p) => p.test(trimmed))) {
          console.log('[useMeeting] Filtered hallucination:', trimmed)
          return
        }

        // Deduplicate: skip if same text appeared recently
        const now = Date.now()
        const recent = recentTranscriptsRef.current.filter((r) => now - r.time < DEDUP_WINDOW_MS)
        const dupeCount = recent.filter((r) => r.text === trimmed).length
        recentTranscriptsRef.current = [...recent, { text: trimmed, time: now }]
        if (dupeCount >= MAX_CONSECUTIVE_DUPES) {
          console.log('[useMeeting] Filtered duplicate:', trimmed)
          return
        }

        const entryId = uuidv4()
        lastEntryIdRef.current = entryId
        const entry = {
          id: entryId,
          timestamp: Date.now() - startTimeRef.current - accumulatedPauseRef.current,
          originalText: trimmed,
          translatedText: '',
          sourceLanguage: sourceLangRef.current
        }
        addEntry(entry)
        api.meeting.addEntry(entry)

        // Schedule Chat API fallback in case Realtime doesn't translate this entry
        scheduleFallback(entryId, trimmed)
      })
    )

    unsubs.push(
      api.realtime.onTranslationDelta(({ text }) => {
        if (forceFallbackRef.current) return
        appendTranslationDelta(text, lastEntryIdRef.current)
      })
    )

    unsubs.push(
      api.realtime.onTranslationDone(({ text }) => {
        if (forceFallbackRef.current) return
        const entryId = lastEntryIdRef.current
        // Realtime translation arrived — cancel the fallback timer
        cancelFallbackTimer(entryId)

        finalizeTranslation(text, entryId)
        api.meeting.updateLastEntry({ translatedText: text, entryId })
      })
    )

    unsubs.push(
      api.realtime.onError((error) => {
        console.error('Realtime error:', error)
      })
    )

    return () => {
      unsubs.forEach((fn) => fn())
      // Clear all pending fallback timers on cleanup
      fallbackTimersRef.current.forEach((timer) => clearTimeout(timer))
      fallbackTimersRef.current.clear()
    }
  }, [
    scheduleFallback,
    cancelFallbackTimer
  ])

  const startMeeting = useCallback(async (options?: {
    sourceLanguage?: string
    targetLanguage?: string
  }) => {
    const srcLang = options?.sourceLanguage || settings.translation.sourceLanguage
    const tgtLang = options?.targetLanguage || settings.translation.targetLanguage

    // Update refs so fallback callbacks use the correct languages
    sourceLangRef.current = srcLang
    targetLangRef.current = tgtLang

    clearEntries()
    accumulatedPauseRef.current = 0
    intentionalDisconnectRef.current = false

    const meeting = await api.meeting.create({
      sourceLanguage: srcLang,
      targetLanguage: tgtLang,
      audioSource: settings.audio.inputDeviceId
    })

    setCurrentMeeting(meeting)
    startTimeRef.current = Date.now()

    await api.realtime.connect({
      sourceLanguage: srcLang,
      targetLanguage: tgtLang,
      enableTTS: settings.audio.enableTTS,
      ttsVoice: settings.audio.ttsVoice,
      silenceDurationMs: settings.audio.silenceDurationMs,
      vadThreshold: settings.audio.vadThreshold,
      realtimePrompt: settings.translation.realtimePrompt
    })
  }, [settings, clearEntries, setCurrentMeeting])

  const stopMeeting = useCallback(async () => {
    // Mark as intentional so auto-reconnect doesn't fire
    intentionalDisconnectRef.current = true

    // Clear all pending fallback timers
    fallbackTimersRef.current.forEach((timer) => clearTimeout(timer))
    fallbackTimersRef.current.clear()

    await api.realtime.disconnect()

    if (currentMeeting) {
      await api.meeting.stop(currentMeeting.id)
    }

    setCurrentMeeting(null)
    setSessionState('disconnected')
  }, [currentMeeting, setCurrentMeeting, setSessionState])

  const pauseMeeting = useCallback(async () => {
    if (currentMeeting) {
      pauseTimeRef.current = Date.now()
      await api.meeting.pause(currentMeeting.id)
      setCurrentMeeting({ ...currentMeeting, status: 'paused' })
    }
  }, [currentMeeting, setCurrentMeeting])

  const resumeMeeting = useCallback(async () => {
    if (currentMeeting) {
      if (pauseTimeRef.current > 0) {
        accumulatedPauseRef.current += Date.now() - pauseTimeRef.current
        pauseTimeRef.current = 0
      }
      await api.meeting.resume(currentMeeting.id)
      setCurrentMeeting({ ...currentMeeting, status: 'recording' })

      // Reconnect WebSocket if it dropped during pause (Realtime API session timeout)
      const state = await api.realtime.getState()
      if (state !== 'connected') {
        console.log('[useMeeting] WebSocket disconnected during pause, reconnecting...')
        await api.realtime.connect({
          sourceLanguage: sourceLangRef.current,
          targetLanguage: targetLangRef.current,
          enableTTS: settings.audio.enableTTS,
          ttsVoice: settings.audio.ttsVoice,
          silenceDurationMs: settings.audio.silenceDurationMs,
          vadThreshold: settings.audio.vadThreshold
        })
      }
    }
  }, [currentMeeting, setCurrentMeeting, settings])

  return {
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
  }
}
