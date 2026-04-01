import {
  Languages,
  FileAudio,
  Archive,
  Settings,
  Info,
  type LucideIcon
} from 'lucide-react'
import { useAppStore } from '../../stores/appStore'
import { useMeetingStore } from '../../stores/meetingStore'
import { useUpdateStore } from '../../stores/updateStore'
import { useTranslation } from '../../i18n'
import type { PageId } from '../../types'
import { cn } from '../../lib/utils'

interface NavItemConfig {
  id: PageId
  labelKey: string
  icon: LucideIcon
}

const navItems: NavItemConfig[] = [
  { id: 'meeting', labelKey: 'common.nav.meeting', icon: Languages },
  { id: 'transcribe', labelKey: 'common.nav.learning', icon: FileAudio },
  { id: 'archive', labelKey: 'common.nav.archive', icon: Archive },
  { id: 'settings', labelKey: 'common.nav.settings', icon: Settings },
  { id: 'about', labelKey: 'common.nav.about', icon: Info }
]

export function Sidebar() {
  const { currentPage, setCurrentPage, sidebarCollapsed } = useAppStore()
  const isMeetingActive = useMeetingStore((s) => s.currentMeeting !== null)
  const { status: updateStatus, setDialogOpen } = useUpdateStore()
  const updateAvailable = updateStatus === 'available'
  const { t } = useTranslation()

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
          // Disable non-meeting tabs during active meeting (except about)
          const isDisabled = isMeetingActive && item.id !== 'meeting' && item.id !== 'about'

          return (
            <button
              key={item.id}
              onClick={() => {
                if (!isDisabled) {
                  setCurrentPage(item.id)
                }
              }}
              title={isDisabled ? t('common.meetingInProgress') : undefined}
              className={cn(
                'no-drag w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm',
                'transition-colors duration-150',
                isDisabled && 'opacity-40 cursor-not-allowed',
                !isDisabled && isActive && 'bg-primary/10 text-primary font-medium',
                !isDisabled && !isActive && 'text-muted-foreground hover:bg-muted hover:text-foreground'
              )}
            >
              <Icon size={20} />
              {!sidebarCollapsed && <span>{t(item.labelKey)}</span>}
            </button>
          )
        })}
      </nav>

      {/* Meeting active indicator */}
      {isMeetingActive && (
        <div className="px-3 pb-2">
          <div className="flex items-center gap-2 px-2 py-1.5 rounded-lg bg-red-500/10">
            <span className="w-2 h-2 rounded-full bg-red-500 animate-pulse" />
            {!sidebarCollapsed && (
              <span className="text-xs text-red-500 font-medium">
                {t('common.meetingInProgress')}
              </span>
            )}
          </div>
        </div>
      )}

      {/* Authors & Version */}
      <div className="px-3 pb-3 pt-1">
        {!sidebarCollapsed && (
          <div className="flex flex-col items-center gap-1.5 mb-1">
            <div className="flex items-center gap-1.5 text-[10px] text-muted-foreground">
              <span>darry.chen</span>
              <span className="text-muted-foreground/50">&</span>
              <span>kris.jin</span>
            </div>
            <span className="text-[9px] text-muted-foreground/50">@sap.com</span>
          </div>
        )}
        <div className="text-center">
          <button
            onClick={() => updateAvailable && setDialogOpen(true)}
            className={cn(
              "text-[10px] text-muted-foreground/60",
              updateAvailable && "text-emerald-500 cursor-pointer hover:text-emerald-400"
            )}
          >
            v{__APP_VERSION__}
            {updateAvailable && (
              <span className="ml-1 inline-block w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
            )}
          </button>
        </div>
      </div>
    </div>
  )
}
