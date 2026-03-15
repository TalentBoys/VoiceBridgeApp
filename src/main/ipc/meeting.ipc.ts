import { ipcMain } from 'electron'
import { v4 as uuidv4 } from 'uuid'
import { meetingStore } from '../store/MeetingStore'
import { settingsStore } from '../store/SettingsStore'
import { transcriptWriter } from '../services/TranscriptWriter'
import { createLogger } from '../utils/logger'
import { join } from 'path'

const log = createLogger('meeting.ipc')

export function registerMeetingIPC(): void {
  // Initialize meeting store data directory
  const settings = settingsStore.getAll()
  meetingStore.setDataDirectory(settings.meeting.dataDirectory)

  ipcMain.handle(
    'meeting:create',
    (
      _event,
      options: {
        sourceLanguage: string
        targetLanguage: string
        audioSource: string
      }
    ) => {
      const id = uuidv4()
      const now = new Date()
      const title = `会议 ${now.toLocaleDateString('zh-CN')} ${now.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}`

      const meeting = {
        id,
        title,
        startTime: now.toISOString(),
        endTime: null,
        status: 'recording' as const,
        sourceLanguage: options.sourceLanguage,
        targetLanguage: options.targetLanguage,
        audioSource: options.audioSource,
        entries: [],
        summary: null
      }

      meetingStore.save(meeting)

      // Start transcript writer
      const filePath = join(settings.meeting.dataDirectory, `${id}.json`)
      transcriptWriter.start(filePath, meeting)

      log.info(`Meeting created: ${id}`)
      return meeting
    }
  )

  ipcMain.handle('meeting:stop', (_event, id: string) => {
    const meeting = meetingStore.load(id)
    if (!meeting) return null

    meeting.status = 'completed'
    meeting.endTime = new Date().toISOString()
    meetingStore.save(meeting)
    transcriptWriter.stop()

    log.info(`Meeting stopped: ${id}`)
    return meeting
  })

  ipcMain.handle('meeting:pause', (_event, id: string) => {
    const meeting = meetingStore.load(id)
    if (!meeting) return null

    meeting.status = 'paused'
    meetingStore.save(meeting)
    transcriptWriter.updateMeeting({ status: 'paused' })

    return meeting
  })

  ipcMain.handle('meeting:resume', (_event, id: string) => {
    const meeting = meetingStore.load(id)
    if (!meeting) return null

    meeting.status = 'recording'
    meetingStore.save(meeting)
    transcriptWriter.updateMeeting({ status: 'recording' })

    return meeting
  })

  ipcMain.handle('meeting:list', () => {
    return meetingStore.list()
  })

  ipcMain.handle('meeting:load', (_event, id: string) => {
    return meetingStore.load(id)
  })

  ipcMain.handle('meeting:delete', (_event, id: string) => {
    return meetingStore.delete(id)
  })

  ipcMain.handle('meeting:rename', (_event, id: string, title: string) => {
    const meeting = meetingStore.load(id)
    if (!meeting) return null
    meeting.title = title
    meetingStore.save(meeting)
    log.info(`Meeting renamed: ${id} → "${title}"`)
    return meeting
  })

  ipcMain.handle('meeting:delete-batch', (_event, ids: string[]) => {
    let count = 0
    for (const id of ids) {
      if (meetingStore.delete(id)) count++
    }
    log.info(`Batch deleted ${count}/${ids.length} meetings`)
    return count
  })

  // Add transcript entry
  ipcMain.on('meeting:add-entry', (_event, entry) => {
    transcriptWriter.addEntry(entry)
  })

  ipcMain.on('meeting:update-last-entry', (_event, update) => {
    transcriptWriter.updateLastEntry(update)
  })

  log.info('Meeting IPC handlers registered')
}
