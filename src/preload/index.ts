import { contextBridge, ipcRenderer } from 'electron'
import { electronAPI } from '@electron-toolkit/preload'

// Custom APIs for renderer
const api = {
  // Settings
  settings: {
    getAll: () => ipcRenderer.invoke('settings:get-all'),
    get: (key: string) => ipcRenderer.invoke('settings:get', key),
    set: (key: string, value: unknown) => ipcRenderer.invoke('settings:set', key, value),
    update: (partial: Record<string, unknown>) => ipcRenderer.invoke('settings:update', partial),
    reset: () => ipcRenderer.invoke('settings:reset')
  },

  // Audio
  audio: {
    parseDevices: (devices: { deviceId: string; label: string; kind: string }[]) =>
      ipcRenderer.invoke('audio:parse-devices', devices)
  },

  // Realtime session
  realtime: {
    connect: (config: {
      sourceLanguage: string
      targetLanguage: string
      enableTTS: boolean
      ttsVoice: string
    }) => ipcRenderer.invoke('realtime:connect', config),
    disconnect: () => ipcRenderer.invoke('realtime:disconnect'),
    getState: () => ipcRenderer.invoke('realtime:get-state'),
    sendAudioChunk: (base64Audio: string) =>
      ipcRenderer.send('realtime:audio-chunk', base64Audio),

    // Chat API fallback translation
    translateText: (text: string, sourceLanguage: string, targetLanguage: string) =>
      ipcRenderer.invoke('translation:translate', text, sourceLanguage, targetLanguage) as Promise<string>,

    // Event listeners
    onStateChanged: (callback: (data: { state: string }) => void) => {
      const handler = (_: unknown, data: { state: string }) => callback(data)
      ipcRenderer.on('realtime:state-changed', handler)
      return () => ipcRenderer.removeListener('realtime:state-changed', handler)
    },
    onOriginalTranscript: (callback: (data: { text: string; itemId: string }) => void) => {
      const handler = (_: unknown, data: { text: string; itemId: string }) => callback(data)
      ipcRenderer.on('realtime:original-transcript', handler)
      return () => ipcRenderer.removeListener('realtime:original-transcript', handler)
    },
    onTranslationDelta: (
      callback: (data: { text: string; responseId: string }) => void
    ) => {
      const handler = (_: unknown, data: { text: string; responseId: string }) => callback(data)
      ipcRenderer.on('realtime:translation-delta', handler)
      return () => ipcRenderer.removeListener('realtime:translation-delta', handler)
    },
    onTranslationDone: (
      callback: (data: { text: string; responseId: string }) => void
    ) => {
      const handler = (_: unknown, data: { text: string; responseId: string }) => callback(data)
      ipcRenderer.on('realtime:translation-done', handler)
      return () => ipcRenderer.removeListener('realtime:translation-done', handler)
    },
    onAudioDelta: (callback: (data: { audio: string }) => void) => {
      const handler = (_: unknown, data: { audio: string }) => callback(data)
      ipcRenderer.on('realtime:audio-delta', handler)
      return () => ipcRenderer.removeListener('realtime:audio-delta', handler)
    },
    onAudioDone: (callback: () => void) => {
      const handler = () => callback()
      ipcRenderer.on('realtime:audio-done', handler)
      return () => ipcRenderer.removeListener('realtime:audio-done', handler)
    },
    onError: (callback: (error: unknown) => void) => {
      const handler = (_: unknown, error: unknown) => callback(error)
      ipcRenderer.on('realtime:error', handler)
      return () => ipcRenderer.removeListener('realtime:error', handler)
    },
    onResponseDone: (callback: (data: unknown) => void) => {
      const handler = (_: unknown, data: unknown) => callback(data)
      ipcRenderer.on('realtime:response-done', handler)
      return () => ipcRenderer.removeListener('realtime:response-done', handler)
    }
  },

  // Meeting
  meeting: {
    create: (options: {
      sourceLanguage: string
      targetLanguage: string
      audioSource: string
    }) => ipcRenderer.invoke('meeting:create', options),
    stop: (id: string) => ipcRenderer.invoke('meeting:stop', id),
    pause: (id: string) => ipcRenderer.invoke('meeting:pause', id),
    resume: (id: string) => ipcRenderer.invoke('meeting:resume', id),
    list: () => ipcRenderer.invoke('meeting:list'),
    load: (id: string) => ipcRenderer.invoke('meeting:load', id),
    delete: (id: string) => ipcRenderer.invoke('meeting:delete', id),
    rename: (id: string, title: string) => ipcRenderer.invoke('meeting:rename', id, title),
    deleteBatch: (ids: string[]) => ipcRenderer.invoke('meeting:delete-batch', ids),
    addEntry: (entry: unknown) => ipcRenderer.send('meeting:add-entry', entry),
    updateLastEntry: (update: unknown) =>
      ipcRenderer.send('meeting:update-last-entry', update)
  },

  // TTS
  tts: {
    synthesize: (options: {
      text: string
      voice: string
      model: string
      speed?: number
    }) => ipcRenderer.invoke('tts:synthesize', options)
  },

  // Summary
  summary: {
    generate: (meetingId: string, model?: string) =>
      ipcRenderer.invoke('summary:generate', meetingId, model)
  },

  // Learning mode
  learning: {
    transcribe: (audioBase64: string, language?: string) =>
      ipcRenderer.invoke('learning:transcribe', audioBase64, language),
    translate: (text: string, sourceLanguage: string, targetLanguage: string) =>
      ipcRenderer.invoke('learning:translate', text, sourceLanguage, targetLanguage),
    historyList: () => ipcRenderer.invoke('learning:history-list'),
    historyAdd: (entry: {
      sourceLang: string
      targetLang: string
      originalText: string
      translatedText: string
    }) => ipcRenderer.invoke('learning:history-add', entry),
    historyDelete: (id: string) => ipcRenderer.invoke('learning:history-delete', id),
    historyClear: () => ipcRenderer.invoke('learning:history-clear')
  }
}

// Use `contextBridge` APIs to expose Electron APIs to renderer
if (process.contextIsolated) {
  try {
    contextBridge.exposeInMainWorld('electron', electronAPI)
    contextBridge.exposeInMainWorld('api', api)
  } catch (error) {
    console.error(error)
  }
} else {
  // @ts-ignore (define in dts)
  window.electron = electronAPI
  // @ts-ignore (define in dts)
  window.api = api
}
