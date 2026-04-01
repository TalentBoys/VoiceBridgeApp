import { useEffect, useCallback } from 'react'
import { createPortal } from 'react-dom'
import { ArrowDownCircle } from 'lucide-react'
import { useTranslation } from '../../i18n'
import type { UpdateStatus } from '../../stores/updateStore'

interface UpdateDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  version: string | null
  notes: string | null
  status: UpdateStatus
  progress: number
  onUpdate: () => void
}

export function UpdateDialog({
  open,
  onOpenChange,
  version,
  notes,
  status,
  progress,
  onUpdate
}: UpdateDialogProps) {
  const { t } = useTranslation()
  const isDownloading = status === 'downloading'
  const isReady = status === 'ready'
  const isBusy = isDownloading || isReady

  const handleKeyDown = useCallback((e: KeyboardEvent) => {
    if (e.key === 'Escape' && !isBusy) {
      onOpenChange(false)
    }
  }, [onOpenChange, isBusy])

  useEffect(() => {
    if (open) {
      document.addEventListener('keydown', handleKeyDown)
      return () => document.removeEventListener('keydown', handleKeyDown)
    }
  }, [open, handleKeyDown])

  if (!open) return null

  const getButtonText = () => {
    if (isReady) return t('common.update.restarting')
    if (isDownloading) return t('common.update.downloading', { progress })
    return t('common.update.updateNow')
  }

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center">
      {/* Backdrop */}
      <div
        className="dialog-overlay fixed inset-0 bg-black/50"
        onClick={() => !isBusy && onOpenChange(false)}
      />
      {/* Dialog */}
      <div className="dialog-content relative z-10 bg-background border border-border rounded-lg p-6 shadow-lg max-w-md w-full mx-4">
        {/* Header */}
        <div className="flex items-center gap-3 mb-4">
          <div className="flex items-center justify-center w-10 h-10 rounded-full bg-primary/10">
            <ArrowDownCircle className="w-5 h-5 text-primary" />
          </div>
          <div>
            <h2 className="text-lg font-semibold">{t('common.update.title')}</h2>
            <p className="text-sm text-muted-foreground">
              {t('common.update.newVersion', { version: version ?? '' })}
            </p>
          </div>
        </div>

        {/* Release notes */}
        {notes && (
          <div className="mb-4">
            <h3 className="text-xs font-medium text-muted-foreground mb-1.5">
              {t('common.update.releaseNotes')}
            </h3>
            <div className="max-h-40 overflow-y-auto rounded-md bg-muted/50 p-3 text-sm text-foreground whitespace-pre-wrap">
              {notes}
            </div>
          </div>
        )}

        {/* Progress bar */}
        {isDownloading && (
          <div className="mb-4">
            <div className="h-2 rounded-full bg-muted overflow-hidden">
              <div
                className="h-full bg-primary rounded-full transition-all duration-300"
                style={{ width: `${progress}%` }}
              />
            </div>
          </div>
        )}

        {/* Buttons */}
        <div className="flex justify-end gap-3">
          <button
            className="px-4 py-2 border border-border rounded-md text-sm font-medium hover:bg-accent transition-colors disabled:opacity-40"
            onClick={() => onOpenChange(false)}
            disabled={isBusy}
          >
            {t('common.update.later')}
          </button>
          <button
            className="px-4 py-2 rounded-md text-sm font-medium bg-primary text-primary-foreground hover:opacity-90 transition-colors disabled:opacity-60"
            onClick={onUpdate}
            disabled={isBusy}
          >
            {getButtonText()}
          </button>
        </div>
      </div>
    </div>,
    document.body
  )
}
