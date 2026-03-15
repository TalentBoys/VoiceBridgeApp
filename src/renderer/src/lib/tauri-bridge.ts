/**
 * Tauri Bridge — provides the same interface as window.api (Electron preload)
 * but uses Tauri's invoke() and listen() under the hood.
 *
 * Runtime detection: if window.__TAURI__ exists, use Tauri APIs.
 * Otherwise fall through to window.api (Electron preload).
 */

// Tauri v2 APIs — dynamically imported only when running in Tauri
let tauriInvoke: ((cmd: string, args?: Record<string, unknown>) => Promise<unknown>) | null = null
let tauriListen: ((event: string, handler: (event: { payload: unknown }) => void) => Promise<() => void>) | null = null

// Detect Tauri environment
export const isTauri = (): boolean => {
  return !!(window as Record<string, unknown>).__TAURI_INTERNALS__
}

// Initialize Tauri APIs lazily
async function ensureTauriAPIs(): Promise<void> {
  if (tauriInvoke) return
  if (!isTauri()) return

  const core = await import('@tauri-apps/api/core')
  const event = await import('@tauri-apps/api/event')
  tauriInvoke = core.invoke as typeof tauriInvoke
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

// ===== Tauri API implementation =====

const tauriApi = {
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
  },

  realtime: {
    connect: (config: {
      sourceLanguage: string
      targetLanguage: string
      enableTTS: boolean
      ttsVoice: string
    }) => invoke('realtime_connect', { config }),

    disconnect: () => invoke('realtime_disconnect'),

    getState: () => invoke('realtime_get_state'),

    sendAudioChunk: (base64Audio: string) => {
      // Fire-and-forget — no await needed
      invoke('realtime_send_audio_chunk', { base64Audio: base64Audio }).catch((e) =>
        console.error('[bridge] sendAudioChunk error:', e)
      )
    },

    // Native audio capture via cpal (for virtual devices WKWebView cannot access)
    startNativeCapture: (deviceName: string) =>
      invoke<boolean>('realtime_start_native_capture', { deviceName }),

    stopNativeCapture: () =>
      invoke<boolean>('realtime_stop_native_capture'),

    setNativeCaptureMuted: (muted: boolean) =>
      invoke<boolean>('realtime_set_native_capture_muted', { muted }),

    isNativeCaptureActive: () =>
      invoke<boolean>('realtime_native_capture_active'),

    onNativeAudioLevel: (callback: (data: { level: number }) => void) => {
      return safeListener('native-capture:audio-level', callback)
    },

    translateText: (text: string, sourceLanguage: string, targetLanguage: string, context?: [string, string][]) =>
      invoke<string>('learning_translate', { text, sourceLanguage, targetLanguage, context: context ?? null }),

    // Event listeners — return unsubscribe functions (safe for React StrictMode)
    onStateChanged: (callback: (data: { state: string }) => void) => {
      return safeListener('realtime:state-changed', callback)
    },

    onOriginalTranscript: (callback: (data: { text: string; itemId: string; speakerLabel?: string }) => void) => {
      return safeListener('realtime:original-transcript', callback)
    },

    onTranslationDelta: (callback: (data: { text: string; responseId: string }) => void) => {
      return safeListener('realtime:translation-delta', callback)
    },

    onTranslationDone: (callback: (data: { text: string; responseId: string; speakerLabel?: string }) => void) => {
      return safeListener('realtime:translation-done', callback)
    },

    onAudioDelta: (callback: (data: { audio: string }) => void) => {
      return safeListener('realtime:audio-delta', callback)
    },

    onAudioDone: (callback: () => void) => {
      return safeListener<unknown>('realtime:audio-done', () => callback())
    },

    onError: (callback: (error: unknown) => void) => {
      return safeListener<unknown>('realtime:error', callback)
    },

    onResponseDone: (callback: (data: unknown) => void) => {
      return safeListener<unknown>('realtime:response-done', callback)
    },
  },

  meeting: {
    create: (options: {
      sourceLanguage: string
      targetLanguage: string
      audioSource: string
    }) => invoke('meeting_create', { options }),

    stop: (id: string) => invoke('meeting_stop', { id }),
    pause: (id: string) => invoke('meeting_pause', { id }),
    resume: (id: string) => invoke('meeting_resume', { id }),
    list: () => invoke('meeting_list'),
    load: (id: string) => invoke('meeting_load', { id }),
    delete: (id: string) => invoke('meeting_delete', { id }),
    rename: (id: string, title: string) => invoke('meeting_rename', { id, title }),
    deleteBatch: (ids: string[]) => invoke('meeting_delete_batch', { ids }),

    updateSpeakerMap: (id: string, speakerMap: Record<string, string>) =>
      invoke('meeting_update_speaker_map', { id, speakerMap }),

    addEntry: (entry: unknown) => {
      invoke('meeting_add_entry', { entry }).catch((e) =>
        console.error('[bridge] addEntry error:', e)
      )
    },
    updateLastEntry: (update: unknown) => {
      invoke('meeting_update_last_entry', { update }).catch((e) =>
        console.error('[bridge] updateLastEntry error:', e)
      )
    },
  },

  tts: {
    synthesize: (options: {
      text: string
      voice: string
      model: string
      speed?: number
    }) => invoke<string>('tts_synthesize', { options }),
  },

  summary: {
    generate: (meetingId: string, model?: string) =>
      invoke('summary_generate', { meetingId, model }),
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
  },
}

/**
 * Get the API bridge — returns Tauri API if running in Tauri, otherwise Electron's window.api.
 * This function should be called once and the result used throughout the app.
 */
export function getApi(): typeof window.api {
  if (isTauri()) {
    return tauriApi as unknown as typeof window.api
  }
  return window.api
}

// Convenience: export a proxy that auto-selects at call time
export const api = new Proxy({} as typeof window.api, {
  get(_target, prop: string) {
    if (isTauri()) {
      return (tauriApi as Record<string, unknown>)[prop]
    }
    return (window.api as Record<string, unknown>)[prop]
  },
})
