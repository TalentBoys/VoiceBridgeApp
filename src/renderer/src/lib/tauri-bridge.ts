/**
 * Tauri Bridge — provides a typed API surface using Tauri's invoke() and listen().
 */

// Tauri v2 APIs — dynamically imported only when running in Tauri
let tauriInvoke: ((cmd: string, args?: Record<string, unknown>) => Promise<unknown>) | null = null
let tauriListen: ((event: string, handler: (event: { payload: unknown }) => void) => Promise<() => void>) | null = null

// Detect Tauri environment
export const isTauri = (): boolean => {
  return !!(window as unknown as Record<string, unknown>).__TAURI_INTERNALS__
}

// Initialize Tauri APIs lazily
async function ensureTauriAPIs(): Promise<void> {
  if (tauriInvoke) return
  if (!isTauri()) return

  const core = await import('@tauri-apps/api/core')
  const event = await import('@tauri-apps/api/event')
  tauriInvoke = core.invoke as unknown as typeof tauriInvoke
  tauriListen = event.listen as typeof tauriListen
}

async function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  await ensureTauriAPIs()
  if (!tauriInvoke) throw new Error('Tauri API not available')
  return tauriInvoke(cmd, args) as Promise<T>
}

async function listen(event: string, handler: (payload: unknown) => void): Promise<() => void> {
  await ensureTauriAPIs()
  if (!tauriListen) throw new Error('Tauri event API not available')
  return tauriListen(event, (e) => handler(e.payload))
}

/**
 * Safe event listener registration that handles React StrictMode correctly.
 * When cleanup is called before the async listen() resolves, it marks the
 * listener as cancelled so callbacks are skipped, then unsubscribes once
 * the promise resolves. Errors from Tauri's internal unlisten are caught
 * to prevent unhandled rejections.
 */
function safeListener<T>(event: string, callback: (payload: T) => void): () => void {
  let unsub: (() => void) | null = null
  let cancelled = false
  listen(event, (payload) => {
    if (!cancelled) callback(payload as T)
  }).then((fn) => {
    if (cancelled) {
      try { fn() } catch { /* Tauri listener already cleaned up */ }
    } else {
      unsub = fn
    }
  }).catch(() => { /* listen registration failed */ })
  return () => {
    cancelled = true
    if (unsub) {
      try { unsub() } catch { /* Tauri listener already cleaned up */ }
      unsub = null
    }
  }
}

// ===== Tauri API =====

export const api = {
  settings: {
    getAll: () => invoke('settings_get_all'),
    get: (key: string) => invoke('settings_get', { key }),
    set: (key: string, value: unknown) => invoke('settings_set', { key, value }),
    update: (partial: Record<string, unknown>) => invoke('settings_update', { partial }),
    reset: () => invoke('settings_reset'),
  },

  audio: {
    parseDevices: (devices: { deviceId: string; label: string; kind: string }[]) =>
      invoke('audio_parse_devices', { devices }),
    listInputDevices: () => invoke('audio_list_input_devices'),
    listOutputDevices: () => invoke('audio_list_output_devices'),

    // Native cpal audio output — precise device routing
    outputSetPrimary: (deviceName?: string) =>
      invoke<boolean>('audio_output_set_primary', { deviceName: deviceName ?? null }),
    outputSetMirror: (deviceName?: string) =>
      invoke<boolean>('audio_output_set_mirror', { deviceName: deviceName ?? null }),
    outputStop: () => invoke<boolean>('audio_output_stop'),
    playPcm: (base64Audio: string) =>
      invoke<void>('audio_play_pcm', { base64Audio }),
  },

  realtime: {
    connect: (config: {
      sessionId: string
      sourceLanguage: string
      targetLanguage: string
      enableTTS: boolean
      ttsVoice: string
      silenceDurationMs: number
      vadThreshold: number
      realtimePrompt?: string
    }) => invoke('realtime_connect', { config }),

    disconnect: (sessionId: string) => invoke('realtime_disconnect', { sessionId }),

    getState: (sessionId: string) => invoke('realtime_get_state', { sessionId }),

    sendAudioChunk: (sessionId: string, base64Audio: string) => {
      // Fire-and-forget — no await needed
      invoke('realtime_send_audio_chunk', { sessionId, base64Audio }).catch((e: unknown) =>
        console.error(`[bridge:${sessionId}] sendAudioChunk error:`, e)
      )
    },

    // Native audio capture via cpal (for virtual devices WKWebView cannot access)
    startNativeCapture: (sessionId: string, deviceName: string) =>
      invoke<boolean>('realtime_start_native_capture', { sessionId, deviceName }),

    stopNativeCapture: (sessionId: string) =>
      invoke<boolean>('realtime_stop_native_capture', { sessionId }),

    setNativeCaptureMuted: (sessionId: string, muted: boolean) =>
      invoke<boolean>('realtime_set_native_capture_muted', { sessionId, muted }),

    isNativeCaptureActive: (sessionId: string) =>
      invoke<boolean>('realtime_native_capture_active', { sessionId }),

    // Secondary mic capture for mixing into meeting audio
    startSecondaryMic: (sessionId: string, deviceName: string) =>
      invoke<boolean>('start_secondary_mic', { sessionId, deviceName }),

    stopSecondaryMic: (sessionId: string) =>
      invoke<boolean>('stop_secondary_mic', { sessionId }),

    setSecondaryMicMuted: (sessionId: string, muted: boolean) =>
      invoke<boolean>('set_secondary_mic_muted', { sessionId, muted }),

    onNativeAudioLevel: (sessionId: string, callback: (data: { level: number }) => void) => {
      return safeListener(`native-capture:${sessionId}:audio-level`, callback)
    },

    translateText: (text: string, sourceLanguage: string, targetLanguage: string, context?: [string, string][]) =>
      invoke<string>('learning_translate', { text, sourceLanguage, targetLanguage, context: context ?? null }),

    // Event listeners — return unsubscribe functions (safe for React StrictMode)
    // All listeners are namespaced by sessionId (e.g. "meeting" or "interpretation")
    onStateChanged: (sessionId: string, callback: (data: { state: string }) => void) => {
      return safeListener(`realtime:${sessionId}:state-changed`, callback)
    },

    onOriginalTranscript: (sessionId: string, callback: (data: { text: string; itemId: string }) => void) => {
      return safeListener(`realtime:${sessionId}:original-transcript`, callback)
    },

    onTranslationDelta: (sessionId: string, callback: (data: { text: string; responseId: string }) => void) => {
      return safeListener(`realtime:${sessionId}:translation-delta`, callback)
    },

    onTranslationDone: (sessionId: string, callback: (data: { text: string; responseId: string }) => void) => {
      return safeListener(`realtime:${sessionId}:translation-done`, callback)
    },

    onAudioDelta: (sessionId: string, callback: (data: { audio: string }) => void) => {
      return safeListener(`realtime:${sessionId}:audio-delta`, callback)
    },

    onAudioDone: (sessionId: string, callback: () => void) => {
      return safeListener<unknown>(`realtime:${sessionId}:audio-done`, () => callback())
    },

    onError: (sessionId: string, callback: (error: unknown) => void) => {
      return safeListener<unknown>(`realtime:${sessionId}:error`, callback)
    },

    onResponseDone: (sessionId: string, callback: (data: unknown) => void) => {
      return safeListener<unknown>(`realtime:${sessionId}:response-done`, callback)
    },

    onDebugLog: (callback: (data: { msg: string }) => void) => {
      return safeListener<{ msg: string }>('debug-log', callback)
    },
  },

  meeting: {
    create: (options: {
      sourceLanguage: string
      targetLanguage: string
      audioSource: string
      sessionId?: string
    }) => invoke('meeting_create', { options }),

    stop: (id: string, sessionId?: string) => invoke('meeting_stop', { id, sessionId }),
    pause: (id: string, sessionId?: string) => invoke('meeting_pause', { id, sessionId }),
    resume: (id: string, sessionId?: string) => invoke('meeting_resume', { id, sessionId }),
    list: () => invoke('meeting_list'),
    load: (id: string) => invoke('meeting_load', { id }),
    delete: (id: string) => invoke('meeting_delete', { id }),
    rename: (id: string, title: string) => invoke('meeting_rename', { id, title }),
    deleteBatch: (ids: string[]) => invoke('meeting_delete_batch', { ids }),

    updateSpeakerMap: (id: string, speakerMap: Record<string, string>) =>
      invoke('meeting_update_speaker_map', { id, speakerMap }),

    addEntry: (entry: unknown, sessionId?: string) => {
      invoke('meeting_add_entry', { entry, sessionId }).catch((e: unknown) =>
        console.error('[bridge] addEntry error:', e)
      )
    },
    updateLastEntry: (update: unknown) => {
      invoke('meeting_update_last_entry', { update }).catch((e: unknown) =>
        console.error('[bridge] updateLastEntry error:', e)
      )
    },

    copyAudio: (source: string, destination: string) =>
      invoke<void>('meeting_copy_audio', { source, destination }),

    writeRecorderChunk: (sessionId: string, base64Audio: string) =>
      invoke<void>('recorder_write_chunk', { sessionId, base64Audio }),
  },

  tts: {
    synthesize: (options: {
      text: string
      voice: string
      model: string
      speed?: number
      language?: string
    }) => invoke<string>('tts_synthesize', { options }),

    listSpeakers: () => invoke<{
      builtin: string[]
      cached: string[]
    }>('tts_list_speakers'),

    registerSpeaker: (name: string, refAudioBase64: string, refText: string) =>
      invoke<unknown>('tts_register_speaker', { name, refAudioBase64, refText }),
  },

  summary: {
    generate: (meetingId: string, model?: string) =>
      invoke('summary_generate', { meetingId, model }),
    translate: (meetingId: string, targetLanguage: string, model?: string) =>
      invoke('summary_translate', { meetingId, targetLanguage, model }),
  },

  apiTest: {
    realtime: () => invoke<string>('api_test_realtime'),
    fastTranslation: () => invoke<string>('api_test_fast_translation'),
    summary: () => invoke<string>('api_test_summary'),
    listModels: (url: string, apiKey: string) =>
      invoke<string[]>('api_list_models', { url, apiKey }),
  },

  geminiVad: {
    start: (sessionId: string) =>
      invoke<boolean>('gemini_vad_start', { sessionId }),

    stop: (sessionId: string) =>
      invoke<boolean>('gemini_vad_stop', { sessionId }),

    streamTranscribe: (sessionId: string, audioBase64Wav: string, sourceLanguage?: string, targetLanguage?: string) =>
      invoke<void>('gemini_vad_stream_transcribe', { sessionId, audioBase64Wav, sourceLanguage, targetLanguage }),

    startNativeStream: (sessionId: string, deviceName: string) =>
      invoke<boolean>('vad_start_native_stream', { sessionId, deviceName }),

    stopNativeStream: (sessionId: string) =>
      invoke<boolean>('vad_stop_native_stream', { sessionId }),

    onDelta: (sessionId: string, callback: (data: { text: string }) => void) =>
      safeListener(`gemini-vad:${sessionId}:delta`, callback),

    onDone: (sessionId: string, callback: (data: { text: string; original: string; translation: string }) => void) =>
      safeListener(`gemini-vad:${sessionId}:done`, callback),

    onError: (sessionId: string, callback: (data: { error: string }) => void) =>
      safeListener(`gemini-vad:${sessionId}:error`, callback),

    onNativeAudioChunk: (sessionId: string, callback: (data: { audio: string }) => void) =>
      safeListener(`vad-native:${sessionId}:audio-chunk`, callback),

    onNativeAudioLevel: (sessionId: string, callback: (data: { level: number }) => void) =>
      safeListener(`vad-native:${sessionId}:audio-level`, callback),
  },

  whisper: {
    checkModel: (model: string) =>
      invoke<{ exists: boolean; size: number }>('whisper_check_model', { model }),

    downloadModel: (model: string) =>
      invoke<void>('whisper_download_model', { model }),

    deleteModel: (model: string) =>
      invoke<void>('whisper_delete_model', { model }),

    start: (sessionId: string) =>
      invoke<boolean>('whisper_start', { sessionId }),

    stop: (sessionId: string) =>
      invoke<boolean>('whisper_stop', { sessionId }),

    transcribe: (sessionId: string, audioBase64Wav: string, sourceLanguage?: string, targetLanguage?: string) =>
      invoke<void>('whisper_transcribe', { sessionId, audioBase64Wav, sourceLanguage, targetLanguage }),

    onTranscript: (sessionId: string, callback: (data: { text: string }) => void) =>
      safeListener(`whisper:${sessionId}:transcript`, callback),

    onDone: (sessionId: string, callback: (data: { original: string; translation: string }) => void) =>
      safeListener(`whisper:${sessionId}:done`, callback),

    onError: (sessionId: string, callback: (data: { error: string }) => void) =>
      safeListener(`whisper:${sessionId}:error`, callback),

    onDownloadProgress: (callback: (data: { model: string; downloaded: number; total: number; percent: number }) => void) =>
      safeListener('whisper:model-download:progress', callback),

    onDownloadDone: (callback: (data: { model: string; size: number }) => void) =>
      safeListener('whisper:model-download:done', callback),

    onDownloadError: (callback: (data: { model: string; error: string }) => void) =>
      safeListener('whisper:model-download:error', callback),
  },

  learning: {
    transcribe: (audioBase64: string, language?: string) =>
      invoke<string>('learning_transcribe', { audioBase64, language }),

    translate: (text: string, sourceLanguage: string, targetLanguage: string) =>
      invoke<string>('learning_translate', { text, sourceLanguage, targetLanguage }),

    historyList: () => invoke('learning_history_list'),

    historyAdd: (entry: {
      sourceLang: string
      targetLang: string
      originalText: string
      translatedText: string
    }) => invoke('learning_history_add', { entry }),

    historyDelete: (id: string) => invoke('learning_history_delete', { id }),

    historyClear: () => invoke('learning_history_clear'),

    transcribeFile: (filePath: string, language?: string) =>
      invoke<string>('learning_transcribe_file', { filePath, language }),

    saveFile: (filePath: string, content: string, isBase64?: boolean) =>
      invoke<void>('learning_save_file', { filePath, content, isBase64: isBase64 ?? false }),

    saveWav: (filePath: string, pcmBase64: string) =>
      invoke<void>('learning_save_wav', { filePath, pcmBase64 }),
  },
}
