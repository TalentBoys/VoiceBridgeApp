import { create } from 'zustand'
import type { MeetingRecord, TranscriptEntry } from '../types'

interface MeetingState {
  // Current active meeting
  currentMeeting: MeetingRecord | null
  // Session state
  sessionState: 'disconnected' | 'connecting' | 'connected' | 'error'
  // Live transcript entries
  entries: TranscriptEntry[]
  // Current streaming translation buffer
  currentTranslation: string
  // ID of the entry currently receiving translation deltas
  translatingEntryId: string
  // Audio level (0-1)
  audioLevel: number
  // Meeting duration in ms
  duration: number

  // Actions
  setCurrentMeeting: (meeting: MeetingRecord | null) => void
  setSessionState: (state: MeetingState['sessionState']) => void
  addEntry: (entry: TranscriptEntry) => void
  appendTranslationDelta: (text: string, entryId: string) => void
  finalizeTranslation: (text: string, entryId: string) => void
  updateEntrySpeakerLabel: (entryId: string, speakerLabel: string) => void
  setAudioLevel: (level: number) => void
  setDuration: (ms: number) => void
  clearEntries: () => void
}

export const useMeetingStore = create<MeetingState>((set, get) => ({
  currentMeeting: null,
  sessionState: 'disconnected',
  entries: [],
  currentTranslation: '',
  translatingEntryId: '',
  audioLevel: 0,
  duration: 0,

  setCurrentMeeting: (meeting) => set({ currentMeeting: meeting }),

  setSessionState: (state) => set({ sessionState: state }),

  addEntry: (entry) =>
    set((state) => {
      // Flush any pending streaming translation to the previous entry
      const entries = [...state.entries]
      if (state.currentTranslation && state.translatingEntryId && entries.length > 0) {
        const idx = entries.findIndex((e) => e.id === state.translatingEntryId)
        if (idx !== -1 && !entries[idx].translatedText) {
          entries[idx] = {
            ...entries[idx],
            translatedText: state.currentTranslation
          }
        }
      }
      return {
        entries: [...entries, entry],
        currentTranslation: '',
        translatingEntryId: entry.id
      }
    }),

  appendTranslationDelta: (text, entryId) =>
    set((state) => ({
      currentTranslation: state.currentTranslation + text,
      translatingEntryId: entryId || state.translatingEntryId
    })),

  finalizeTranslation: (text, entryId) => {
    const state = get()
    const entries = [...state.entries]
    // Find the target entry by ID; fall back to the last entry without translation
    let idx = entries.findIndex((e) => e.id === entryId)
    if (idx === -1) {
      idx = entries.findIndex((e) => e.id === state.translatingEntryId)
    }
    if (idx === -1) {
      // Last resort: set on the last entry that has no translatedText
      for (let i = entries.length - 1; i >= 0; i--) {
        if (!entries[i].translatedText) {
          idx = i
          break
        }
      }
    }
    if (idx !== -1) {
      entries[idx] = { ...entries[idx], translatedText: text }
    }
    set({ entries, currentTranslation: '', translatingEntryId: '' })
  },

  updateEntrySpeakerLabel: (entryId, speakerLabel) =>
    set((state) => {
      const entries = state.entries.map((e) => {
        if (e.id === entryId && !e.speakerLabel) {
          return { ...e, speakerLabel }
        }
        return e
      })
      return { entries }
    }),

  setAudioLevel: (level) => set({ audioLevel: level }),

  setDuration: (ms) => set({ duration: ms }),

  clearEntries: () =>
    set({
      entries: [],
      currentTranslation: '',
      translatingEntryId: '',
      duration: 0
    })
}))
