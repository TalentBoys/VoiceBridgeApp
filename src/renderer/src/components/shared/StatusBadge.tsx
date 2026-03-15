import { cn } from '../../lib/utils'

interface StatusBadgeProps {
  status: 'connected' | 'connecting' | 'disconnected' | 'error' | 'recording' | 'paused'
  label?: string
}

const statusConfig: Record<StatusBadgeProps['status'], { color: string; label: string }> = {
  connected: { color: 'bg-green-500', label: '已连接' },
  connecting: { color: 'bg-yellow-500 animate-pulse', label: '连接中...' },
  disconnected: { color: 'bg-gray-400', label: '未连接' },
  error: { color: 'bg-red-500', label: '错误' },
  recording: { color: 'bg-red-500 animate-pulse', label: '录制中' },
  paused: { color: 'bg-yellow-500', label: '已暂停' }
}

export function StatusBadge({ status, label }: StatusBadgeProps) {
  const config = statusConfig[status]

  return (
    <div className="flex items-center gap-2">
      <span className={cn('w-2 h-2 rounded-full', config.color)} />
      <span className="text-xs text-muted-foreground">{label || config.label}</span>
    </div>
  )
}
