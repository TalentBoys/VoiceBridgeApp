import { registerSettingsIPC } from './settings.ipc'
import { registerAudioIPC } from './audio.ipc'
import { registerRealtimeIPC } from './realtime.ipc'
import { registerMeetingIPC } from './meeting.ipc'
import { registerTTSIPC } from './tts.ipc'
import { registerSummaryIPC } from './summary.ipc'
import { registerLearningIPC } from './learning.ipc'
import { createLogger } from '../utils/logger'

const log = createLogger('IPC')

export function registerAllIPC(): void {
  registerSettingsIPC()
  registerAudioIPC()
  registerRealtimeIPC()
  registerMeetingIPC()
  registerTTSIPC()
  registerSummaryIPC()
  registerLearningIPC()

  log.info('All IPC handlers registered')
}
