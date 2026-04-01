export const DEFAULT_SETTINGS = {
  theme: 'system' as const,
  language: '',
  audio: {
    inputDeviceId: '',
    sampleRate: 24000,
    noiseGateThreshold: 0.01,
    silenceDurationMs: 500,
    vadThreshold: 0.5,
    ttsVoice: 'alloy',
    ttsModel: 'tts-1',
    localVadPositiveThreshold: 0.5,
    localVadNegativeThreshold: 0.35,
    localVadMinSpeechFrames: 3,
    localVadPreSpeechPadFrames: 1,
    localVadRedemptionFrames: 8
  },
  translation: {
    sourceLanguage: 'en',
    targetLanguage: 'zh',
    translationMethod: 'flash' as 'flash' | 'realtime' | 'localVadGemini' | 'localWhisper',
    realtimePrompt: '',
    fallbackPrompt: '',
    contextCount: 1
  },
  providers: {
    summary: 'anthropic--claude-4.6-opus',
    translation: 'gemini-2.5-flash-lite'
  },
  api: {
    realtimeUrl: 'ws://localhost:9988/openai/v1/realtime',
    fallbackUrl: 'http://localhost:9988/google/v1beta',
    apiKey: '',
    fallbackApiKey: '',
    ttsUrl: '',
    ttsApiKey: '',
    summaryUrl: 'http://localhost:9988/anthropic/v1',
    summaryApiKey: ''
  },
  meeting: {
    autoSave: true,
    dataDirectory: '',
    recordingDirectory: '',
    enableRecording: true,
    enableSecondaryMic: true,
    secondaryMicDeviceId: ''
  },
  whisper: {
    model: 'base' as 'tiny' | 'base'
  }
}

export const SUPPORTED_LANGUAGES = [
  { code: 'auto', label: 'auto', englishName: 'the spoken language' },
  { code: 'en', label: 'English', englishName: 'English' },
  { code: 'zh', label: '中文', englishName: 'Chinese (Mandarin)' },
  { code: 'ja', label: '日本語', englishName: 'Japanese' },
  { code: 'ko', label: '한국어', englishName: 'Korean' },
  { code: 'de', label: 'Deutsch', englishName: 'German' },
  { code: 'fr', label: 'Français', englishName: 'French' },
  { code: 'es', label: 'Español', englishName: 'Spanish' },
  { code: 'vi', label: 'Tiếng Việt', englishName: 'Vietnamese' },
  { code: 'th', label: 'ไทย', englishName: 'Thai' },
  { code: 'id', label: 'Bahasa Indonesia', englishName: 'Indonesian' },
  { code: 'ms', label: 'Bahasa Melayu', englishName: 'Malay' },
  { code: 'hi', label: 'हिन्दी', englishName: 'Hindi' },
  { code: 'ar', label: 'العربية', englishName: 'Arabic' },
  { code: 'pt', label: 'Português', englishName: 'Portuguese' },
  { code: 'ru', label: 'Русский', englishName: 'Russian' },
  { code: 'it', label: 'Italiano', englishName: 'Italian' },
  { code: 'tr', label: 'Türkçe', englishName: 'Turkish' }
]

export const SUMMARY_MODELS = [
  { id: 'anthropic--claude-4.6-opus', label: 'Claude Opus 4.6' },
  { id: 'anthropic--claude-sonnet-4-6', label: 'Claude Sonnet 4.6' },
  { id: 'gpt-5', label: 'GPT-5' },
  { id: 'gemini-3.1-pro', label: 'Gemini 3.1 Pro' },
  { id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash' }
]

export const TRANSLATION_MODELS = [
  { id: 'gemini-2.5-flash-lite', label: 'Gemini 2.5 Flash Lite', recommended: true },
  { id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash', recommended: false },
  { id: 'gemini-3.1-flash-lite', label: 'Gemini 3.1 Flash Lite', recommended: false },
  { id: 'gpt-5', label: 'GPT-5', recommended: false },
  { id: 'claude-sonnet-4-6', label: 'Claude Sonnet 4.6', recommended: false }
]

export const WHISPER_MODELS = [
  { id: 'tiny' as const, label: 'Tiny (~75MB)', size: 75 },
  { id: 'base' as const, label: 'Base (~142MB)', size: 142 },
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
  chatCompletions: '/chat/completions',
  realtime: '?model=gpt-realtime',
  transcriptions: '/v1/audio/transcriptions',
  speech: '/v1/audio/speech'
}

// Default prompt templates — {source} and {target} are replaced with language names
export const DEFAULT_REALTIME_PROMPT =
  `You are a real-time speech translator.
Your ONLY job is to translate spoken {source} into {target}.
Rules:
- Output ONLY the {target} translation, nothing else.
- Do NOT repeat or echo the original {source} speech.
- Do NOT add explanations, notes, or commentary.
- Do NOT greet, say goodbye, or initiate any conversation.
- You are NOT a chatbot. NEVER answer questions, NEVER introduce yourself, NEVER say who made you.
- Even if the speaker talks to you directly or asks you questions, just translate their words.
- If there is silence or no clear speech, output NOTHING. Never fill silence with words.
- Preserve technical terms, acronyms, product names, and proper nouns in their original English form (e.g. API, SDK, Kubernetes, Sprint, CI/CD, SAP, HANA, Pull Request).
- Be natural, accurate, and concise.`

export const DEFAULT_FALLBACK_PROMPT =
  `You are a professional translator. Translate the following text from {source} to {target}. Output ONLY the translation, nothing else. Preserve technical terms, acronyms, product names, and proper nouns in their original English form (e.g. API, SDK, Kubernetes, Sprint, CI/CD, SAP, HANA, Pull Request). Use prior conversation context to maintain consistency in terminology and style.`

export const DEFAULT_GEMINI_VAD_PROMPT =
  `You are a speech transcription and translation assistant.
Given audio input in {source}, you must:
1. Transcribe the speech accurately in its original language
2. Translate the transcription into {target}

Output format (strict, one pair per detected sentence):
[Original]: <transcribed text>
[Translation]: <translated text>

If multiple sentences are detected, output each pair separately:
[Original]: <sentence 1>
[Translation]: <translation 1>
[Original]: <sentence 2>
[Translation]: <translation 2>

Rules:
- If no clear speech is detected, output exactly: [Empty]
- Preserve technical terms, proper nouns, and acronyms in their original form
- Be natural, accurate, and concise
- Output ONLY the required format, nothing else`
