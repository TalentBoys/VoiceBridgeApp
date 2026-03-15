import { ipcMain, BrowserWindow } from 'electron'
import { ttsService } from '../services/TTSService'
import { createLogger } from '../utils/logger'

const log = createLogger('tts.ipc')

export function registerTTSIPC(): void {
  ipcMain.handle(
    'tts:synthesize',
    async (
      _event,
      options: {
        text: string
        voice: string
        model: string
        speed?: number
      }
    ) => {
      const buffer = await ttsService.synthesize(options)
      // Return as base64 for renderer to play
      return buffer.toString('base64')
    }
  )

  log.info('TTS IPC handlers registered')
}
