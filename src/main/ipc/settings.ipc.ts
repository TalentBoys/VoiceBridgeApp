import { ipcMain } from 'electron'
import { settingsStore } from '../store/SettingsStore'
import { createLogger } from '../utils/logger'

const log = createLogger('settings.ipc')

export function registerSettingsIPC(): void {
  ipcMain.handle('settings:get-all', () => {
    return settingsStore.getAll()
  })

  ipcMain.handle('settings:get', (_event, key: string) => {
    return settingsStore.get(key as keyof ReturnType<typeof settingsStore.getAll>)
  })

  ipcMain.handle('settings:set', (_event, key: string, value: unknown) => {
    settingsStore.set(key as keyof ReturnType<typeof settingsStore.getAll>, value as never)
    return true
  })

  ipcMain.handle('settings:update', (_event, partial: Record<string, unknown>) => {
    settingsStore.update(partial as never)
    return true
  })

  ipcMain.handle('settings:reset', () => {
    settingsStore.reset()
    return true
  })

  log.info('Settings IPC handlers registered')
}
