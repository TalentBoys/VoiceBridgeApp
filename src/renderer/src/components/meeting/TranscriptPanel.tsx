import { useEffect, useRef } from 'react'
import type { TranscriptEntry } from '../../types'
import { useTranslation } from '../../i18n'
import { cn } from '../../lib/utils'

interface TranscriptPanelProps {
  entries: TranscriptEntry[]
  currentTranslation: string
  translatingEntryId: string
  showSourceTag?: boolean
  title?: string
  colorAccent?: 'blue' | 'green'
}

export function TranscriptPanel({
  entries,
  currentTranslation,
  translatingEntryId,
  showSourceTag = false,
  title,
  colorAccent,
}: TranscriptPanelProps) {
  const scrollRef = useRef<HTMLDivElement>(null)
  const { t } = useTranslation()

  // Auto-scroll to bottom when new entries arrive
  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight
    }
  }, [entries, currentTranslation])

  if (entries.length === 0 && !currentTranslation) {
    return (
      <div className="flex-1 flex flex-col">
        {title && (
          <div className={cn(
            'px-4 py-2 text-xs font-semibold border-b flex items-center gap-2',
            colorAccent === 'blue' && 'text-blue-600 dark:text-blue-400 border-blue-200 dark:border-blue-800/50',
            colorAccent === 'green' && 'text-green-600 dark:text-green-400 border-green-200 dark:border-green-800/50',
            !colorAccent && 'text-muted-foreground border-border'
          )}>
            {colorAccent && (
              <span className={cn(
                'w-2 h-2 rounded-full',
                colorAccent === 'blue' && 'bg-blue-500',
                colorAccent === 'green' && 'bg-green-500'
              )} />
            )}
            {title}
          </div>
        )}
        <div className="flex-1 flex items-center justify-center text-muted-foreground">
          <div className="text-center">
            <p className="text-lg">{t('meeting.transcript.waiting')}</p>
            <p className="text-sm mt-2">{t('meeting.transcript.startPrompt')}</p>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="flex-1 flex flex-col min-h-0">
      {title && (
        <div className={cn(
          'px-4 py-2 text-xs font-semibold border-b flex items-center gap-2 shrink-0',
          colorAccent === 'blue' && 'text-blue-600 dark:text-blue-400 border-blue-200 dark:border-blue-800/50',
          colorAccent === 'green' && 'text-green-600 dark:text-green-400 border-green-200 dark:border-green-800/50',
          !colorAccent && 'text-muted-foreground border-border'
        )}>
          {colorAccent && (
            <span className={cn(
              'w-2 h-2 rounded-full',
              colorAccent === 'blue' && 'bg-blue-500',
              colorAccent === 'green' && 'bg-green-500'
            )} />
          )}
          {title}
        </div>
      )}
      <div ref={scrollRef} className="flex-1 overflow-y-auto p-4 space-y-4">
        {entries.map((entry) => (
          <div key={entry.id} className="space-y-1">
            {/* Timestamp + source tag */}
            <div className="flex items-center gap-2">
              <span className="text-[10px] text-muted-foreground">
                {formatTimestamp(entry.timestamp)}
              </span>
              {showSourceTag && entry.source && (
                <span className={cn(
                  'text-[9px] px-1.5 py-0.5 rounded font-medium',
                  entry.source === 'meeting'
                    ? 'bg-blue-500/10 text-blue-600 dark:text-blue-400'
                    : 'bg-green-500/10 text-green-600 dark:text-green-400'
                )}>
                  {entry.source === 'meeting' ? t('meeting.meetingTag') : t('meeting.interpTag')}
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
    </div>
  )
}

function formatTimestamp(ms: number): string {
  const totalSeconds = Math.floor(ms / 1000)
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  return `${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}`
}
