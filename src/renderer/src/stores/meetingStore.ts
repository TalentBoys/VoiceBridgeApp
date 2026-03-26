import { create } from 'zustand'
import type { MeetingRecord, TranscriptEntry, MeetingSessionId } from '../types'

interface SessionState {
  sessionState: 'disconnected' | 'connecting' | 'connected' | 'error'
  entries: TranscriptEntry[]
  currentTranslation: string
  translatingEntryId: string
  audioLevel: number
}

const defaultSessionState = (): SessionState => ({
  sessionState: 'disconnected',
  entries: [],
  currentTranslation: '',
  translatingEntryId: '',
  audioLevel: 0,
})

interface MeetingState {
  // Per-session active meeting records
  currentMeetings: Record<MeetingSessionId, MeetingRecord | null>
  // Convenience: primary meeting reference (meeting session, or interpretation if meeting is null)
  currentMeeting: MeetingRecord | null
  // Per-session state
  sessions: Record<MeetingSessionId, SessionState>
  // Meeting duration in ms
  duration: number
  // Whether the meeting is in the process of ending
  isEnding: boolean

  // Actions
  setCurrentMeeting: (meeting: MeetingRecord | null) => void
  setCurrentMeetingForSession: (sid: MeetingSessionId, meeting: MeetingRecord | null) => void
  setIsEnding: (ending: boolean) => void
  setSessionState: (sid: MeetingSessionId, state: SessionState['sessionState']) => void
  addEntry: (sid: MeetingSessionId, entry: TranscriptEntry) => void
  appendTranslationDelta: (sid: MeetingSessionId, text: string, entryId: string) => void
  finalizeTranslation: (sid: MeetingSessionId, text: string, entryId: string) => void
  setAudioLevel: (sid: MeetingSessionId, level: number) => void
  setDuration: (ms: number) => void
  clearEntries: (sid?: MeetingSessionId) => void

  // Convenience getters
  getAllEntries: () => TranscriptEntry[]
}

export const useMeetingStore = create<MeetingState>((set, get) => ({
  currentMeetings: {
    meeting: null,
    interpretation: null,
  },
  currentMeeting: null,
  sessions: {
    meeting: defaultSessionState(),
    interpretation: defaultSessionState(),
  },
  duration: 0,
  isEnding: false,

  setCurrentMeeting: (meeting) => set({
    currentMeeting: meeting,
    currentMeetings: { meeting: null, interpretation: null },
  }),

  setCurrentMeetingForSession: (sid, meeting) =>
    set((s) => {
      const updated = { ...s.currentMeetings, [sid]: meeting }
      return {
        currentMeetings: updated,
        // Derive currentMeeting: prefer meeting session, fall back to interpretation
        currentMeeting: updated.meeting ?? updated.interpretation,
      }
    }),

  setIsEnding: (ending) => set({ isEnding: ending }),

  setSessionState: (sid, state) =>
    set((s) => ({
      sessions: {
        ...s.sessions,
        [sid]: { ...s.sessions[sid], sessionState: state },
      },
    })),

  addEntry: (sid, entry) =>
    set((s) => {
      const session = s.sessions[sid]
      // Flush any pending streaming translation to the previous entry
      const entries = [...session.entries]
      if (session.currentTranslation && session.translatingEntryId && entries.length > 0) {
        const idx = entries.findIndex((e) => e.id === session.translatingEntryId)
        if (idx !== -1 && !entries[idx].translatedText) {
          entries[idx] = {
            ...entries[idx],
            translatedText: session.currentTranslation,
          }
        }
      }
      return {
        sessions: {
          ...s.sessions,
          [sid]: {
            ...session,
            entries: [...entries, entry],
            currentTranslation: '',
            translatingEntryId: entry.id,
          },
        },
      }
    }),

  appendTranslationDelta: (sid, text, entryId) =>
    set((s) => {
      const session = s.sessions[sid]
      return {
        sessions: {
          ...s.sessions,
          [sid]: {
            ...session,
            currentTranslation: session.currentTranslation + text,
            translatingEntryId: entryId || session.translatingEntryId,
          },
        },
      }
    }),

  finalizeTranslation: (sid, text, entryId) => {
    const s = get()
    const session = s.sessions[sid]
    const entries = [...session.entries]
    // Find the target entry by ID; fall back to the last entry without translation
    let idx = entries.findIndex((e) => e.id === entryId)
    if (idx === -1) {
      idx = entries.findIndex((e) => e.id === session.translatingEntryId)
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
    set({
      sessions: {
        ...s.sessions,
        [sid]: {
          ...session,
          entries,
          currentTranslation: '',
          translatingEntryId: '',
        },
      },
    })
  },

  setAudioLevel: (sid, level) =>
    set((s) => ({
      sessions: {
        ...s.sessions,
        [sid]: { ...s.sessions[sid], audioLevel: level },
      },
    })),

  setDuration: (ms) => set({ duration: ms }),

  clearEntries: (sid) => {
    if (sid) {
      set((s) => ({
        sessions: {
          ...s.sessions,
          [sid]: defaultSessionState(),
        },
      }))
    } else {
      // Clear all sessions and meetings
      set({
        sessions: {
          meeting: defaultSessionState(),
          interpretation: defaultSessionState(),
        },
        currentMeetings: {
          meeting: null,
          interpretation: null,
        },
        currentMeeting: null,
        duration: 0,
      })
    }
  },

  getAllEntries: () => {
    const s = get()
    // Merge entries from both sessions, sorted by timestamp
    const all = [
      ...s.sessions.meeting.entries,
      ...s.sessions.interpretation.entries,
    ]
    return all.sort((a, b) => a.timestamp - b.timestamp)
  },
}))
