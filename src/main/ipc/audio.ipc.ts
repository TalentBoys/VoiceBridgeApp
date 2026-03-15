import { ipcMain } from 'electron'
import { parseDeviceList } from '../services/AudioDeviceManager'
import { createLogger } from '../utils/logger'

const log = createLogger('audio.ipc')

export function registerAudioIPC(): void {
  // Parse device list received from renderer
  ipcMain.handle(
    'audio:parse-devices',
    (_event, rawDevices: { deviceId: string; label: string; kind: string }[]) => {
      return parseDeviceList(rawDevices)
    }
  )

  log.info('Audio IPC handlers registered')
}
