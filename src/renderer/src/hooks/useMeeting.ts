import { useEffect, useRef, useCallback, useState } from 'react'
import { useMeetingStore } from '../stores/meetingStore'
import { useSettingsStore } from '../stores/settingsStore'
import { v4 as uuidv4 } from 'uuid'
import { api } from '../lib/tauri-bridge'
import type { MeetingSessionId, MeetingRecord } from '../types'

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

// Hook to manage a single realtime session (meeting or interpretation)
export function useMeeting(sessionId: MeetingSessionId) {
  const {
    currentMeeting,
    currentMeetings,
    sessions,
    duration,
    setCurrentMeetingForSession,
    setSessionState,
    addEntry,
    appendTranslationDelta,
    finalizeTranslation,
    setAudioLevel,
    clearEntries
  } = useMeetingStore()

  const session = sessions[sessionId]

  const { settings } = useSettingsStore()
  const startTimeRef = useRef<number>(0)
  const pauseTimeRef = useRef<number>(0)
  const accumulatedPauseRef = useRef<number>(0)
  const lastEntryIdRef = useRef<string>('')
  // Track fallback timers so they can be cancelled when Realtime translation arrives
  const fallbackTimersRef = useRef<Map<string, NodeJS.Timeout>>(new Map())
  // Prevent reconnect when user intentionally stops
  const intentionalDisconnectRef = useRef(false)
  // Prevent concurrent reconnect attempts
  const reconnectingRef = useRef(false)
  // Track recent transcripts for deduplication
  const recentTranscriptsRef = useRef<{ text: string; time: number }[]>([])
  // Force all translations through Chat API fallback (skip Realtime translation)
  const forceFallbackRef = useRef(settings.translation.translationMethod === 'flash')
  const [forceFallback, _setForceFallback] = useState(settings.translation.translationMethod === 'flash')
  const setForceFallback = useCallback((val: boolean) => {
    forceFallbackRef.current = val
    _setForceFallback(val)
  }, [])

  // Cancel a pending fallback timer for a given entry
  const cancelFallbackTimer = useCallback((entryId: string) => {
    const timer = fallbackTimersRef.current.get(entryId)
    if (timer) {
      clearTimeout(timer)
      fallbackTimersRef.current.delete(entryId)
    }
  }, [])

  // Refs for reading latest language values inside stable callbacks
  // Only sync from global settings when no session is active;
  // once connectSession is called, these refs hold the per-session languages.
  const sourceLangRef = useRef(settings.translation.sourceLanguage)
  const targetLangRef = useRef(settings.translation.targetLanguage)
  const sessionLangsOverriddenRef = useRef(false)
  if (!sessionLangsOverriddenRef.current) {
    sourceLangRef.current = settings.translation.sourceLanguage
    targetLangRef.current = settings.translation.targetLanguage
  }

  // Schedule a Chat API fallback translation for an entry
  const scheduleFallback = useCallback(
    (entryId: string, originalText: string) => {
      const delay = forceFallbackRef.current ? 0 : TRANSLATION_FALLBACK_DELAY_MS
      const timer = setTimeout(async () => {
        fallbackTimersRef.current.delete(entryId)

        // Check if this entry already got a Realtime translation
        const state = useMeetingStore.getState()
        const entry = state.sessions[sessionId].entries.find((e) => e.id === entryId)
        if (entry && entry.translatedText) return

        // Collect recent translated entries as context (up to contextCount)
        const ctxCount = settings.translation.contextCount ?? 1
        const context: [string, string][] = ctxCount > 0
          ? state.sessions[sessionId].entries
              .filter((e) => e.id !== entryId && e.originalText && e.translatedText)
              .slice(-ctxCount)
              .map((e) => [e.originalText, e.translatedText])
          : []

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
            const current = latest.sessions[sessionId].entries.find((e) => e.id === entryId)
            if (current && !current.translatedText) {
              finalizeTranslation(sessionId, translatedText, entryId)
              api.meeting.updateLastEntry({ translatedText, entryId, sessionId })
            }
          }
        } catch (err) {
          console.error(`[useMeeting:${sessionId}] Fallback translation failed:`, err)
        }
      }, delay)

      fallbackTimersRef.current.set(entryId, timer)
    },
    [sessionId, finalizeTranslation]
  )

  // Register realtime event listeners for this session
  useEffect(() => {
    const unsubs: (() => void)[] = []

    unsubs.push(
      api.realtime.onStateChanged(sessionId, ({ state }) => {
        setSessionState(sessionId, state as typeof session.sessionState)

        // Auto-reconnect when connection drops during active recording
        if (state === 'disconnected' && !intentionalDisconnectRef.current && !reconnectingRef.current) {
          const meeting = useMeetingStore.getState().currentMeetings[sessionId]
          if (meeting && meeting.status === 'recording') {
            reconnectingRef.current = true
            console.log(`[useMeeting:${sessionId}] Connection dropped during recording, auto-reconnecting...`)
            api.realtime.connect({
              sessionId,
              sourceLanguage: sourceLangRef.current,
              targetLanguage: targetLangRef.current,
              enableTTS: false,
              ttsVoice: settings.audio.ttsVoice,
              silenceDurationMs: settings.audio.silenceDurationMs,
              vadThreshold: settings.audio.vadThreshold
            }).then(() => {
              console.log(`[useMeeting:${sessionId}] Auto-reconnect succeeded`)
            }).catch((err) => {
              console.error(`[useMeeting:${sessionId}] Auto-reconnect failed:`, err)
            }).finally(() => {
              reconnectingRef.current = false
            })
          }
        }
      })
    )

    unsubs.push(
      api.realtime.onOriginalTranscript(sessionId, ({ text }) => {
        const trimmed = text.trim()
        if (!trimmed) return

        // Filter out known Whisper hallucinations (keyboard clicks, noise)
        if (HALLUCINATION_PATTERNS.some((p) => p.test(trimmed))) {
          console.log(`[useMeeting:${sessionId}] Filtered hallucination:`, trimmed)
          return
        }

        // Deduplicate: skip if same text appeared recently
        const now = Date.now()
        const recent = recentTranscriptsRef.current.filter((r) => now - r.time < DEDUP_WINDOW_MS)
        const dupeCount = recent.filter((r) => r.text === trimmed).length
        recentTranscriptsRef.current = [...recent, { text: trimmed, time: now }]
        if (dupeCount >= MAX_CONSECUTIVE_DUPES) {
          console.log(`[useMeeting:${sessionId}] Filtered duplicate:`, trimmed)
          return
        }

        const entryId = uuidv4()
        lastEntryIdRef.current = entryId
        const entry = {
          id: entryId,
          timestamp: Date.now() - startTimeRef.current - accumulatedPauseRef.current,
          originalText: trimmed,
          translatedText: '',
          sourceLanguage: sourceLangRef.current,
          source: sessionId as 'meeting' | 'interpretation',
        }
        addEntry(sessionId, entry)
        api.meeting.addEntry(entry, sessionId)

        // Schedule Chat API fallback in case Realtime doesn't translate this entry
        scheduleFallback(entryId, trimmed)
      })
    )

    unsubs.push(
      api.realtime.onTranslationDelta(sessionId, ({ text }) => {
        if (forceFallbackRef.current) return
        appendTranslationDelta(sessionId, text, lastEntryIdRef.current)
      })
    )

    unsubs.push(
      api.realtime.onTranslationDone(sessionId, ({ text }) => {
        if (forceFallbackRef.current) return
        const entryId = lastEntryIdRef.current
        // Realtime translation arrived — cancel the fallback timer
        cancelFallbackTimer(entryId)

        finalizeTranslation(sessionId, text, entryId)
        api.meeting.updateLastEntry({ translatedText: text, entryId, sessionId })
      })
    )

    unsubs.push(
      api.realtime.onError(sessionId, (error) => {
        console.error(`[useMeeting:${sessionId}] Realtime error:`, error)
      })
    )

    return () => {
      unsubs.forEach((fn) => fn())
      // Clear all pending fallback timers on cleanup
      fallbackTimersRef.current.forEach((timer) => clearTimeout(timer))
      fallbackTimersRef.current.clear()
    }
  }, [
    sessionId,
    scheduleFallback,
    cancelFallbackTimer
  ])

  const connectSession = useCallback(async (options: {
    sourceLanguage: string
    targetLanguage: string
    enableTTS: boolean
    ttsVoice?: string
  }) => {
    // Update refs so fallback callbacks use the correct languages
    sourceLangRef.current = options.sourceLanguage
    targetLangRef.current = options.targetLanguage
    sessionLangsOverriddenRef.current = true

    clearEntries(sessionId)
    intentionalDisconnectRef.current = false

    await api.realtime.connect({
      sessionId,
      sourceLanguage: options.sourceLanguage,
      targetLanguage: options.targetLanguage,
      enableTTS: options.enableTTS,
      ttsVoice: options.ttsVoice || settings.audio.ttsVoice,
      silenceDurationMs: settings.audio.silenceDurationMs,
      vadThreshold: settings.audio.vadThreshold,
      realtimePrompt: settings.translation.realtimePrompt
    })
  }, [sessionId, settings, clearEntries])

  const disconnectSession = useCallback(async () => {
    // Mark as intentional so auto-reconnect doesn't fire
    intentionalDisconnectRef.current = true

    // Clear all pending fallback timers
    fallbackTimersRef.current.forEach((timer) => clearTimeout(timer))
    fallbackTimersRef.current.clear()

    try {
      await api.realtime.disconnect(sessionId)
    } catch (e) {
      console.warn(`[${sessionId}] disconnect error (ignored):`, e)
    }
    setSessionState(sessionId, 'disconnected')
    sessionLangsOverriddenRef.current = false
  }, [sessionId, setSessionState])

  // Per-session meeting lifecycle
  const startMeeting = useCallback(async (options?: {
    sourceLanguage?: string
    targetLanguage?: string
  }) => {
    const srcLang = options?.sourceLanguage || settings.translation.sourceLanguage
    const tgtLang = options?.targetLanguage || settings.translation.targetLanguage

    accumulatedPauseRef.current = 0

    const meeting = await api.meeting.create({
      sourceLanguage: srcLang,
      targetLanguage: tgtLang,
      audioSource: settings.audio.inputDeviceId,
      sessionId,
    }) as MeetingRecord

    startTimeRef.current = Date.now()
    setCurrentMeetingForSession(sessionId, meeting)
  }, [settings, sessionId, setCurrentMeetingForSession])

  const stopMeeting = useCallback(async () => {
    const meeting = useMeetingStore.getState().currentMeetings[sessionId]
    if (meeting) {
      try {
        await api.meeting.stop(meeting.id, sessionId)
      } catch (e) {
        console.error(`Failed to stop meeting (${sessionId}):`, e)
      }
    }
    setCurrentMeetingForSession(sessionId, null)
  }, [sessionId, setCurrentMeetingForSession])

  const pauseMeeting = useCallback(async () => {
    const meeting = useMeetingStore.getState().currentMeetings[sessionId]
    if (meeting) {
      pauseTimeRef.current = Date.now()
      await api.meeting.pause(meeting.id, sessionId)
      setCurrentMeetingForSession(sessionId, { ...meeting, status: 'paused' })
    }
  }, [sessionId, setCurrentMeetingForSession])

  const resumeMeeting = useCallback(async () => {
    const meeting = useMeetingStore.getState().currentMeetings[sessionId]
    if (meeting) {
      if (pauseTimeRef.current > 0) {
        accumulatedPauseRef.current += Date.now() - pauseTimeRef.current
        pauseTimeRef.current = 0
      }
      await api.meeting.resume(meeting.id, sessionId)
      setCurrentMeetingForSession(sessionId, { ...meeting, status: 'recording' })
    }
  }, [sessionId, setCurrentMeetingForSession])

  return {
    // Shared meeting state
    currentMeeting,
    duration,
    isRecording: !!currentMeetings.meeting || !!currentMeetings.interpretation,
    isPaused: currentMeeting?.status === 'paused',
    // Per-session state
    sessionState: session.sessionState,
    entries: session.entries,
    currentTranslation: session.currentTranslation,
    translatingEntryId: session.translatingEntryId,
    audioLevel: session.audioLevel,
    forceFallback,
    // Per-session actions
    setAudioLevel: useCallback((level: number) => setAudioLevel(sessionId, level), [sessionId, setAudioLevel]),
    setForceFallback,
    connectSession,
    disconnectSession,
    // Shared meeting actions
    startMeeting,
    stopMeeting,
    pauseMeeting,
    resumeMeeting,
    // Timer
    startTimeRef,
    accumulatedPauseRef,
  }
}
