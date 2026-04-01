import { useCallback, useRef } from 'react'
import { useUpdateStore } from '../stores/updateStore'
import type { Update } from '@tauri-apps/plugin-updater'

export function useUpdater() {
  const store = useUpdateStore()
  const updateRef = useRef<Update | null>(null)
  const checkingRef = useRef(false)

  const checkForUpdate = useCallback(async () => {
    if (checkingRef.current) return
    checkingRef.current = true
    store.setStatus('checking')

    try {
      const { check } = await import('@tauri-apps/plugin-updater')
      const update = await check()

      if (update) {
        updateRef.current = update
        store.setUpdateInfo(update.version, update.body ?? null)
        store.setDialogOpen(true)
      } else {
        store.setStatus('idle')
      }
    } catch (err) {
      console.warn('[updater] Check failed:', err)
      store.setStatus('idle')
    } finally {
      checkingRef.current = false
    }
  }, [store])

  const downloadAndInstall = useCallback(async () => {
    const update = updateRef.current
    if (!update) return

    store.setStatus('downloading')
    store.setProgress(0)

    let downloaded = 0
    let contentLength = 0

    try {
      await update.downloadAndInstall((event) => {
        if (event.event === 'Started') {
          downloaded = 0
          contentLength = event.data.contentLength ?? 0
        } else if (event.event === 'Progress') {
          downloaded += event.data.chunkLength
          if (contentLength > 0) {
            store.setProgress(Math.round((downloaded / contentLength) * 100))
          }
        } else if (event.event === 'Finished') {
          store.setProgress(100)
        }
      })

      store.setStatus('ready')

      const { relaunch } = await import('@tauri-apps/plugin-process')
      await relaunch()
    } catch (err) {
      console.error('[updater] Download/install failed:', err)
      store.setError(String(err))
    }
  }, [store])

  return { checkForUpdate, downloadAndInstall }
}
