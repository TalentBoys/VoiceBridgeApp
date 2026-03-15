import { ElectronAPI } from '@electron-toolkit/preload'

interface AudioDeviceInfo {
  deviceId: string
  label: string
  kind: 'audioinput' | 'audiooutput'
  isVirtualDevice: boolean
  virtualType: 'blackhole' | 'teams' | 'zoom' | 'loopback' | 'soundflower' | null
}

interface AppSettings {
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

interface MeetingRecord {
  id: string
  title: string
  startTime: string
  endTime: string | null
  status: 'recording' | 'paused' | 'completed'
  sourceLanguage: string
  targetLanguage: string
  audioSource: string
  entries: TranscriptEntry[]
  summary: MeetingSummary | null
  speakerMap?: Record<string, string>
}

interface TranscriptEntry {
  id: string
  timestamp: number
  originalText: string
  translatedText: string
  sourceLanguage: string
  speakerLabel?: string
}

interface MeetingSummary {
  provider: string
  generatedAt: string
  keyPoints: string[]
  actionItems: string[]
  fullSummary: string
  keyPointsZh: string[]
  actionItemsZh: string[]
  fullSummaryZh: string
}

interface VoiceBridgeAPI {
  settings: {
    getAll: () => Promise<AppSettings>
    get: (key: string) => Promise<unknown>
    set: (key: string, value: unknown) => Promise<boolean>
    update: (partial: Record<string, unknown>) => Promise<boolean>
    reset: () => Promise<boolean>
  }
  audio: {
    parseDevices: (
      devices: { deviceId: string; label: string; kind: string }[]
    ) => Promise<AudioDeviceInfo[]>
  }
  realtime: {
    connect: (config: {
      sourceLanguage: string
      targetLanguage: string
      enableTTS: boolean
      ttsVoice: string
    }) => Promise<boolean>
    disconnect: () => Promise<boolean>
    getState: () => Promise<string>
    sendAudioChunk: (base64Audio: string) => void
    translateText: (
      text: string,
      sourceLanguage: string,
      targetLanguage: string
    ) => Promise<string>
    onStateChanged: (callback: (data: { state: string }) => void) => () => void
    onOriginalTranscript: (
      callback: (data: { text: string; itemId: string; speakerLabel?: string }) => void
    ) => () => void
    onTranslationDelta: (
      callback: (data: { text: string; responseId: string }) => void
    ) => () => void
    onTranslationDone: (
      callback: (data: { text: string; responseId: string; speakerLabel?: string }) => void
    ) => () => void
    onAudioDelta: (callback: (data: { audio: string }) => void) => () => void
    onAudioDone: (callback: () => void) => () => void
    onError: (callback: (error: unknown) => void) => () => void
    onResponseDone: (callback: (data: unknown) => void) => () => void
  }
  meeting: {
    create: (options: {
      sourceLanguage: string
      targetLanguage: string
      audioSource: string
    }) => Promise<MeetingRecord>
    stop: (id: string) => Promise<MeetingRecord | null>
    pause: (id: string) => Promise<MeetingRecord | null>
    resume: (id: string) => Promise<MeetingRecord | null>
    list: () => Promise<MeetingRecord[]>
    load: (id: string) => Promise<MeetingRecord | null>
    delete: (id: string) => Promise<boolean>
    rename: (id: string, title: string) => Promise<MeetingRecord | null>
    deleteBatch: (ids: string[]) => Promise<number>
    updateSpeakerMap: (id: string, speakerMap: Record<string, string>) => Promise<void>
    addEntry: (entry: TranscriptEntry) => void
    updateLastEntry: (update: Partial<TranscriptEntry>) => void
  }
  tts: {
    synthesize: (options: {
      text: string
      voice: string
      model: string
      speed?: number
    }) => Promise<string>
  }
  summary: {
    generate: (meetingId: string, model?: string) => Promise<MeetingSummary>
  }
  learning: {
    transcribe: (audioBase64: string, language?: string) => Promise<string>
    translate: (text: string, sourceLanguage: string, targetLanguage: string) => Promise<string>
    historyList: () => Promise<
      {
        id: string
        date: string
        sourceLang: string
        targetLang: string
        originalText: string
        translatedText: string
      }[]
    >
    historyAdd: (entry: {
      sourceLang: string
      targetLang: string
      originalText: string
      translatedText: string
    }) => Promise<{
      id: string
      date: string
      sourceLang: string
      targetLang: string
      originalText: string
      translatedText: string
    }>
    historyDelete: (id: string) => Promise<boolean>
    historyClear: () => Promise<boolean>
  }
}

declare global {
  interface Window {
    electron: ElectronAPI
    api: VoiceBridgeAPI
  }
}
