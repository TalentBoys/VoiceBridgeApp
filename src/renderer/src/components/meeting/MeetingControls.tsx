import { useState } from 'react'
import { Play, Pause, Square, Mic, Loader2 } from 'lucide-react'
import { cn } from '../../lib/utils'
import { StatusBadge } from '../shared/StatusBadge'
import { AudioLevelMeter } from '../shared/AudioLevelMeter'
import { AlertDialog } from '../ui/alert-dialog'
import { formatDuration } from '../../lib/utils'
import { useTranslation } from '../../i18n'

interface MeetingControlsProps {
  isRecording: boolean
  isPaused: boolean
  isEnding: boolean
  sessionState: 'disconnected' | 'connecting' | 'connected' | 'error'
  audioLevel: number
  noiseGateThreshold: number
  duration: number
  onStart: () => void
  onStop: () => void
  onPause: () => void
  onResume: () => void
}

export function MeetingControls({
  isRecording,
  isPaused,
  isEnding,
  sessionState,
  audioLevel,
  noiseGateThreshold,
  duration,
  onStart,
  onStop,
  onPause,
  onResume
}: MeetingControlsProps) {
  const { t } = useTranslation()
  const [showStopDialog, setShowStopDialog] = useState(false)

  return (
    <div className="border-t border-border bg-muted/30 px-6 py-4">
      <div className="flex items-center justify-between">
        {/* Left: Status and audio level */}
        <div className="flex items-center gap-4">
          <StatusBadge
            status={isEnding ? 'ending' : (isRecording ? (sessionState !== 'connected' ? sessionState : (isPaused ? 'paused' : 'recording')) : sessionState)}
          />
          {isRecording && <AudioLevelMeter level={audioLevel} bars={15} threshold={noiseGateThreshold} />}
          {isRecording && (
            <span className="text-sm font-mono text-muted-foreground">
              {formatDuration(duration)}
            </span>
          )}
        </div>

        {/* Right: Controls */}
        <div className="flex items-center gap-3">
          {isEnding ? (
            <button
              disabled
              className={cn(
                'flex items-center gap-2 px-5 py-2.5 rounded-full',
                'bg-muted text-muted-foreground',
                'text-sm font-medium cursor-not-allowed opacity-70'
              )}
            >
              <Loader2 size={14} className="animate-spin" />
              {t('common.status.ending')}...
            </button>
          ) : !isRecording ? (
            <button
              onClick={onStart}
              className={cn(
                'flex items-center gap-2 px-6 py-2.5 rounded-full',
                'bg-primary text-primary-foreground',
                'hover:bg-primary/90 transition-colors',
                'text-sm font-medium'
              )}
            >
              <Mic size={16} />
              {t('meeting.controls.start')}
            </button>
          ) : (
            <>
              {/* Pause / Resume */}
              <button
                onClick={isPaused ? onResume : onPause}
                className={cn(
                  'flex items-center justify-center w-10 h-10 rounded-full',
                  'bg-muted hover:bg-muted/80 transition-colors'
                )}
              >
                {isPaused ? <Play size={18} /> : <Pause size={18} />}
              </button>

              {/* Stop */}
              <button
                onClick={() => setShowStopDialog(true)}
                className={cn(
                  'flex items-center gap-2 px-5 py-2.5 rounded-full',
                  'bg-destructive text-destructive-foreground',
                  'hover:bg-destructive/90 transition-colors',
                  'text-sm font-medium'
                )}
              >
                <Square size={14} />
                {t('meeting.controls.stop')}
              </button>
            </>
          )}
        </div>
      </div>

      {/* Stop confirmation dialog */}
      <AlertDialog
        open={showStopDialog}
        onOpenChange={setShowStopDialog}
        title={t('meeting.stopDialog.title')}
        description={t('meeting.stopDialog.description')}
        cancelLabel={t('common.actions.cancel')}
        confirmLabel={t('meeting.stopDialog.confirm')}
        onConfirm={onStop}
        variant="destructive"
      />
    </div>
  )
}
