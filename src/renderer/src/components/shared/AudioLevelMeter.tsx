import { cn } from '../../lib/utils'

interface AudioLevelMeterProps {
  level: number // 0-1
  className?: string
  bars?: number
}

export function AudioLevelMeter({ level, className, bars = 20 }: AudioLevelMeterProps) {
  // Normalize level to 0-1 with a log scale for better visual representation
  const normalizedLevel = Math.min(1, level * 5)
  const activeBars = Math.round(normalizedLevel * bars)

  return (
    <div className={cn('flex items-end gap-0.5 h-6', className)}>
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
    </div>
  )
}
