import { cn } from '../../lib/utils'

interface AudioLevelMeterProps {
  level: number // 0-1
  className?: string
  bars?: number
  threshold?: number // noise gate threshold (same 0-1 scale as level)
}

export function AudioLevelMeter({ level, className, bars = 20, threshold }: AudioLevelMeterProps) {
  // Normalize level to 0-1 with a log scale for better visual representation
  const normalizedLevel = Math.min(1, level * 5)
  const activeBars = Math.round(normalizedLevel * bars)

  // Calculate threshold position on the same scale
  const normalizedThreshold = threshold != null ? Math.min(1, threshold * 5) : null
  const thresholdBar = normalizedThreshold != null ? Math.round(normalizedThreshold * bars) : null

  return (
    <div className={cn('relative flex items-end gap-0.5 h-6', className)}>
      {Array.from({ length: bars }).map((_, i) => {
        const isActive = i < activeBars
        const height = ((i + 1) / bars) * 100

        let barColor = 'bg-green-500'
        if (i > bars * 0.8) {
          barColor = 'bg-red-500'
        } else if (i > bars * 0.6) {
          barColor = 'bg-yellow-500'
        }

        return (
          <div
            key={i}
            className={cn(
              'audio-bar w-1 rounded-t-sm transition-all',
              isActive ? barColor : 'bg-muted'
            )}
            style={{ height: `${height}%`, opacity: isActive ? 1 : 0.3 }}
          />
        )
      })}
      {/* Threshold marker: small triangle below the bars */}
      {thresholdBar != null && thresholdBar > 0 && (
        <div
          className="absolute -bottom-2.5 flex flex-col items-center pointer-events-none"
          style={{
            // Each bar is 4px (w-1) + 2px gap (gap-0.5), offset to center on the bar
            left: `${(thresholdBar - 1) * 6 + 2}px`
          }}
        >
          <div
            className="w-0 h-0"
            style={{
              borderLeft: '3px solid transparent',
              borderRight: '3px solid transparent',
              borderBottom: '4px solid hsl(var(--primary))'
            }}
          />
        </div>
      )}
    </div>
  )
}
