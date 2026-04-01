// Meeting record stored as JSON file
export interface MeetingRecord {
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
  // Speaker label -> display name mapping (e.g. "S1" -> "John")
  speakerMap?: Record<string, string>
  // Path to recorded WAV audio file
  audioFilePath?: string
}

export interface TranscriptEntry {
  id: string
  timestamp: number
  originalText: string
  translatedText: string
  sourceLanguage: string
  // Speaker label extracted from model output (e.g. "S1", "S2")
  speakerLabel?: string
  // Which session produced this entry
  source?: 'meeting' | 'interpretation'
}

// Session IDs for dual-mode meeting
export type MeetingSessionId = 'meeting' | 'interpretation'

export interface MeetingSummary {
  provider: string
  generatedAt: string
  keyPoints: string[]
  actionItems: string[]
  fullSummary: string
  /** Language code for the translated version (e.g. "zh", "ja", "de") */
  summaryLanguage: string
  translatedKeyPoints: string[]
  translatedActionItems: string[]
  translatedFullSummary: string
  /** @deprecated Legacy Chinese fields for backward compat */
  keyPointsZh?: string[]
  actionItemsZh?: string[]
  fullSummaryZh?: string
}

// Application settings
export interface AppSettings {
  theme: 'light' | 'dark' | 'system'
  language: string
  audio: {
    inputDeviceId: string
    sampleRate: number
    noiseGateThreshold: number
    silenceDurationMs: number
    vadThreshold: number
    ttsVoice: string
    ttsModel: string
    // Local VAD (Silero/MicVAD) parameters — independent from Realtime server VAD
    localVadPositiveThreshold: number
    localVadNegativeThreshold: number
    localVadMinSpeechFrames: number
    localVadPreSpeechPadFrames: number
    localVadRedemptionFrames: number
  }
  translation: {
    sourceLanguage: string
    targetLanguage: string
    translationMethod: 'flash' | 'realtime' | 'localVadGemini' | 'localWhisper'
    realtimePrompt: string
    fallbackPrompt: string
    contextCount: number
  }
  providers: {
    summary: string
    translation: string
  }
  api: {
    realtimeUrl: string
    fallbackUrl: string
    apiKey: string
    fallbackApiKey: string
    ttsUrl: string
    ttsApiKey: string
    summaryUrl: string
    summaryApiKey: string
  }
  meeting: {
    autoSave: boolean
    dataDirectory: string
    recordingDirectory: string
    enableRecording: boolean
    enableSecondaryMic: boolean
    secondaryMicDeviceId: string
  }
  whisper: {
    model: 'tiny' | 'base'
  }
}

// Audio device info
export interface AudioDeviceInfo {
  deviceId: string
  label: string
  kind: 'audioinput' | 'audiooutput'
  isVirtualDevice: boolean
  virtualType: 'blackhole' | 'teams' | 'zoom' | 'loopback' | 'soundflower' | null
}

// Realtime session state
export type RealtimeSessionState =
  | 'disconnected'
  | 'connecting'
  | 'connected'
  | 'error'

// Realtime events from the WebSocket
export interface RealtimeTranscriptEvent {
  type: 'original' | 'translation'
  text: string
  isFinal: boolean
  entryId: string
}

export interface RealtimeAudioEvent {
  type: 'audio_delta'
  audio: string // base64 PCM16
}

// Navigation pages
export type PageId = 'meeting' | 'transcribe' | 'archive' | 'settings' | 'about'

export interface NavItem {
  id: PageId
  label: string
  icon: string
}
