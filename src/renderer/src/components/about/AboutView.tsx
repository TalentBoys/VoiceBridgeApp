import { RefreshCw, CheckCircle, AlertCircle } from 'lucide-react'
import { useTranslation } from '../../i18n'
import { useUpdateStore } from '../../stores/updateStore'
import { useUpdater } from '../../hooks/useUpdater'
import { cn } from '../../lib/utils'

export function AboutView() {
  const { t } = useTranslation()
  const { status } = useUpdateStore()
  const { checkForUpdate } = useUpdater()

  const isChecking = status === 'checking'

  return (
    <div className="h-full flex items-center justify-center p-8">
      <div className="flex flex-col items-center gap-6 max-w-sm">
        {/* App name & version */}
        <div className="flex flex-col items-center gap-2">
          <h1 className="text-2xl font-bold text-foreground">VoiceBridge</h1>
          <span className="text-sm text-muted-foreground">v{__APP_VERSION__}</span>
        </div>

        {/* Check for update */}
        <div className="flex flex-col items-center gap-3">
          <button
            onClick={checkForUpdate}
            disabled={isChecking}
            className={cn(
              "flex items-center gap-2 px-5 py-2.5 rounded-lg text-sm font-medium transition-colors",
              "bg-primary text-primary-foreground hover:opacity-90 disabled:opacity-60"
            )}
          >
            <RefreshCw size={16} className={cn(isChecking && "animate-spin")} />
            {isChecking ? t('common.update.checking') : t('common.update.checkForUpdate')}
          </button>

          {/* Status message */}
          {status === 'idle' && (
            <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <CheckCircle size={14} className="text-emerald-500" />
              {t('common.update.upToDate')}
            </div>
          )}
          {status === 'error' && (
            <div className="flex items-center gap-1.5 text-xs text-red-500">
              <AlertCircle size={14} />
              {t('common.update.checkFailed')}
            </div>
          )}
        </div>

        {/* Authors */}
        <div className="flex flex-col items-center gap-1 pt-4 border-t border-border w-full">
          <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <span>darry.chen</span>
            <span className="text-muted-foreground/50">&</span>
            <span>kris.jin</span>
          </div>
          <span className="text-[10px] text-muted-foreground/50">@sap.com</span>
        </div>
      </div>
    </div>
  )
}
