import {
  Languages,
  GraduationCap,
  Archive,
  Settings,
  type LucideIcon
} from 'lucide-react'
import { useAppStore } from '../../stores/appStore'
import type { PageId } from '../../types'
import { cn } from '../../lib/utils'

interface NavItemConfig {
  id: PageId
  label: string
  icon: LucideIcon
}

const navItems: NavItemConfig[] = [
  { id: 'meeting', label: '会议翻译', icon: Languages },
  { id: 'learning', label: '语言学习', icon: GraduationCap },
  { id: 'archive', label: '会议记录', icon: Archive },
  { id: 'settings', label: '设置', icon: Settings }
]

export function Sidebar() {
  const { currentPage, setCurrentPage, sidebarCollapsed } = useAppStore()

  return (
    <div
      className={cn(
        'flex flex-col border-r border-border bg-muted/30 transition-all duration-200',
        sidebarCollapsed ? 'w-16' : 'w-52'
      )}
    >
      {/* Logo area — extra top padding for macOS traffic lights in Overlay titlebar */}
      <div className="drag-region h-12 flex items-center justify-center border-b border-border pt-1 pl-16">
        {!sidebarCollapsed && (
          <span className="text-sm font-bold text-primary">VoiceBridge</span>
        )}
        {sidebarCollapsed && (
          <span className="text-lg font-bold text-primary">VB</span>
        )}
      </div>

      {/* Navigation */}
      <nav className="flex-1 py-4 px-2 space-y-1">
        {navItems.map((item) => {
          const Icon = item.icon
          const isActive = currentPage === item.id

          return (
            <button
              key={item.id}
              onClick={() => setCurrentPage(item.id)}
              className={cn(
                'no-drag w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm',
                'transition-colors duration-150',
                isActive
                  ? 'bg-primary/10 text-primary font-medium'
                  : 'text-muted-foreground hover:bg-muted hover:text-foreground'
              )}
            >
              <Icon size={20} />
              {!sidebarCollapsed && <span>{item.label}</span>}
            </button>
          )
        })}
      </nav>

      {/* Version info */}
      <div className="p-3 text-center">
        <span className="text-[10px] text-muted-foreground">v1.0.0</span>
      </div>
    </div>
  )
}
