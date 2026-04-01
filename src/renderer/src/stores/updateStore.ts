import { create } from 'zustand'

export type UpdateStatus = 'idle' | 'checking' | 'available' | 'downloading' | 'ready' | 'error'

interface UpdateState {
  status: UpdateStatus
  version: string | null
  notes: string | null
  progress: number
  error: string | null
  dialogOpen: boolean
  setStatus: (status: UpdateStatus) => void
  setUpdateInfo: (version: string, notes: string | null) => void
  setProgress: (progress: number) => void
  setError: (error: string | null) => void
  setDialogOpen: (open: boolean) => void
  reset: () => void
}

export const useUpdateStore = create<UpdateState>((set) => ({
  status: 'idle',
  version: null,
  notes: null,
  progress: 0,
  error: null,
  dialogOpen: false,
  setStatus: (status) => set({ status }),
  setUpdateInfo: (version, notes) => set({ version, notes, status: 'available' }),
  setProgress: (progress) => set({ progress }),
  setError: (error) => set({ error, status: 'error' }),
  setDialogOpen: (dialogOpen) => set({ dialogOpen }),
  reset: () => set({ status: 'idle', version: null, notes: null, progress: 0, error: null, dialogOpen: false })
}))
