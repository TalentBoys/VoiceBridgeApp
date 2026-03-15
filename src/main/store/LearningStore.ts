import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'fs'
import { join } from 'path'
import { app } from 'electron'
import { createLogger } from '../utils/logger'

const log = createLogger('LearningStore')

export interface LearningEntry {
  id: string
  date: string
  sourceLang: string
  targetLang: string
  originalText: string
  translatedText: string
}

// Persists learning history as a single JSON file in userData
class LearningStoreClass {
  private filePath: string
  private entries: LearningEntry[] = []

  constructor() {
    const dataDir = join(app.getPath('userData'), 'learning')
    if (!existsSync(dataDir)) {
      mkdirSync(dataDir, { recursive: true })
    }
    this.filePath = join(dataDir, 'history.json')
    this.load()
    log.info(`Learning store initialized: ${this.filePath}`)
  }

  private load(): void {
    if (!existsSync(this.filePath)) {
      this.entries = []
      return
    }
    try {
      const content = readFileSync(this.filePath, 'utf-8')
      this.entries = JSON.parse(content)
    } catch (err) {
      log.error('Failed to load learning history:', err)
      this.entries = []
    }
  }

  private persist(): void {
    try {
      writeFileSync(this.filePath, JSON.stringify(this.entries, null, 2), 'utf-8')
    } catch (err) {
      log.error('Failed to save learning history:', err)
    }
  }

  list(): LearningEntry[] {
    return this.entries
  }

  add(entry: Omit<LearningEntry, 'id' | 'date'>): LearningEntry {
    const record: LearningEntry = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      date: new Date().toLocaleString('zh-CN'),
      ...entry
    }
    // Prepend and keep max 100 entries
    this.entries.unshift(record)
    if (this.entries.length > 100) {
      this.entries = this.entries.slice(0, 100)
    }
    this.persist()
    log.info(`Learning entry saved: ${record.id}`)
    return record
  }

  delete(id: string): boolean {
    const before = this.entries.length
    this.entries = this.entries.filter((e) => e.id !== id)
    if (this.entries.length < before) {
      this.persist()
      log.info(`Learning entry deleted: ${id}`)
      return true
    }
    return false
  }

  clear(): void {
    this.entries = []
    this.persist()
    log.info('Learning history cleared')
  }
}

export const learningStore = new LearningStoreClass()
