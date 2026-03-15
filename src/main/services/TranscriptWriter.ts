import { writeFileSync, existsSync, readFileSync } from 'fs'
import { createLogger } from '../utils/logger'
import type { MeetingRecord, TranscriptEntry } from '../store/MeetingStore'

const log = createLogger('TranscriptWriter')

// Streaming writer that auto-saves transcript entries to a JSON file
export class TranscriptWriter {
  private filePath: string = ''
  private meeting: MeetingRecord | null = null
  private saveTimer: NodeJS.Timeout | null = null
  private dirty: boolean = false

  start(filePath: string, meeting: MeetingRecord): void {
    this.filePath = filePath
    this.meeting = { ...meeting }
    this.dirty = true
    this.save()

    // Auto-save every 5 seconds
    this.saveTimer = setInterval(() => {
      if (this.dirty) {
        this.save()
      }
    }, 5000)

    log.info(`TranscriptWriter started: ${filePath}`)
  }

  addEntry(entry: TranscriptEntry): void {
    if (!this.meeting) return
    this.meeting.entries.push(entry)
    this.dirty = true
  }

  updateLastEntry(update: Partial<TranscriptEntry>): void {
    if (!this.meeting || this.meeting.entries.length === 0) return
    const last = this.meeting.entries[this.meeting.entries.length - 1]
    Object.assign(last, update)
    this.dirty = true
  }

  updateMeeting(update: Partial<MeetingRecord>): void {
    if (!this.meeting) return
    Object.assign(this.meeting, update)
    this.dirty = true
  }

  stop(): void {
    if (this.saveTimer) {
      clearInterval(this.saveTimer)
      this.saveTimer = null
    }

    // Final save
    if (this.dirty) {
      this.save()
    }

    this.meeting = null
    this.filePath = ''
    log.info('TranscriptWriter stopped')
  }

  private save(): void {
    if (!this.meeting || !this.filePath) return

    try {
      writeFileSync(this.filePath, JSON.stringify(this.meeting, null, 2), 'utf-8')
      this.dirty = false
    } catch (err) {
      log.error('Failed to save transcript:', err)
    }
  }
}

export const transcriptWriter = new TranscriptWriter()
