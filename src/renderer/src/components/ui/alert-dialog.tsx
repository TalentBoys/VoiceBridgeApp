import { useEffect, useCallback } from 'react'
import { createPortal } from 'react-dom'

interface AlertDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  description: string
  cancelLabel: string
  confirmLabel: string
  onConfirm: () => void
  variant?: 'default' | 'destructive'
}

export function AlertDialog({
  open,
  onOpenChange,
  title,
  description,
  cancelLabel,
  confirmLabel,
  onConfirm,
  variant = 'default'
}: AlertDialogProps) {
  // ESC key handler
  const handleKeyDown = useCallback((e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      onOpenChange(false)
    }
  }, [onOpenChange])

  useEffect(() => {
    if (open) {
      document.addEventListener('keydown', handleKeyDown)
      return () => document.removeEventListener('keydown', handleKeyDown)
    }
  }, [open, handleKeyDown])

  if (!open) return null

  // Determine confirm button styles based on variant
  let confirmClassName = 'px-4 py-2 rounded-md text-sm font-medium transition-colors '
  if (variant === 'destructive') {
    confirmClassName += 'bg-red-600 text-white hover:bg-red-700'
  } else {
    confirmClassName += 'bg-primary text-primary-foreground hover:opacity-90'
  }

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center">
      {/* Backdrop */}
      <div
        className="dialog-overlay fixed inset-0 bg-black/50"
        onClick={() => onOpenChange(false)}
      />
      {/* Dialog */}
      <div className="dialog-content relative z-10 bg-background border border-border rounded-lg p-6 shadow-lg max-w-md w-full mx-4">
        <h2 className="text-lg font-semibold">{title}</h2>
        <p className="text-sm text-muted-foreground mt-2">{description}</p>
        <div className="flex justify-end gap-3 mt-6">
          <button
            className="px-4 py-2 border border-border rounded-md text-sm font-medium hover:bg-accent transition-colors"
            onClick={() => onOpenChange(false)}
          >
            {cancelLabel}
          </button>
          <button
            className={confirmClassName}
            onClick={() => {
              onConfirm()
              onOpenChange(false)
            }}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>,
    document.body
  )
}
