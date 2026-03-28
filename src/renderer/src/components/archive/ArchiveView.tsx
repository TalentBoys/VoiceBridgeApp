import { useEffect, useState, useRef, useCallback } from 'react'
import { useArchiveStore } from '../../stores/archiveStore'
import { useAppStore } from '../../stores/appStore'
import {
  Search, Trash2, FileText, Clock, Loader2, GripHorizontal,
  CheckSquare, Square, Pencil, X, Users, Play, Pause, Volume2, Download, Globe, ChevronDown
} from 'lucide-react'
import { formatDateTime, formatDuration } from '../../lib/utils'
import { cn } from '../../lib/utils'
import type { MeetingRecord } from '../../types'
import { api } from '../../lib/tauri-bridge'
import { useTranslation } from '../../i18n'
import { SUPPORTED_LANGUAGES } from '../../lib/constants'
import { convertFileSrc } from '@tauri-apps/api/core'
import { save } from '@tauri-apps/plugin-dialog'
import { downloadDir } from '@tauri-apps/api/path'
import { getCurrentWindow } from '@tauri-apps/api/window'

// Color palette for speaker badges (same as TranscriptPanel)
const SPEAKER_COLORS = [
  'bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300',
  'bg-green-100 text-green-700 dark:bg-green-900/40 dark:text-green-300',
  'bg-purple-100 text-purple-700 dark:bg-purple-900/40 dark:text-purple-300',
  'bg-orange-100 text-orange-700 dark:bg-orange-900/40 dark:text-orange-300',
  'bg-pink-100 text-pink-700 dark:bg-pink-900/40 dark:text-pink-300',
  'bg-teal-100 text-teal-700 dark:bg-teal-900/40 dark:text-teal-300',
]

function getSpeakerColor(label: string): string {
  const num = parseInt(label.replace(/\D/g, ''), 10)
  if (isNaN(num)) return SPEAKER_COLORS[0]
  return SPEAKER_COLORS[(num - 1) % SPEAKER_COLORS.length]
}

function formatSpeakerLabel(label: string, speakerMap?: Record<string, string>): string {
  if (speakerMap && speakerMap[label]) {
    return speakerMap[label]
  }
  const num = label.replace(/\D/g, '')
  return `Speaker ${num}`
}

export function ArchiveView() {
  const { t, locale } = useTranslation()
  const currentPage = useAppStore((s) => s.currentPage)

  const {
    meetings,
    selectedMeeting,
    loading,
    searchQuery,
    loadMeetings,
    selectMeeting,
    deleteMeeting,
    deleteBatch,
    renameMeeting,
    setSearchQuery
  } = useArchiveStore()

  const [generatingSummary, setGeneratingSummary] = useState(false)
  const [translatingSummary, setTranslatingSummary] = useState(false)
  const [summaryError, setSummaryError] = useState<string | null>(null)
  const [summaryLang, setSummaryLang] = useState<'en' | 'translated'>('en')
  const [summaryTargetLang, setSummaryTargetLang] = useState('zh')
  const [showLangDropdown, setShowLangDropdown] = useState(false)
  const langDropdownRef = useRef<HTMLDivElement>(null)

  // Summary panel drag resize
  const [summaryHeight, setSummaryHeight] = useState(200)
  const isDraggingRef = useRef(false)
  const containerRef = useRef<HTMLDivElement>(null)

  // Batch selection mode
  const [batchMode, setBatchMode] = useState(false)
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())

  // Inline rename
  const [renamingId, setRenamingId] = useState<string | null>(null)
  const [renameValue, setRenameValue] = useState('')
  const renameInputRef = useRef<HTMLInputElement>(null)

  // Speaker rename
  const [editingSpeaker, setEditingSpeaker] = useState<string | null>(null)
  const [speakerNameValue, setSpeakerNameValue] = useState('')
  const speakerInputRef = useRef<HTMLInputElement>(null)

  const handleDragStart = useCallback((e: React.MouseEvent) => {
    e.preventDefault()
    isDraggingRef.current = true

    const startY = e.clientY
    const startHeight = summaryHeight

    const onMouseMove = (moveEvent: MouseEvent) => {
      if (!isDraggingRef.current) return
      const delta = startY - moveEvent.clientY
      const containerHeight = containerRef.current?.clientHeight || 600
      const maxHeight = containerHeight * 0.7
      const newHeight = Math.max(80, Math.min(maxHeight, startHeight + delta))
      setSummaryHeight(newHeight)
    }

    const onMouseUp = () => {
      isDraggingRef.current = false
      document.removeEventListener('mousemove', onMouseMove)
      document.removeEventListener('mouseup', onMouseUp)
      document.body.style.cursor = ''
      document.body.style.userSelect = ''
    }

    document.body.style.cursor = 'row-resize'
    document.body.style.userSelect = 'none'
    document.addEventListener('mousemove', onMouseMove)
    document.addEventListener('mouseup', onMouseUp)
  }, [summaryHeight])

  useEffect(() => {
    if (currentPage === 'archive') {
      loadMeetings()
    }
  }, [currentPage, loadMeetings])

  // Close language dropdown on click outside
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (langDropdownRef.current && !langDropdownRef.current.contains(e.target as Node)) {
        setShowLangDropdown(false)
      }
    }
    if (showLangDropdown) {
      document.addEventListener('mousedown', handleClickOutside)
      return () => document.removeEventListener('mousedown', handleClickOutside)
    }
  }, [showLangDropdown])

  // Focus rename input when entering rename mode
  useEffect(() => {
    if (renamingId && renameInputRef.current) {
      renameInputRef.current.focus()
      renameInputRef.current.select()
    }
  }, [renamingId])

  // Focus speaker rename input
  useEffect(() => {
    if (editingSpeaker && speakerInputRef.current) {
      speakerInputRef.current.focus()
      speakerInputRef.current.select()
    }
  }, [editingSpeaker])

  const filteredMeetings = meetings.filter((m) => {
    if (!searchQuery) return true
    const query = searchQuery.toLowerCase()
    return (
      m.title.toLowerCase().includes(query) ||
      m.entries.some(
        (e) =>
          e.originalText.toLowerCase().includes(query) ||
          e.translatedText.toLowerCase().includes(query)
      )
    )
  })

  const handleGenerateSummary = async () => {
    if (!selectedMeeting) return
    setGeneratingSummary(true)
    setSummaryError(null)
    try {
      await api.summary.generate(selectedMeeting.id)
      await selectMeeting(selectedMeeting.id)
      setSummaryLang('en')
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err)
      console.error('Failed to generate summary:', msg)
      setSummaryError(msg)
    } finally {
      setGeneratingSummary(false)
    }
  }

  const handleTranslateSummary = async () => {
    if (!selectedMeeting?.summary) return
    setTranslatingSummary(true)
    setSummaryError(null)
    try {
      await api.summary.translate(selectedMeeting.id, summaryTargetLang)
      await selectMeeting(selectedMeeting.id)
      setSummaryLang('translated')
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err)
      console.error('Failed to translate summary:', msg)
      setSummaryError(msg)
    } finally {
      setTranslatingSummary(false)
    }
  }

  const calculateDuration = (meeting: MeetingRecord): number => {
    if (!meeting.endTime) return 0
    return new Date(meeting.endTime).getTime() - new Date(meeting.startTime).getTime()
  }

  // Toggle selection of a single meeting in batch mode
  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) {
        next.delete(id)
      } else {
        next.add(id)
      }
      return next
    })
  }

  // Select / deselect all visible meetings
  const toggleSelectAll = () => {
    if (selectedIds.size === filteredMeetings.length) {
      setSelectedIds(new Set())
    } else {
      setSelectedIds(new Set(filteredMeetings.map((m) => m.id)))
    }
  }

  const handleBatchDelete = async () => {
    if (selectedIds.size === 0) return
    await deleteBatch(Array.from(selectedIds))
    setSelectedIds(new Set())
    setBatchMode(false)
  }

  const exitBatchMode = () => {
    setBatchMode(false)
    setSelectedIds(new Set())
  }

  // Start inline rename
  const startRename = (meeting: MeetingRecord) => {
    setRenamingId(meeting.id)
    setRenameValue(meeting.title)
  }

  const confirmRename = async () => {
    if (renamingId && renameValue.trim()) {
      await renameMeeting(renamingId, renameValue.trim())
    }
    setRenamingId(null)
    setRenameValue('')
  }

  const cancelRename = () => {
    setRenamingId(null)
    setRenameValue('')
  }

  // Collect unique speaker labels from the selected meeting
  const speakerLabels = selectedMeeting
    ? [...new Set(selectedMeeting.entries.map((e) => e.speakerLabel).filter(Boolean) as string[])]
    : []

  // Start editing a speaker name
  const startSpeakerRename = (label: string) => {
    setEditingSpeaker(label)
    const currentName = selectedMeeting?.speakerMap?.[label] || ''
    setSpeakerNameValue(currentName)
  }

  const confirmSpeakerRename = async () => {
    if (!editingSpeaker || !selectedMeeting) {
      setEditingSpeaker(null)
      return
    }
    const newMap = { ...(selectedMeeting.speakerMap || {}) }
    if (speakerNameValue.trim()) {
      newMap[editingSpeaker] = speakerNameValue.trim()
    } else {
      delete newMap[editingSpeaker]
    }
    try {
      await api.meeting.updateSpeakerMap(selectedMeeting.id, newMap)
      // Reload the meeting to reflect changes
      await selectMeeting(selectedMeeting.id)
    } catch (err) {
      console.error('Failed to update speaker map:', err)
    }
    setEditingSpeaker(null)
    setSpeakerNameValue('')
  }

  const cancelSpeakerRename = () => {
    setEditingSpeaker(null)
    setSpeakerNameValue('')
  }

  // --- Export helpers ---
  const buildTranscriptText = useCallback((mode: 'original' | 'translation' | 'bilingual') => {
    if (!selectedMeeting) return ''
    return selectedMeeting.entries
      .map((entry) => {
        const ts = formatTimestamp(entry.timestamp)
        const speaker = entry.speakerLabel
          ? formatSpeakerLabel(entry.speakerLabel, selectedMeeting.speakerMap)
          : ''
        const prefix = speaker ? `[${ts}] ${speaker}` : `[${ts}]`
        if (mode === 'original') return `${prefix}\n${entry.originalText}`
        if (mode === 'translation') return `${prefix}\n${entry.translatedText || ''}`
        const lines = [`${prefix}`, entry.originalText]
        if (entry.translatedText) lines.push(entry.translatedText)
        return lines.join('\n')
      })
      .join('\n\n')
  }, [selectedMeeting])

  const handleExportText = useCallback(async (mode: 'original' | 'translation' | 'bilingual') => {
    if (!selectedMeeting) return
    const suffixMap = { original: 'original', translation: 'translation', bilingual: 'bilingual' }
    const defaultName = `${selectedMeeting.title}-${suffixMap[mode]}.txt`
    const downloads = await downloadDir()
    const path = await save({
      filters: [{ name: 'Text', extensions: ['txt'] }],
      defaultPath: `${downloads}/${defaultName}`,
    })
    getCurrentWindow().setFocus()
    if (path) {
      try {
        const content = buildTranscriptText(mode)
        await api.learning.saveFile(path, content)
      } catch (err) {
        console.error('Failed to save text file:', err)
      }
    }
  }, [selectedMeeting, buildTranscriptText])

  const handleExportSummary = useCallback(async () => {
    if (!selectedMeeting?.summary) return
    const s = selectedMeeting.summary
    const isTranslated = summaryLang === 'translated'
    const keyPoints = isTranslated ? (s.translatedKeyPoints || []) : s.keyPoints
    const actionItems = isTranslated ? (s.translatedActionItems || []) : s.actionItems
    const fullSummary = isTranslated ? s.translatedFullSummary : s.fullSummary
    const langCode = isTranslated ? (s.summaryLanguage || 'translated') : 'en'

    const lines: string[] = []
    lines.push(`# ${selectedMeeting.title} — ${t('archive.summary.title')}`)
    lines.push('')
    if (keyPoints.length > 0) {
      lines.push(`## ${t('archive.summary.keyPoints')}`)
      keyPoints.forEach((p) => lines.push(`- ${p}`))
      lines.push('')
    }
    if (actionItems.length > 0) {
      lines.push(`## ${t('archive.summary.actionItems')}`)
      actionItems.forEach((item) => lines.push(`- [ ] ${item}`))
      lines.push('')
    }
    if (fullSummary) {
      lines.push(`## ${t('archive.summary.fullSummary')}`)
      lines.push(fullSummary)
      lines.push('')
    }
    const content = lines.join('\n')
    const defaultName = `${selectedMeeting.title}-summary-${langCode}.md`
    const downloads = await downloadDir()
    const path = await save({
      filters: [{ name: 'Markdown', extensions: ['md'] }],
      defaultPath: `${downloads}/${defaultName}`,
    })
    getCurrentWindow().setFocus()
    if (path) {
      try {
        await api.learning.saveFile(path, content)
      } catch (err) {
        console.error('Failed to save summary file:', err)
      }
    }
  }, [selectedMeeting, summaryLang, t])

  const handleExportAudio = useCallback(async () => {
    if (!selectedMeeting?.audioFilePath) return
    const ext = selectedMeeting.audioFilePath.split('.').pop() || 'wav'
    const defaultName = `${selectedMeeting.title}.${ext}`
    const downloads = await downloadDir()
    const path = await save({
      filters: [{ name: 'Audio', extensions: [ext] }],
      defaultPath: `${downloads}/${defaultName}`,
    })
    getCurrentWindow().setFocus()
    if (path) {
      try {
        await api.meeting.copyAudio(selectedMeeting.audioFilePath, path)
      } catch (err) {
        console.error('Failed to copy audio file:', err)
      }
    }
  }, [selectedMeeting])

  return (
    <div className="h-full flex">
      {/* Meeting list */}
      <div className="w-80 border-r border-border flex flex-col">
        <div className="px-4 py-4 border-b border-border">
          <div className="flex items-center justify-between mb-3">
            <h1 className="text-lg font-semibold">{t('archive.title')}</h1>
            <div className="flex items-center gap-1">
              {batchMode ? (
                <>
                  <button
                    onClick={toggleSelectAll}
                    className="text-xs text-primary hover:underline px-1"
                  >
                    {selectedIds.size === filteredMeetings.length && t('common.actions.deselectAll')}
                    {selectedIds.size !== filteredMeetings.length && t('common.actions.selectAll')}
                  </button>
                  <button
                    onClick={handleBatchDelete}
                    disabled={selectedIds.size === 0}
                    className="text-xs text-destructive hover:underline px-1 disabled:opacity-40"
                  >
                    {t('common.actions.delete')} ({selectedIds.size})
                  </button>
                  <button
                    onClick={exitBatchMode}
                    className="p-1 rounded hover:bg-muted text-muted-foreground"
                  >
                    <X size={14} />
                  </button>
                </>
              ) : (
                meetings.length > 0 && (
                  <button
                    onClick={() => setBatchMode(true)}
                    className="text-xs text-muted-foreground hover:text-foreground"
                  >
                    {t('archive.batchManage')}
                  </button>
                )
              )}
            </div>
          </div>
          <div className="relative">
            <Search
              size={14}
              className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground"
            />
            <input
              type="text"
              placeholder={t('archive.search')}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-border bg-background"
            />
          </div>
        </div>

        <div className="flex-1 overflow-y-auto">
          {loading ? (
            <div className="flex items-center justify-center py-8">
              <Loader2 size={20} className="animate-spin text-muted-foreground" />
            </div>
          ) : filteredMeetings.length === 0 ? (
            <div className="text-center py-8 text-sm text-muted-foreground">
              {t('archive.noMeetings')}
            </div>
          ) : (
            filteredMeetings.map((meeting) => (
              <div
                key={meeting.id}
                onClick={() => {
                  if (batchMode) {
                    toggleSelect(meeting.id)
                  } else {
                    selectMeeting(meeting.id)
                  }
                }}
                className={cn(
                  'w-full text-left px-4 py-3 border-b border-border/50 cursor-pointer',
                  'hover:bg-muted/50 transition-colors',
                  !batchMode && selectedMeeting?.id === meeting.id && 'bg-muted',
                  batchMode && selectedIds.has(meeting.id) && 'bg-primary/10'
                )}
              >
                <div className="flex items-start gap-2">
                  {/* Checkbox in batch mode */}
                  {batchMode && (
                    <div className="mt-0.5 shrink-0">
                      {selectedIds.has(meeting.id) ? (
                        <CheckSquare size={16} className="text-primary" />
                      ) : (
                        <Square size={16} className="text-muted-foreground" />
                      )}
                    </div>
                  )}
                  <div className="flex-1 min-w-0">
                    {/* Inline rename */}
                    {renamingId === meeting.id ? (
                      <input
                        ref={renameInputRef}
                        value={renameValue}
                        onChange={(e) => setRenameValue(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') confirmRename()
                          if (e.key === 'Escape') cancelRename()
                        }}
                        onBlur={confirmRename}
                        onClick={(e) => e.stopPropagation()}
                        className="text-sm font-medium w-full px-1 py-0.5 rounded border border-primary bg-background outline-none"
                      />
                    ) : (
                      <p className="text-sm font-medium truncate">{meeting.title}</p>
                    )}
                    <div className="flex items-center gap-2 mt-1 text-xs text-muted-foreground">
                      <Clock size={12} />
                      <span>{formatDateTime(meeting.startTime, locale)}</span>
                    </div>
                    <div className="flex items-center gap-2 mt-0.5 text-xs text-muted-foreground">
                      <FileText size={12} />
                      <span>{meeting.entries.length} {t('archive.meetingDetail.entries')}</span>
                      {meeting.endTime && (
                        <span>· {formatDuration(calculateDuration(meeting))}</span>
                      )}
                    </div>
                  </div>
                  {/* Action buttons (non-batch mode) */}
                  {!batchMode && (
                    <div className="flex items-center gap-0.5 shrink-0">
                      <button
                        onClick={(e) => {
                          e.stopPropagation()
                          startRename(meeting)
                        }}
                        className="p-1 rounded hover:bg-muted text-muted-foreground hover:text-foreground transition-colors"
                        title={t('archive.rename')}
                      >
                        <Pencil size={13} />
                      </button>
                      <button
                        onClick={(e) => {
                          e.stopPropagation()
                          deleteMeeting(meeting.id)
                        }}
                        className="p-1 rounded hover:bg-destructive/10 text-muted-foreground hover:text-destructive transition-colors"
                        title={t('common.actions.delete')}
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      </div>

      {/* Meeting detail */}
      <div className="flex-1 flex flex-col" ref={containerRef}>
        {selectedMeeting && !batchMode ? (
          <>
            {/* Detail header */}
            <div className="px-6 py-4 border-b border-border">
              <h2 className="text-lg font-semibold">{selectedMeeting.title}</h2>
              <p className="text-sm text-muted-foreground mt-1">
                {formatDateTime(selectedMeeting.startTime, locale)} ·{' '}
                {selectedMeeting.sourceLanguage.toUpperCase()} →{' '}
                {selectedMeeting.targetLanguage.toUpperCase()} ·{' '}
                {selectedMeeting.entries.length} {t('archive.meetingDetail.entries')}
              </p>

              {/* Speaker legend — click to rename */}
              {speakerLabels.length > 0 && (
                <div className="flex items-center gap-2 mt-2 flex-wrap">
                  <Users size={14} className="text-muted-foreground shrink-0" />
                  {speakerLabels.map((label) => (
                    <div key={label} className="inline-flex items-center">
                      {editingSpeaker === label ? (
                        <input
                          ref={speakerInputRef}
                          value={speakerNameValue}
                          onChange={(e) => setSpeakerNameValue(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') confirmSpeakerRename()
                            if (e.key === 'Escape') cancelSpeakerRename()
                          }}
                          onBlur={confirmSpeakerRename}
                          placeholder={`Speaker ${label.replace(/\D/g, '')}`}
                          className="text-xs px-1.5 py-0.5 rounded border border-primary bg-background outline-none w-24"
                        />
                      ) : (
                        <button
                          onClick={() => startSpeakerRename(label)}
                          className={`text-xs font-medium px-1.5 py-0.5 rounded cursor-pointer hover:ring-1 hover:ring-primary/50 transition-all ${getSpeakerColor(label)}`}
                          title={t('archive.meetingDetail.renameSpeaker')}
                        >
                          {formatSpeakerLabel(label, selectedMeeting.speakerMap)}
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Audio playback */}
            {selectedMeeting.audioFilePath && (
              <div className="px-6 py-3 border-b border-border">
                <AudioPlayer filePath={selectedMeeting.audioFilePath} />
              </div>
            )}

            {/* Export toolbar */}
            <div className="px-6 py-2.5 border-b border-border flex items-center gap-2 flex-wrap bg-muted/20">
              <span className="text-xs text-muted-foreground mr-1">{t('archive.export.title')}:</span>
              {selectedMeeting.audioFilePath && (
                <button
                  onClick={handleExportAudio}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-border text-xs hover:bg-muted transition-colors"
                >
                  <Download size={12} /> {t('archive.export.audio')}
                </button>
              )}
              <button
                onClick={() => handleExportText('original')}
                disabled={selectedMeeting.entries.length === 0}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-border text-xs hover:bg-muted transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
              >
                <Download size={12} /> {t('archive.export.original')}
              </button>
              <button
                onClick={() => handleExportText('translation')}
                disabled={selectedMeeting.entries.length === 0}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-border text-xs hover:bg-muted transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
              >
                <Download size={12} /> {t('archive.export.translation')}
              </button>
              <button
                onClick={() => handleExportText('bilingual')}
                disabled={selectedMeeting.entries.length === 0}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-border text-xs hover:bg-muted transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
              >
                <Download size={12} /> {t('archive.export.bilingual')}
              </button>
            </div>

            {/* Transcript */}
            <div className="flex-1 overflow-y-auto p-6 space-y-4">
              {selectedMeeting.entries.map((entry) => (
                <div key={entry.id} className="space-y-1">
                  <div className="flex items-center gap-2">
                    <div className="text-[10px] text-muted-foreground">
                      {formatTimestamp(entry.timestamp)}
                    </div>
                    {entry.speakerLabel && (
                      <span className={`text-[10px] font-medium px-1.5 py-0.5 rounded ${getSpeakerColor(entry.speakerLabel)}`}>
                        {formatSpeakerLabel(entry.speakerLabel, selectedMeeting.speakerMap)}
                      </span>
                    )}
                  </div>
                  <div className="text-sm text-foreground/80">{entry.originalText}</div>
                  {entry.translatedText && (
                    <div className="text-sm text-primary">{entry.translatedText}</div>
                  )}
                </div>
              ))}
            </div>

            {/* Summary section */}
            <div className="border-t border-border flex flex-col" style={
              selectedMeeting.summary ? { height: summaryHeight, minHeight: 80 } : undefined
            }>
              {selectedMeeting.summary ? (
                <>
                  {/* Drag handle */}
                  <div
                    onMouseDown={handleDragStart}
                    className="flex items-center justify-center h-2 cursor-row-resize hover:bg-muted/80 transition-colors group"
                  >
                    <GripHorizontal size={14} className="text-muted-foreground/50 group-hover:text-muted-foreground" />
                  </div>
                  <div className="px-6 py-2 flex items-center justify-between">
                    <h3 className="text-sm font-semibold">{t('archive.summary.title')}</h3>
                    <div className="flex items-center gap-2 text-xs">
                      {/* Re-generate */}
                      <button
                        onClick={handleGenerateSummary}
                        disabled={generatingSummary}
                        className="flex items-center gap-1 px-2 py-0.5 rounded border border-border text-muted-foreground hover:text-foreground hover:bg-muted transition-colors disabled:opacity-50"
                        title={t('archive.summary.regenerate')}
                      >
                        {generatingSummary ? <Loader2 size={12} className="animate-spin" /> : <span>↻</span>}
                      </button>
                      {/* Download */}
                      <button
                        onClick={handleExportSummary}
                        className="flex items-center gap-1 px-2 py-0.5 rounded border border-border text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
                        title={t('archive.summary.download')}
                      >
                        <Download size={12} />
                      </button>
                      {/* Translate: language picker + translate button */}
                      <div className="relative" ref={langDropdownRef}>
                        <button
                          onClick={() => setShowLangDropdown(!showLangDropdown)}
                          className="flex items-center gap-1 px-2 py-0.5 rounded border border-border text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
                        >
                          <Globe size={12} />
                          <span>{SUPPORTED_LANGUAGES.find(l => l.code === summaryTargetLang)?.label || summaryTargetLang}</span>
                          <ChevronDown size={10} />
                        </button>
                        {showLangDropdown && (
                          <div className="absolute top-full mt-1 right-0 z-50 w-48 max-h-64 overflow-y-auto rounded-lg border border-border bg-background shadow-lg">
                            {SUPPORTED_LANGUAGES.filter(l => l.code !== 'auto' && l.code !== 'en').map(lang => (
                              <button
                                key={lang.code}
                                onClick={() => {
                                  setSummaryTargetLang(lang.code)
                                  setShowLangDropdown(false)
                                }}
                                className={cn(
                                  'w-full text-left px-3 py-1.5 text-sm hover:bg-muted transition-colors',
                                  summaryTargetLang === lang.code && 'bg-primary/10 text-primary font-medium'
                                )}
                              >
                                {lang.label}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                      <button
                        onClick={handleTranslateSummary}
                        disabled={translatingSummary}
                        className={cn(
                          'px-2 py-0.5 rounded transition-colors',
                          'bg-primary text-primary-foreground hover:bg-primary/90',
                          'disabled:opacity-50'
                        )}
                      >
                        {translatingSummary ? <Loader2 size={12} className="animate-spin" /> : t('archive.summary.translate')}
                      </button>
                      {/* Language toggle (only when translation exists) */}
                      {selectedMeeting.summary.summaryLanguage && selectedMeeting.summary.translatedKeyPoints?.length > 0 && (
                        <div className="flex gap-1 ml-1">
                          <button
                            onClick={() => setSummaryLang('translated')}
                            className={cn(
                              'px-2 py-0.5 rounded transition-colors',
                              summaryLang === 'translated'
                                ? 'bg-primary text-primary-foreground'
                                : 'text-muted-foreground hover:bg-muted'
                            )}
                          >
                            {SUPPORTED_LANGUAGES.find(l => l.code === selectedMeeting.summary?.summaryLanguage)?.label
                              || selectedMeeting.summary.summaryLanguage}
                          </button>
                          <button
                            onClick={() => setSummaryLang('en')}
                            className={cn(
                              'px-2 py-0.5 rounded transition-colors',
                              summaryLang === 'en'
                                ? 'bg-primary text-primary-foreground'
                                : 'text-muted-foreground hover:bg-muted'
                            )}
                          >
                            English
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                  {summaryError && (
                    <div className="mx-6 mb-2 rounded-md border border-red-500/30 bg-red-500/10 px-3 py-1.5 text-xs text-red-600 dark:text-red-400 break-all">
                      {summaryError}
                    </div>
                  )}
                  <div className="flex-1 overflow-y-auto px-6 pb-4 space-y-3">
                    {(() => {
                      const hasTranslation = summaryLang === 'translated'
                        && selectedMeeting.summary!.translatedKeyPoints?.length > 0
                      const keyPoints = hasTranslation
                        ? selectedMeeting.summary!.translatedKeyPoints
                        : selectedMeeting.summary!.keyPoints
                      const actionItems = hasTranslation
                        ? selectedMeeting.summary!.translatedActionItems
                        : selectedMeeting.summary!.actionItems
                      return (
                        <>
                          {keyPoints.length > 0 && (
                            <div>
                              <p className="text-xs text-muted-foreground mb-1">
                                {t('archive.summary.keyPoints')}
                              </p>
                              <ul className="text-sm space-y-1">
                                {keyPoints.map((point, i) => (
                                  <li key={i} className="flex items-start gap-2">
                                    <span className="text-primary mt-0.5">•</span>
                                    <span>{point}</span>
                                  </li>
                                ))}
                              </ul>
                            </div>
                          )}
                          {actionItems.length > 0 && (
                            <div>
                              <p className="text-xs text-muted-foreground mb-1">
                                {t('archive.summary.actionItems')}
                              </p>
                              <ul className="text-sm space-y-1">
                                {actionItems.map((item, i) => (
                                  <li key={i} className="flex items-start gap-2">
                                    <span className="text-yellow-500 mt-0.5">□</span>
                                    <span>{item}</span>
                                  </li>
                                ))}
                              </ul>
                            </div>
                          )}
                        </>
                      )
                    })()}
                  </div>
                </>
              ) : (
                <div className="px-6 py-4">
                  <button
                    onClick={handleGenerateSummary}
                    disabled={
                      generatingSummary || selectedMeeting.entries.length === 0
                    }
                    className={cn(
                      'px-4 py-2 rounded-lg text-sm font-medium',
                      'bg-primary text-primary-foreground hover:bg-primary/90',
                      'disabled:opacity-50 disabled:cursor-not-allowed',
                      'transition-colors'
                    )}
                  >
                    {generatingSummary && (
                      <span className="flex items-center gap-2">
                        <Loader2 size={14} className="animate-spin" />
                        {t('archive.summary.generating')}
                      </span>
                    )}
                    {!generatingSummary && t('archive.summary.generate')}
                  </button>
                  {summaryError && (
                    <div className="mt-3 rounded-md border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-600 dark:text-red-400 break-all">
                      {summaryError}
                    </div>
                  )}
                </div>
              )}
            </div>
          </>
        ) : (
          <div className="flex-1 flex items-center justify-center text-muted-foreground">
            {batchMode && <p>{t('archive.batchModeHint')}</p>}
            {!batchMode && <p>{t('archive.meetingDetail.selectPrompt')}</p>}
          </div>
        )}
      </div>
    </div>
  )
}

/// Compact audio player for meeting recordings.
function AudioPlayer({ filePath }: { filePath: string }) {
  const audioRef = useRef<HTMLAudioElement>(null)
  const [playing, setPlaying] = useState(false)
  const [currentTime, setCurrentTime] = useState(0)
  const [duration, setDuration] = useState(0)
  const { t } = useTranslation()

  const audioSrc = convertFileSrc(filePath)

  // Reset state when filePath changes (different meeting selected)
  useEffect(() => {
    setPlaying(false)
    setCurrentTime(0)
    setDuration(0)
  }, [filePath])

  function togglePlay() {
    const audio = audioRef.current
    if (!audio) return
    if (playing) {
      audio.pause()
    } else {
      audio.play()
    }
  }

  function handleSeek(e: React.ChangeEvent<HTMLInputElement>) {
    const audio = audioRef.current
    if (!audio) return
    const time = Number(e.target.value)
    audio.currentTime = time
    setCurrentTime(time)
  }

  function formatTime(seconds: number): string {
    const m = Math.floor(seconds / 60)
    const s = Math.floor(seconds % 60)
    return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`
  }

  return (
    <div className="flex items-center gap-3 px-4 py-2.5 bg-muted/50 rounded-lg">
      <audio
        ref={audioRef}
        src={audioSrc}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => setPlaying(false)}
        onTimeUpdate={() => setCurrentTime(audioRef.current?.currentTime || 0)}
        onLoadedMetadata={() => setDuration(audioRef.current?.duration || 0)}
      />
      <Volume2 size={16} className="text-muted-foreground shrink-0" />
      <button
        onClick={togglePlay}
        className="p-1.5 rounded-full bg-primary text-primary-foreground hover:bg-primary/90 transition-colors shrink-0"
        title={playing ? t('archive.audio.pause') : t('archive.audio.play')}
      >
        {playing && <Pause size={14} />}
        {!playing && <Play size={14} className="ml-0.5" />}
      </button>
      <span className="text-xs text-muted-foreground tabular-nums w-12 text-right shrink-0">
        {formatTime(currentTime)}
      </span>
      <input
        type="range"
        min={0}
        max={duration || 0}
        step={0.1}
        value={currentTime}
        onChange={handleSeek}
        className="flex-1 h-1 accent-primary cursor-pointer"
      />
      <span className="text-xs text-muted-foreground tabular-nums w-12 shrink-0">
        {formatTime(duration)}
      </span>
    </div>
  )
}

function formatTimestamp(ms: number): string {
  const totalSeconds = Math.floor(Number(ms) / 1000)
  const hours = Math.floor(totalSeconds / 3600)
  const minutes = Math.floor((totalSeconds % 3600) / 60)
  const seconds = totalSeconds % 60
  if (hours > 0) {
    return `${hours.toString().padStart(2, '0')}:${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}`
  }
  return `${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}`
}
