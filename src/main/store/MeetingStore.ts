import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync } from 'fs'
import { join } from 'path'
import { createLogger } from '../utils/logger'

const log = createLogger('MeetingStore')

export interface MeetingRecord {
  id: string
  title: string
  startTime: string
  endTime: string | null
  status: 'recording' | 'paused' | 'completed'
  sourceLanguage: string
  targetLanguage: string
  audioSource: string
  entries: TranscriptEntry[]
  summary: MeetingSummary | null
}

export interface TranscriptEntry {
  id: string
  timestamp: number
  originalText: string
  translatedText: string
  sourceLanguage: string
}

export interface MeetingSummary {
  provider: string
  generatedAt: string
  keyPoints: string[]
  actionItems: string[]
  fullSummary: string
  keyPointsZh: string[]
  actionItemsZh: string[]
  fullSummaryZh: string
}

class MeetingStoreClass {
  private dataDir: string = ''

  setDataDirectory(dir: string): void {
    this.dataDir = dir
    if (!existsSync(dir)) {
      mkdirSync(dir, { recursive: true })
    }
    log.info(`Meeting data directory: ${dir}`)
  }

  private getFilePath(id: string): string {
    return join(this.dataDir, `${id}.json`)
  }

  save(meeting: MeetingRecord): void {
    if (!this.dataDir) {
      log.error('Data directory not set')
      return
    }
    const filePath = this.getFilePath(meeting.id)
    writeFileSync(filePath, JSON.stringify(meeting, null, 2), 'utf-8')
    log.debug(`Meeting saved: ${meeting.id}`)
  }

  load(id: string): MeetingRecord | null {
    const filePath = this.getFilePath(id)
    if (!existsSync(filePath)) {
      return null
    }
    const content = readFileSync(filePath, 'utf-8')
    return JSON.parse(content) as MeetingRecord
  }

  list(): MeetingRecord[] {
    if (!this.dataDir || !existsSync(this.dataDir)) {
      return []
    }

    const files = readdirSync(this.dataDir).filter((f) => f.endsWith('.json'))
    const meetings: MeetingRecord[] = []

    for (const file of files) {
      try {
        const content = readFileSync(join(this.dataDir, file), 'utf-8')
        meetings.push(JSON.parse(content))
      } catch (err) {
        log.warn(`Failed to read meeting file: ${file}`, err)
      }
    }

    // Sort by start time descending
    meetings.sort((a, b) => new Date(b.startTime).getTime() - new Date(a.startTime).getTime())
    return meetings
  }

  delete(id: string): boolean {
    const filePath = this.getFilePath(id)
    if (!existsSync(filePath)) {
      return false
    }
    const { unlinkSync } = require('fs')
    unlinkSync(filePath)
    log.info(`Meeting deleted: ${id}`)
    return true
  }
}

export const meetingStore = new MeetingStoreClass()
