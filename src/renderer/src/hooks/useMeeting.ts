import { useEffect, useRef, useCallback } from 'react'
import { useMeetingStore } from '../stores/meetingStore'
import { useSettingsStore } from '../stores/settingsStore'
import { v4 as uuidv4 } from 'uuid'
import { api } from '../lib/tauri-bridge'

// Time to wait for Realtime translation before falling back to Chat API
const TRANSLATION_FALLBACK_DELAY_MS = 3000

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
    updateEntrySpeakerLabel,
    setAudioLevel,
    setDuration,
    clearEntries
  } = useMeetingStore()

  const { settings } = useSettingsStore()
  const startTimeRef = useRef<number>(0)
  const pauseTimeRef = useRef<number>(0)
  const accumulatedPauseRef = useRef<number>(0)
  const lastEntryIdRef = useRef<string>('')
  // Track the most recent speaker label for backfilling
  const lastSpeakerLabelRef = useRef<string>('')
  // Track fallback timers so they can be cancelled when Realtime translation arrives
  const fallbackTimersRef = useRef<Map<string, NodeJS.Timeout>>(new Map())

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
      }, TRANSLATION_FALLBACK_DELAY_MS)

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
      })
    )

    unsubs.push(
      api.realtime.onOriginalTranscript(({ text, speakerLabel }) => {
        if (!text.trim()) return
        const entryId = uuidv4()
        lastEntryIdRef.current = entryId
        if (speakerLabel) {
          lastSpeakerLabelRef.current = speakerLabel
        }
        const entry = {
          id: entryId,
          timestamp: Date.now() - startTimeRef.current - accumulatedPauseRef.current,
          originalText: text.trim(),
          translatedText: '',
          sourceLanguage: sourceLangRef.current,
          speakerLabel: speakerLabel || lastSpeakerLabelRef.current || undefined
        }
        addEntry(entry)
        api.meeting.addEntry(entry)

        // Schedule Chat API fallback in case Realtime doesn't translate this entry
        scheduleFallback(entryId, text.trim())
      })
    )

    unsubs.push(
      api.realtime.onTranslationDelta(({ text }) => {
        appendTranslationDelta(text, lastEntryIdRef.current)
      })
    )

    unsubs.push(
      api.realtime.onTranslationDone(({ text, speakerLabel }) => {
        const entryId = lastEntryIdRef.current
        // Realtime translation arrived — cancel the fallback timer
        cancelFallbackTimer(entryId)

        // If translation has a speaker label, backfill the entry if it was missing
        if (speakerLabel) {
          lastSpeakerLabelRef.current = speakerLabel
          updateEntrySpeakerLabel(entryId, speakerLabel)
        }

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
      ttsVoice: settings.audio.ttsVoice
    })
  }, [settings, clearEntries, setCurrentMeeting])

  const stopMeeting = useCallback(async () => {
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
          ttsVoice: settings.audio.ttsVoice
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
    setAudioLevel,
    startMeeting,
    stopMeeting,
    pauseMeeting,
    resumeMeeting
  }
}
