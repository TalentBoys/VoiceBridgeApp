import Store from 'electron-store'
import { app } from 'electron'
import { join } from 'path'
import { createLogger } from '../utils/logger'

const log = createLogger('SettingsStore')

export interface AppSettings {
  theme: 'light' | 'dark' | 'system'
  audio: {
    inputDeviceId: string
    sampleRate: number
    enableTTS: boolean
    ttsVoice: string
    ttsModel: 'tts-1' | 'tts-1-hd'
  }
  translation: {
    sourceLanguage: string
    targetLanguage: string
  }
  providers: {
    summary: string
  }
  api: {
    baseUrl: string
  }
  meeting: {
    autoSave: boolean
    dataDirectory: string
  }
}

const DEFAULT_SETTINGS: AppSettings = {
  theme: 'system',
  audio: {
    inputDeviceId: '',
    sampleRate: 24000,
    enableTTS: false,
    ttsVoice: 'alloy',
    ttsModel: 'tts-1'
  },
  translation: {
    sourceLanguage: 'en',
    targetLanguage: 'zh'
  },
  providers: {
    summary: 'claude-opus-4-6'
  },
  api: {
    baseUrl: 'http://localhost:3000'
  },
  meeting: {
    autoSave: true,
    dataDirectory: ''
  }
}

class SettingsStoreClass {
  private store: Store<AppSettings>

  constructor() {
    this.store = new Store<AppSettings>({
      name: 'settings',
      defaults: DEFAULT_SETTINGS
    })

    // Set default data directory if empty
    if (!this.store.get('meeting.dataDirectory')) {
      const defaultDataDir = join(app.getPath('userData'), 'meetings')
      this.store.set('meeting.dataDirectory', defaultDataDir)
    }

    log.info('Settings store initialized')
  }

  getAll(): AppSettings {
    return this.store.store
  }

  get<K extends keyof AppSettings>(key: K): AppSettings[K] {
    return this.store.get(key)
  }

  set<K extends keyof AppSettings>(key: K, value: AppSettings[K]): void {
    this.store.set(key, value)
    log.info(`Setting updated: ${key}`)
  }

  update(partial: Partial<AppSettings>): void {
    for (const [key, value] of Object.entries(partial)) {
      this.store.set(key as keyof AppSettings, value)
    }
    log.info('Settings bulk updated')
  }

  reset(): void {
    this.store.clear()
    log.info('Settings reset to defaults')
  }
}

export const settingsStore = new SettingsStoreClass()
