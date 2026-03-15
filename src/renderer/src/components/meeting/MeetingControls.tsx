import { Play, Pause, Square, Mic } from 'lucide-react'
import { cn } from '../../lib/utils'
import { StatusBadge } from '../shared/StatusBadge'
import { AudioLevelMeter } from '../shared/AudioLevelMeter'
import { formatDuration } from '../../lib/utils'

interface MeetingControlsProps {
  isRecording: boolean
  isPaused: boolean
  sessionState: 'disconnected' | 'connecting' | 'connected' | 'error'
  audioLevel: number
  duration: number
  onStart: () => void
  onStop: () => void
  onPause: () => void
  onResume: () => void
}

export function MeetingControls({
  isRecording,
  isPaused,
  sessionState,
  audioLevel,
  duration,
  onStart,
  onStop,
  onPause,
  onResume
}: MeetingControlsProps) {
  return (
    <div className="border-t border-border bg-muted/30 px-6 py-4">
      <div className="flex items-center justify-between">
        {/* Left: Status and audio level */}
        <div className="flex items-center gap-4">
          <StatusBadge
            status={isRecording ? (isPaused ? 'paused' : 'recording') : sessionState}
          />
          {isRecording && <AudioLevelMeter level={audioLevel} bars={15} />}
          {isRecording && (
            <span className="text-sm font-mono text-muted-foreground">
              {formatDuration(duration)}
            </span>
          )}
        </div>

        {/* Right: Controls */}
        <div className="flex items-center gap-3">
          {!isRecording ? (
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
              开始会议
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
                onClick={onStop}
                className={cn(
                  'flex items-center gap-2 px-5 py-2.5 rounded-full',
                  'bg-destructive text-destructive-foreground',
                  'hover:bg-destructive/90 transition-colors',
                  'text-sm font-medium'
                )}
              >
                <Square size={14} />
                结束会议
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  )
}
