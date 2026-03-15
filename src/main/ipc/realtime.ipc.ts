import { ipcMain } from 'electron'
import { realtimeSession } from '../services/RealtimeSessionManager'
import { translationService } from '../services/TranslationService'
import { createLogger } from '../utils/logger'

const log = createLogger('realtime.ipc')

export function registerRealtimeIPC(): void {
  ipcMain.handle(
    'realtime:connect',
    async (
      _event,
      config: {
        sourceLanguage: string
        targetLanguage: string
        enableTTS: boolean
        ttsVoice: string
      }
    ) => {
      await realtimeSession.connect(config)
      return true
    }
  )

  ipcMain.handle('realtime:disconnect', () => {
    realtimeSession.disconnect()
    return true
  })

  ipcMain.handle('realtime:get-state', () => {
    return realtimeSession.getState()
  })

  // Receive audio chunks from renderer
  ipcMain.on('realtime:audio-chunk', (_event, base64Audio: string) => {
    realtimeSession.sendAudioChunk(base64Audio)
  })

  // Chat API fallback translation for entries missed by Realtime
  ipcMain.handle(
    'translation:translate',
    async (
      _event,
      text: string,
      sourceLanguage: string,
      targetLanguage: string
    ) => {
      try {
        const result = await translationService.translate(text, sourceLanguage, targetLanguage)
        return result.translatedText
      } catch (err) {
        log.error('Fallback translation failed:', err)
        return ''
      }
    }
  )

  log.info('Realtime IPC handlers registered')
}
