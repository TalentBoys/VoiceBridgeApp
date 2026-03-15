import { useEffect } from 'react'
import { MainLayout } from './components/layout/MainLayout'
import { useSettingsStore } from './stores/settingsStore'

function App() {
  const { loadSettings, settings, loaded } = useSettingsStore()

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

  return <MainLayout />
}

export default App
