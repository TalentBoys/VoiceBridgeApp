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
    await api.settings.update(partial as Record<string, unknown>)
    const settings = await api.settings.getAll()
    set({ settings })
  },

  setSetting: async (key, value) => {
    await api.settings.set(key, value)
    const current = get().settings
    set({ settings: { ...current, [key]: value } })
  }
}))
