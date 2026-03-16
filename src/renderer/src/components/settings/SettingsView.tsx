import { useEffect, useState } from 'react'
import { Eye, EyeOff, FolderOpen } from 'lucide-react'
import { open } from '@tauri-apps/plugin-dialog'
import { useSettingsStore } from '../../stores/settingsStore'
import { useAudioDevices } from '../../hooks/useAudioDevices'
import { useTranslation, type Locale } from '../../i18n'
import {
  SUPPORTED_LANGUAGES,
  SUMMARY_MODELS,
  TRANSLATION_MODELS,
  TTS_VOICES
} from '../../lib/constants'

// Language options for the display language selector
const DISPLAY_LANGUAGE_OPTIONS: Array<{ value: string; label: string }> = [
  { value: 'auto', label: 'Auto Detect' },
  { value: 'zh-CN', label: '简体中文' },
  { value: 'en', label: 'English' },
  { value: 'ja', label: '日本語' }
]

export function SettingsView() {
  const { settings, loaded, loadSettings, updateSettings } = useSettingsStore()
  const { devices, hasVirtualDevice, virtualDevices } = useAudioDevices()
  const { t, setLocale } = useTranslation()

  // Toggle visibility of the API key field
  const [showApiKey, setShowApiKey] = useState(false)

  useEffect(() => {
    if (!loaded) {
      loadSettings()
    }
  }, [loaded, loadSettings])

  if (!loaded) {
    return (
      <div className="flex items-center justify-center h-full text-muted-foreground">
        {t('common.loading')}
      </div>
    )
  }

  // Build the label for a translation model, appending recommended tag if applicable
  function translationModelLabel(m: { label: string; recommended: boolean }) {
    if (m.recommended) {
      return `${m.label} ${t('common.recommended')}`
    }
    return m.label
  }

  // Handle display language change, updating both settings and active locale
  function handleLanguageChange(value: string) {
    updateSettings({ language: value })
    if (value !== 'auto') {
      setLocale(value as Locale)
    }
  }

  // Open folder picker for recording directory
  async function handleBrowseRecordingDir() {
    const selected = await open({ directory: true, multiple: false })
    if (selected) {
      updateSettings({
        meeting: { ...settings.meeting, recordingDirectory: selected as string }
      })
    }
  }

  return (
    <div className="h-full overflow-y-auto">
      <div className="max-w-2xl mx-auto px-6 py-6 space-y-8">
        <div>
          <h1 className="text-lg font-semibold">{t('settings.title')}</h1>
          <p className="text-sm text-muted-foreground mt-1">{t('settings.subtitle')}</p>
        </div>

        {/* API Settings */}
        <Section title={t('settings.sections.api')}>
          <Field label={t('settings.api.baseUrl')}>
            <input
              type="text"
              value={settings.api.baseUrl}
              onChange={(e) =>
                updateSettings({ api: { ...settings.api, baseUrl: e.target.value } })
              }
              className="input-field"
              placeholder={t('settings.api.baseUrlPlaceholder')}
            />
            <p className="text-xs text-muted-foreground mt-1">
              {t('settings.api.baseUrlDesc')}
            </p>
          </Field>
          <Field label={t('settings.api.apiKey')}>
            <div className="relative">
              <input
                type={showApiKey ? 'text' : 'password'}
                value={settings.api.apiKey}
                onChange={(e) =>
                  updateSettings({ api: { ...settings.api, apiKey: e.target.value } })
                }
                className="input-field pr-10"
                placeholder={t('settings.api.apiKeyPlaceholder')}
              />
              <button
                type="button"
                onClick={() => setShowApiKey(!showApiKey)}
                className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-muted-foreground hover:text-foreground transition-colors"
                title={showApiKey ? t('settings.api.apiKeyHide') : t('settings.api.apiKeyShow')}
              >
                {showApiKey && <EyeOff className="w-4 h-4" />}
                {!showApiKey && <Eye className="w-4 h-4" />}
              </button>
            </div>
            <p className="text-xs text-muted-foreground mt-1">
              {t('settings.api.apiKeyDesc')}
            </p>
          </Field>
        </Section>

        {/* Translation Settings */}
        <Section title={t('settings.sections.translation')}>
          <Field label={t('settings.translation.sourceLanguage')}>
            <select
              value={settings.translation.sourceLanguage}
              onChange={(e) =>
                updateSettings({
                  translation: { ...settings.translation, sourceLanguage: e.target.value }
                })
              }
              className="input-field"
            >
              {SUPPORTED_LANGUAGES.map((lang) => {
                const label = lang.code === 'auto' ? t('common.autoDetect') : lang.label
                return (
                  <option key={lang.code} value={lang.code}>
                    {label}
                  </option>
                )
              })}
            </select>
          </Field>
          <Field label={t('settings.translation.targetLanguage')}>
            <select
              value={settings.translation.targetLanguage}
              onChange={(e) =>
                updateSettings({
                  translation: { ...settings.translation, targetLanguage: e.target.value }
                })
              }
              className="input-field"
            >
              {SUPPORTED_LANGUAGES.filter((l) => l.code !== 'auto').map((lang) => (
                <option key={lang.code} value={lang.code}>
                  {lang.label}
                </option>
              ))}
            </select>
          </Field>
          <Field label={t('settings.translation.fallbackModel')}>
            <select
              value={settings.providers.translation}
              onChange={(e) =>
                updateSettings({
                  providers: { ...settings.providers, translation: e.target.value }
                })
              }
              className="input-field"
            >
              {TRANSLATION_MODELS.map((m) => (
                <option key={m.id} value={m.id}>
                  {translationModelLabel(m)}
                </option>
              ))}
            </select>
            <p className="text-xs text-muted-foreground mt-1">
              {t('settings.translation.fallbackModelDesc')}
            </p>
          </Field>
        </Section>

        {/* Audio Settings */}
        <Section title={t('settings.sections.audio')}>
          <Field label={t('settings.audio.inputDevice')}>
            <select
              value={settings.audio.inputDeviceId}
              onChange={(e) =>
                updateSettings({
                  audio: { ...settings.audio, inputDeviceId: e.target.value }
                })
              }
              className="input-field"
            >
              <option value="">{t('settings.audio.autoSelect')}</option>
              {devices.map((d) => {
                // Keep device tags in English since they are technical device names
                let tag = ''
                if (d.isVirtualDevice) {
                  switch (d.virtualType) {
                    case 'blackhole': tag = ' (BlackHole)'; break
                    case 'teams': tag = ' (Teams Audio)'; break
                    case 'zoom': tag = ' (Zoom Audio)'; break
                    case 'loopback': tag = ' (Loopback)'; break
                    case 'soundflower': tag = ' (Soundflower)'; break
                    default: tag = ` (${t('settings.audio.virtualDeviceTip')})`
                  }
                }
                return (
                  <option key={d.deviceId} value={d.deviceId}>
                    {d.label}{tag}
                  </option>
                )
              })}
            </select>
            {hasVirtualDevice && !settings.audio.inputDeviceId && (
              <p className="text-xs text-blue-600 mt-1">
                {t('settings.audio.virtualDeviceDetected', {
                  devices: virtualDevices.map((d) => d.label).join(', ')
                })}
              </p>
            )}
            {!hasVirtualDevice && !settings.audio.inputDeviceId && (
              <p className="text-xs text-muted-foreground mt-1">
                {t('settings.audio.noVirtualDeviceHint')}
              </p>
            )}
            {settings.audio.inputDeviceId && (
              <p className="text-xs text-muted-foreground mt-1">
                {devices.find((d) => d.deviceId === settings.audio.inputDeviceId)?.isVirtualDevice
                  && t('settings.audio.usingVirtualDevice')}
                {!devices.find((d) => d.deviceId === settings.audio.inputDeviceId)?.isVirtualDevice
                  && t('settings.audio.usingPhysicalMic')}
              </p>
            )}
          </Field>
          <Field label={t('settings.audio.sampleRate')}>
            <select
              value={settings.audio.sampleRate}
              onChange={(e) =>
                updateSettings({
                  audio: { ...settings.audio, sampleRate: Number(e.target.value) }
                })
              }
              className="input-field"
            >
              <option value={24000}>24000 Hz {t('common.recommended')}</option>
              <option value={16000}>16000 Hz</option>
              <option value={44100}>44100 Hz</option>
              <option value={48000}>48000 Hz</option>
            </select>
          </Field>
        </Section>

        {/* TTS Settings */}
        <Section title={t('settings.sections.tts')}>
          <Field label={t('settings.tts.enable')}>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={settings.audio.enableTTS}
                onChange={(e) =>
                  updateSettings({
                    audio: { ...settings.audio, enableTTS: e.target.checked }
                  })
                }
                className="rounded border-border"
              />
              <span className="text-sm text-muted-foreground">{t('settings.tts.enableDesc')}</span>
            </label>
          </Field>
          <Field label={t('settings.tts.voice')}>
            <select
              value={settings.audio.ttsVoice}
              onChange={(e) =>
                updateSettings({
                  audio: { ...settings.audio, ttsVoice: e.target.value }
                })
              }
              className="input-field"
            >
              {TTS_VOICES.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.label}
                </option>
              ))}
            </select>
          </Field>
          <Field label={t('settings.tts.model')}>
            <select
              value={settings.audio.ttsModel}
              onChange={(e) =>
                updateSettings({
                  audio: { ...settings.audio, ttsModel: e.target.value as 'tts-1' | 'tts-1-hd' }
                })
              }
              className="input-field"
            >
              <option value="tts-1">{t('settings.audio.ttsModelFast')}</option>
              <option value="tts-1-hd">{t('settings.audio.ttsModelHd')}</option>
            </select>
          </Field>
        </Section>

        {/* Summary Settings */}
        <Section title={t('settings.sections.summary')}>
          <Field label={t('settings.summary.model')}>
            <select
              value={settings.providers.summary}
              onChange={(e) =>
                updateSettings({ providers: { ...settings.providers, summary: e.target.value } })
              }
              className="input-field"
            >
              {SUMMARY_MODELS.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                </option>
              ))}
            </select>
          </Field>
        </Section>

        {/* Recording Settings */}
        <Section title={t('settings.sections.recording')}>
          <Field label={t('settings.recording.enable')}>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={settings.meeting.enableRecording}
                onChange={(e) =>
                  updateSettings({
                    meeting: { ...settings.meeting, enableRecording: e.target.checked }
                  })
                }
                className="rounded border-border"
              />
              <span className="text-sm text-muted-foreground">{t('settings.recording.enableDesc')}</span>
            </label>
          </Field>
          <Field label={t('settings.recording.directory')}>
            <div className="flex gap-2">
              <input
                type="text"
                value={settings.meeting.recordingDirectory}
                onChange={(e) =>
                  updateSettings({
                    meeting: { ...settings.meeting, recordingDirectory: e.target.value }
                  })
                }
                className="input-field flex-1"
                placeholder={t('settings.recording.directoryPlaceholder')}
              />
              <button
                type="button"
                onClick={handleBrowseRecordingDir}
                className="px-3 py-2 text-sm border border-border rounded-md hover:bg-accent transition-colors flex items-center gap-1.5"
              >
                <FolderOpen className="w-4 h-4" />
                {t('settings.recording.browse')}
              </button>
            </div>
            <p className="text-xs text-muted-foreground mt-1">
              {t('settings.recording.directoryDesc')}
            </p>
          </Field>
        </Section>

        {/* Theme Settings */}
        <Section title={t('settings.sections.appearance')}>
          <Field label={t('settings.appearance.theme')}>
            <select
              value={settings.theme}
              onChange={(e) =>
                updateSettings({ theme: e.target.value as 'light' | 'dark' | 'system' })
              }
              className="input-field"
            >
              <option value="system">{t('settings.appearance.themeOptions.system')}</option>
              <option value="light">{t('settings.appearance.themeOptions.light')}</option>
              <option value="dark">{t('settings.appearance.themeOptions.dark')}</option>
            </select>
          </Field>
        </Section>

        {/* Language Settings */}
        <Section title={t('settings.sections.language')}>
          <Field label={t('settings.language.label')}>
            <select
              value={settings.language || 'auto'}
              onChange={(e) => handleLanguageChange(e.target.value)}
              className="input-field"
            >
              {DISPLAY_LANGUAGE_OPTIONS.map((opt) => {
                // For auto option, use translated label; others show native language name
                let label = opt.label
                if (opt.value === 'auto') {
                  label = t('settings.language.options.auto')
                }
                return (
                  <option key={opt.value} value={opt.value}>
                    {label}
                  </option>
                )
              })}
            </select>
            <p className="text-xs text-muted-foreground mt-1">
              {t('settings.language.desc')}
            </p>
          </Field>
        </Section>
      </div>
    </div>
  )
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="space-y-4">
      <h2 className="text-sm font-semibold text-foreground">{title}</h2>
      <div className="space-y-4 pl-1">{children}</div>
    </div>
  )
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <label className="text-sm text-muted-foreground">{label}</label>
      {children}
    </div>
  )
}
