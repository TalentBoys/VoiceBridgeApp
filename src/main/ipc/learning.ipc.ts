import { ipcMain } from 'electron'
import { getBaseUrl } from '../utils/api-client'
import { translationService } from '../services/TranslationService'
import { learningStore } from '../store/LearningStore'
import { createLogger } from '../utils/logger'

const log = createLogger('learning.ipc')

export function registerLearningIPC(): void {
  // Whisper STT: receive audio buffer, send to /v1/audio/transcriptions
  ipcMain.handle(
    'learning:transcribe',
    async (
      _event,
      audioBase64: string,
      language?: string
    ): Promise<string> => {
      log.info(`Transcribing audio, language hint: ${language || 'auto'}`)

      const audioBuffer = Buffer.from(audioBase64, 'base64')
      const baseUrl = getBaseUrl()

      const boundary = '----VoiceBridgeBoundary' + Date.now()
      const parts: Buffer[] = []

      parts.push(Buffer.from(
        `--${boundary}\r\n` +
        `Content-Disposition: form-data; name="file"; filename="audio.webm"\r\n` +
        `Content-Type: audio/webm\r\n\r\n`
      ))
      parts.push(audioBuffer)
      parts.push(Buffer.from('\r\n'))

      parts.push(Buffer.from(
        `--${boundary}\r\n` +
        `Content-Disposition: form-data; name="model"\r\n\r\n` +
        `whisper-1\r\n`
      ))

      if (language && language !== 'auto') {
        parts.push(Buffer.from(
          `--${boundary}\r\n` +
          `Content-Disposition: form-data; name="language"\r\n\r\n` +
          `${language}\r\n`
        ))
      }

      parts.push(Buffer.from(
        `--${boundary}\r\n` +
        `Content-Disposition: form-data; name="response_format"\r\n\r\n` +
        `json\r\n`
      ))

      parts.push(Buffer.from(`--${boundary}--\r\n`))

      const body = Buffer.concat(parts)

      const response = await fetch(`${baseUrl}/v1/audio/transcriptions`, {
        method: 'POST',
        headers: {
          'Content-Type': `multipart/form-data; boundary=${boundary}`
        },
        body
      })

      if (!response.ok) {
        const errorText = await response.text().catch(() => 'Unknown error')
        log.error(`Transcription failed: ${response.status} - ${errorText}`)
        throw new Error(`Transcription failed: ${response.status} - ${errorText}`)
      }

      const result = await response.json() as { text: string }
      log.info(`Transcription result: ${result.text}`)
      return result.text
    }
  )

  // Text translation via chat completions
  ipcMain.handle(
    'learning:translate',
    async (
      _event,
      text: string,
      sourceLanguage: string,
      targetLanguage: string
    ): Promise<string> => {
      const result = await translationService.translate(text, sourceLanguage, targetLanguage)
      return result.translatedText
    }
  )

  // Learning history CRUD
  ipcMain.handle('learning:history-list', () => {
    return learningStore.list()
  })

  ipcMain.handle(
    'learning:history-add',
    (_event, entry: { sourceLang: string; targetLang: string; originalText: string; translatedText: string }) => {
      return learningStore.add(entry)
    }
  )

  ipcMain.handle('learning:history-delete', (_event, id: string) => {
    return learningStore.delete(id)
  })

  ipcMain.handle('learning:history-clear', () => {
    learningStore.clear()
    return true
  })

  log.info('Learning IPC handlers registered')
}
