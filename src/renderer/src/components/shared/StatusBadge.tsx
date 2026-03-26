import { cn } from '../../lib/utils'
import { useTranslation } from '../../i18n'

interface StatusBadgeProps {
  status: 'connected' | 'connecting' | 'disconnected' | 'error' | 'recording' | 'paused' | 'ending'
  label?: string
}

const statusColors: Record<StatusBadgeProps['status'], string> = {
  connected: 'bg-green-500',
  connecting: 'bg-yellow-500 animate-pulse',
  disconnected: 'bg-gray-400',
  error: 'bg-red-500',
  recording: 'bg-red-500 animate-pulse',
  paused: 'bg-yellow-500',
  ending: 'bg-orange-500 animate-pulse'
}

export function StatusBadge({ status, label }: StatusBadgeProps) {
  const { t } = useTranslation()
  const color = statusColors[status]
  const defaultLabel = t(`common.status.${status}`)

  return (
    <div className="flex items-center gap-2">
      <span className={cn('w-2 h-2 rounded-full', color)} />
      <span className="text-xs text-muted-foreground">{label || defaultLabel}</span>
    </div>
  )
}
