import { create } from 'zustand'
import type { MeetingRecord } from '../types'
import { api } from '../lib/tauri-bridge'

interface ArchiveState {
  meetings: MeetingRecord[]
  selectedMeeting: MeetingRecord | null
  loading: boolean
  searchQuery: string

  loadMeetings: () => Promise<void>
  selectMeeting: (id: string) => Promise<void>
  deleteMeeting: (id: string) => Promise<void>
  deleteBatch: (ids: string[]) => Promise<void>
  renameMeeting: (id: string, title: string) => Promise<void>
  setSearchQuery: (query: string) => void
}

export const useArchiveStore = create<ArchiveState>((set, get) => ({
  meetings: [],
  selectedMeeting: null,
  loading: false,
  searchQuery: '',

  loadMeetings: async () => {
    set({ loading: true })
    const meetings = await api.meeting.list()
    set({ meetings, loading: false })
  },

  selectMeeting: async (id) => {
    const meeting = await api.meeting.load(id)
    set({ selectedMeeting: meeting })
  },

  deleteMeeting: async (id) => {
    await api.meeting.delete(id)
    set((state) => ({
      meetings: state.meetings.filter((m) => m.id !== id),
      selectedMeeting: state.selectedMeeting?.id === id ? null : state.selectedMeeting
    }))
  },

  deleteBatch: async (ids) => {
    await api.meeting.deleteBatch(ids)
    set((state) => {
      const idSet = new Set(ids)
      return {
        meetings: state.meetings.filter((m) => !idSet.has(m.id)),
        selectedMeeting: state.selectedMeeting && idSet.has(state.selectedMeeting.id)
          ? null
          : state.selectedMeeting
      }
    })
  },

  renameMeeting: async (id, title) => {
    const updated = await api.meeting.rename(id, title)
    if (!updated) return
    set((state) => ({
      meetings: state.meetings.map((m) => (m.id === id ? { ...m, title } : m)),
      selectedMeeting: state.selectedMeeting?.id === id
        ? { ...state.selectedMeeting, title }
        : state.selectedMeeting
    }))
  },

  setSearchQuery: (query) => set({ searchQuery: query })
}))
