import { useState, useCallback, useRef } from 'react'
import { createPortal } from 'react-dom'
import { CheckCircle } from 'lucide-react'

interface ToastState {
  message: string
  visible: boolean
  leaving: boolean
}

export function useToast() {
  const [toast, setToast] = useState<ToastState | null>(null)
  const timerRef = useRef<ReturnType<typeof setTimeout>>(undefined)

  const showToast = useCallback((message: string, duration = 3000) => {
    if (timerRef.current) clearTimeout(timerRef.current)

    setToast({ message, visible: true, leaving: false })

    timerRef.current = setTimeout(() => {
      setToast((prev) => (prev ? { ...prev, leaving: true } : null))
      // Remove after fade-out animation
      setTimeout(() => setToast(null), 300)
    }, duration)
  }, [])

  const ToastContainer = toast
    ? createPortal(
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 pointer-events-none">
          <div
            className={`flex items-center gap-2 px-4 py-2.5 rounded-lg border border-border
              bg-card text-card-foreground shadow-lg text-sm
              ${toast.leaving ? 'toast-fade-out' : 'toast-slide-up'}`}
          >
            <CheckCircle size={16} className="text-emerald-500 shrink-0" />
            <span>{toast.message}</span>
          </div>
        </div>,
        document.body
      )
    : null

  return { showToast, ToastContainer }
}
