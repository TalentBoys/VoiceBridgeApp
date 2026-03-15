import { cn } from '../../lib/utils'

interface TitleBarProps {
  title?: string
}

export function TitleBar({ title = 'VoiceBridge' }: TitleBarProps) {
  return (
    <div
      className="drag-region h-12 flex items-center px-20 border-b border-border bg-background/80 backdrop-blur-sm"
      data-tauri-drag-region
    >
      <span className="text-sm font-medium text-muted-foreground">{title}</span>
    </div>
  )
}
