import { useEffect, useRef } from 'react'
import type { TranscriptEntry } from '../../types'

// Color palette for speaker badges
const SPEAKER_COLORS = [
  'bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300',
  'bg-green-100 text-green-700 dark:bg-green-900/40 dark:text-green-300',
  'bg-purple-100 text-purple-700 dark:bg-purple-900/40 dark:text-purple-300',
  'bg-orange-100 text-orange-700 dark:bg-orange-900/40 dark:text-orange-300',
  'bg-pink-100 text-pink-700 dark:bg-pink-900/40 dark:text-pink-300',
  'bg-teal-100 text-teal-700 dark:bg-teal-900/40 dark:text-teal-300',
]

// Get a consistent color class for a speaker label
function getSpeakerColor(label: string): string {
  // Extract the numeric part from e.g. "S1" -> 1
  const num = parseInt(label.replace(/\D/g, ''), 10)
  if (isNaN(num)) return SPEAKER_COLORS[0]
  return SPEAKER_COLORS[(num - 1) % SPEAKER_COLORS.length]
}

// Format speaker label for display: "S1" -> "Speaker 1"
function formatSpeakerLabel(label: string, speakerMap?: Record<string, string>): string {
  if (speakerMap && speakerMap[label]) {
    return speakerMap[label]
  }
  const num = label.replace(/\D/g, '')
  return `Speaker ${num}`
}

interface TranscriptPanelProps {
  entries: TranscriptEntry[]
  currentTranslation: string
  translatingEntryId: string
  speakerMap?: Record<string, string>
}

export function TranscriptPanel({
  entries,
  currentTranslation,
  translatingEntryId,
  speakerMap
}: TranscriptPanelProps) {
  const scrollRef = useRef<HTMLDivElement>(null)

  // Auto-scroll to bottom when new entries arrive
  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight
    }
  }, [entries, currentTranslation])

  if (entries.length === 0 && !currentTranslation) {
    return (
      <div className="flex-1 flex items-center justify-center text-muted-foreground">
        <div className="text-center">
          <p className="text-lg">等待语音输入...</p>
          <p className="text-sm mt-2">开始会议后，实时翻译将显示在这里</p>
        </div>
      </div>
    )
  }

  return (
    <div ref={scrollRef} className="flex-1 overflow-y-auto p-4 space-y-4">
      {entries.map((entry) => (
        <div key={entry.id} className="space-y-1">
          {/* Timestamp + Speaker badge */}
          <div className="flex items-center gap-2">
            <div className="text-[10px] text-muted-foreground">
              {formatTimestamp(entry.timestamp)}
            </div>
            {entry.speakerLabel && (
              <span className={`text-[10px] font-medium px-1.5 py-0.5 rounded ${getSpeakerColor(entry.speakerLabel)}`}>
                {formatSpeakerLabel(entry.speakerLabel, speakerMap)}
              </span>
            )}
          </div>

          {/* Original text */}
          <div className="text-sm text-foreground/80 leading-relaxed">
            {entry.originalText}
          </div>

          {/* Finalized translated text */}
          {entry.translatedText && (
            <div className="text-base font-medium text-primary leading-relaxed">
              {entry.translatedText}
            </div>
          )}

          {/* Show streaming translation for the entry currently being translated */}
          {!entry.translatedText && entry.id === translatingEntryId && currentTranslation && (
            <div className="text-base font-medium text-primary/70 leading-relaxed">
              {currentTranslation}
              <span className="inline-block w-1 h-4 bg-primary/50 animate-pulse ml-0.5" />
            </div>
          )}
        </div>
      ))}
    </div>
  )
}

function formatTimestamp(ms: number): string {
  const totalSeconds = Math.floor(ms / 1000)
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  return `${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}`
}
