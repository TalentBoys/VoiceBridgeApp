import { useEffect } from 'react'
import { MainLayout } from './components/layout/MainLayout'
import { useSettingsStore } from './stores/settingsStore'
import { useUpdateStore } from './stores/updateStore'
import { useUpdater } from './hooks/useUpdater'
import { UpdateDialog } from './components/ui/update-dialog'

function App() {
  const { loadSettings, settings, loaded } = useSettingsStore()
  const { status, version, notes, progress, dialogOpen, setDialogOpen } = useUpdateStore()
  const { checkForUpdate, downloadAndInstall } = useUpdater()

  // Load settings on mount
  useEffect(() => {
    loadSettings()
  }, [loadSettings])

  // Apply theme
  useEffect(() => {
    if (!loaded) return

    const root = document.documentElement

    if (settings.theme === 'dark') {
      root.classList.add('dark')
    } else if (settings.theme === 'light') {
      root.classList.remove('dark')
    } else {
      // System theme
      const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches
      if (prefersDark) {
        root.classList.add('dark')
      } else {
        root.classList.remove('dark')
      }
    }
  }, [settings.theme, loaded])

  // Check for updates after settings loaded
  useEffect(() => {
    if (!loaded) return
    const timer = setTimeout(() => {
      checkForUpdate()
    }, 3000)
    return () => clearTimeout(timer)
  }, [loaded, checkForUpdate])

  return (
    <>
      <MainLayout />
      <UpdateDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        version={version}
        notes={notes}
        status={status}
        progress={progress}
        onUpdate={downloadAndInstall}
      />
    </>
  )
}

export default App
