import React, { createContext, useContext, useState, useCallback, useEffect } from 'react'
import { useSettingsStore } from '../stores/settingsStore'

// Static imports for all locale JSON files
import zhCNCommon from './locales/zh-CN/common.json'
import zhCNMeeting from './locales/zh-CN/meeting.json'
import zhCNLearning from './locales/zh-CN/learning.json'
import zhCNArchive from './locales/zh-CN/archive.json'
import zhCNSettings from './locales/zh-CN/settings.json'

import enCommon from './locales/en/common.json'
import enMeeting from './locales/en/meeting.json'
import enLearning from './locales/en/learning.json'
import enArchive from './locales/en/archive.json'
import enSettings from './locales/en/settings.json'

import jaCommon from './locales/ja/common.json'
import jaMeeting from './locales/ja/meeting.json'
import jaLearning from './locales/ja/learning.json'
import jaArchive from './locales/ja/archive.json'
import jaSettings from './locales/ja/settings.json'

// Supported locale identifiers
export type Locale = 'zh-CN' | 'en' | 'ja'

// Combined locale data keyed by namespace
type LocaleData = Record<string, Record<string, unknown>>

const locales: Record<Locale, LocaleData> = {
  'zh-CN': {
    common: zhCNCommon,
    meeting: zhCNMeeting,
    learning: zhCNLearning,
    archive: zhCNArchive,
    settings: zhCNSettings,
  },
  en: {
    common: enCommon,
    meeting: enMeeting,
    learning: enLearning,
    archive: enArchive,
    settings: enSettings,
  },
  ja: {
    common: jaCommon,
    meeting: jaMeeting,
    learning: jaLearning,
    archive: jaArchive,
    settings: jaSettings,
  },
}

/**
 * Detect locale from navigator.language, mapping to a supported locale.
 * Falls back to 'zh-CN' if no match is found.
 */
export function detectLocale(): Locale {
  const browserLang = navigator.language || ''
  if (browserLang.startsWith('ja')) {
    return 'ja'
  }
  if (browserLang.startsWith('en')) {
    return 'en'
  }
  // Default to zh-CN for Chinese and all other languages
  return 'zh-CN'
}

/**
 * Resolve a dot-path key against a nested object.
 * e.g. resolve('nav.meeting', { nav: { meeting: 'Meeting' } }) => 'Meeting'
 */
function resolve(path: string, obj: Record<string, unknown>): string | undefined {
  const parts = path.split('.')
  let current: unknown = obj
  for (const part of parts) {
    if (current === null || current === undefined || typeof current !== 'object') {
      return undefined
    }
    current = (current as Record<string, unknown>)[part]
  }
  if (typeof current === 'string') {
    return current
  }
  return undefined
}

/**
 * Interpolate {{param}} placeholders in a string with provided params.
 */
function interpolate(text: string, params?: Record<string, string | number>): string {
  if (!params) {
    return text
  }
  return text.replace(/\{\{(\w+)\}\}/g, (_, key: string) => {
    const value = params[key]
    if (value !== undefined) {
      return String(value)
    }
    return `{{${key}}}`
  })
}

// Translation function type
type TFunction = (key: string, params?: Record<string, string | number>) => string

interface I18nContextValue {
  t: TFunction
  locale: Locale
  setLocale: (locale: Locale) => void
}

const I18nContext = createContext<I18nContextValue | null>(null)

/**
 * I18nProvider wraps the app and provides translation context.
 * Reads initial language from settingsStore. If empty or 'auto', uses detectLocale().
 */
export function I18nProvider({ children }: { children: React.ReactNode }) {
  const settings = useSettingsStore((s) => s.settings)
  const updateSettings = useSettingsStore((s) => s.updateSettings)

  // Determine initial locale from settings
  const [locale, setLocaleState] = useState<Locale>(() => {
    const savedLang = settings.language
    if (savedLang && savedLang !== 'auto' && savedLang in locales) {
      return savedLang as Locale
    }
    return detectLocale()
  })

  // Sync locale when settings change externally
  useEffect(() => {
    const savedLang = settings.language
    if (savedLang && savedLang !== 'auto' && savedLang in locales) {
      setLocaleState(savedLang as Locale)
    }
  }, [settings.language])

  // Translation function: resolve dot-path key with namespace prefix
  const t: TFunction = useCallback(
    (key: string, params?: Record<string, string | number>) => {
      const data = locales[locale]
      // Try namespace.path format (e.g. 'common.nav.meeting')
      const dotIndex = key.indexOf('.')
      if (dotIndex > 0) {
        const namespace = key.substring(0, dotIndex)
        const restPath = key.substring(dotIndex + 1)
        if (data[namespace]) {
          const result = resolve(restPath, data[namespace])
          if (result !== undefined) {
            return interpolate(result, params)
          }
        }
      }

      // Fallback: search all namespaces for the full key path
      for (const ns of Object.keys(data)) {
        const result = resolve(key, data[ns])
        if (result !== undefined) {
          return interpolate(result, params)
        }
      }

      // Return the key itself if no translation found
      return key
    },
    [locale]
  )

  // Set locale and persist to settings
  const setLocale = useCallback(
    (newLocale: Locale) => {
      setLocaleState(newLocale)
      updateSettings({ language: newLocale })
    },
    [updateSettings]
  )

  const value: I18nContextValue = { t, locale, setLocale }

  return React.createElement(I18nContext.Provider, { value }, children)
}

/**
 * Hook to access translation function and locale controls.
 * Must be used within an I18nProvider.
 */
export function useTranslation() {
  const context = useContext(I18nContext)
  if (!context) {
    throw new Error('useTranslation must be used within an I18nProvider')
  }
  return context
}
