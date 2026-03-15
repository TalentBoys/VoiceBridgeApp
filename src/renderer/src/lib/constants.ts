export const DEFAULT_SETTINGS = {
  theme: 'system' as const,
  audio: {
    inputDeviceId: '',
    sampleRate: 24000,
    enableTTS: false,
    ttsVoice: 'alloy',
    ttsModel: 'tts-1' as const
  },
  translation: {
    sourceLanguage: 'en',
    targetLanguage: 'zh'
  },
  providers: {
    summary: 'claude-sonnet-4-6',
    translation: 'gemini-3.1-flash-lite'
  },
  api: {
    baseUrl: 'http://localhost:3000'
  },
  meeting: {
    autoSave: true,
    dataDirectory: ''
  }
}

export const SUPPORTED_LANGUAGES = [
  { code: 'auto', label: '自动检测', englishName: 'the spoken language' },
  { code: 'en', label: 'English', englishName: 'English' },
  { code: 'zh', label: '中文', englishName: 'Chinese (Mandarin)' },
  { code: 'ja', label: '日本語', englishName: 'Japanese' },
  { code: 'ko', label: '한국어', englishName: 'Korean' },
  { code: 'de', label: 'Deutsch', englishName: 'German' },
  { code: 'fr', label: 'Français', englishName: 'French' },
  { code: 'es', label: 'Español', englishName: 'Spanish' }
]

export const SUMMARY_MODELS = [
  { id: 'claude-sonnet-4-6', label: 'Claude Sonnet 4.6' },
  { id: 'claude-opus-4-6', label: 'Claude Opus 4.6' },
  { id: 'gpt-5', label: 'GPT-5' },
  { id: 'gemini-3.1-flash-lite', label: 'Gemini 3.1 Flash Lite' }
]

export const TRANSLATION_MODELS = [
  { id: 'gemini-3.1-flash-lite', label: 'Gemini 3.1 Flash Lite (快速)' },
  { id: 'gpt-4o-mini', label: 'GPT-4o Mini' },
  { id: 'gpt-5', label: 'GPT-5' },
  { id: 'claude-sonnet-4-6', label: 'Claude Sonnet 4.6' },
  { id: 'claude-haiku-4-5-20251001', label: 'Claude Haiku 4.5 (快速)' }
]

export const TTS_VOICES = [
  { id: 'alloy', label: 'Alloy' },
  { id: 'echo', label: 'Echo' },
  { id: 'fable', label: 'Fable' },
  { id: 'nova', label: 'Nova' },
  { id: 'onyx', label: 'Onyx' },
  { id: 'shimmer', label: 'Shimmer' }
]

export const API_ENDPOINTS = {
  models: '/v1/models',
  chatCompletions: '/v1/chat/completions',
  realtime: '/v1/realtime?model=gpt-realtime',
  transcriptions: '/v1/audio/transcriptions',
  speech: '/v1/audio/speech'
}
