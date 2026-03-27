import { create } from 'zustand'
import type { AppSettings } from '../types'
import { DEFAULT_SETTINGS } from '../lib/constants'
import { api } from '../lib/tauri-bridge'

interface SettingsState {
  settings: AppSettings
  loaded: boolean
  loadSettings: () => Promise<void>
  updateSettings: (partial: Partial<AppSettings>) => Promise<void>
  setSetting: <K extends keyof AppSettings>(key: K, value: AppSettings[K]) => Promise<void>
}

export const useSettingsStore = create<SettingsState>((set, get) => ({
  settings: DEFAULT_SETTINGS as AppSettings,
  loaded: false,

  loadSettings: async () => {
    const settings = await api.settings.getAll()
    set({ settings, loaded: true })
  },

  updateSettings: async (partial) => {
    // Optimistically merge into local state first to avoid cursor-jump in controlled inputs
    const prev = get().settings
    const optimistic = { ...prev }
    for (const key of Object.keys(partial) as (keyof AppSettings)[]) {
      if (partial[key] && typeof partial[key] === 'object' && !Array.isArray(partial[key])) {
        (optimistic as Record<string, unknown>)[key] = { ...(prev[key] as Record<string, unknown>), ...(partial[key] as Record<string, unknown>) }
      } else {
        (optimistic as Record<string, unknown>)[key] = partial[key]
      }
    }
    set({ settings: optimistic })
    // Persist to backend (no re-fetch to avoid overwriting optimistic state)
    await api.settings.update(partial as Record<string, unknown>)
  },

  setSetting: async (key, value) => {
    await api.settings.set(key, value)
    const current = get().settings
    set({ settings: { ...current, [key]: value } })
  }
}))
