import { ipcMain } from 'electron'
import { meetingSummaryService } from '../services/MeetingSummaryService'
import { meetingStore } from '../store/MeetingStore'
import { createLogger } from '../utils/logger'

const log = createLogger('summary.ipc')

export function registerSummaryIPC(): void {
  ipcMain.handle(
    'summary:generate',
    async (_event, meetingId: string, model?: string) => {
      const meeting = meetingStore.load(meetingId)
      if (!meeting) {
        throw new Error(`Meeting not found: ${meetingId}`)
      }

      const summary = await meetingSummaryService.generateSummary(
        meeting.entries,
        model
      )

      // Save summary to meeting
      meeting.summary = summary
      meetingStore.save(meeting)

      log.info(`Summary generated for meeting: ${meetingId}`)
      return summary
    }
  )

  log.info('Summary IPC handlers registered')
}
