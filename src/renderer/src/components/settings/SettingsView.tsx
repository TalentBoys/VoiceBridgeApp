import { useEffect } from 'react'
import { useSettingsStore } from '../../stores/settingsStore'
import { useAudioDevices } from '../../hooks/useAudioDevices'
import {
  SUPPORTED_LANGUAGES,
  SUMMARY_MODELS,
  TRANSLATION_MODELS,
  TTS_VOICES
} from '../../lib/constants'

export function SettingsView() {
  const { settings, loaded, loadSettings, updateSettings } = useSettingsStore()
  const { devices, loading: devicesLoading, hasVirtualDevice, virtualDevices } = useAudioDevices()

  useEffect(() => {
    if (!loaded) {
      loadSettings()
    }
  }, [loaded, loadSettings])

  if (!loaded) {
    return (
      <div className="flex items-center justify-center h-full text-muted-foreground">
        加载设置...
      </div>
    )
  }

  return (
    <div className="h-full overflow-y-auto">
      <div className="max-w-2xl mx-auto px-6 py-6 space-y-8">
        <div>
          <h1 className="text-lg font-semibold">设置</h1>
          <p className="text-sm text-muted-foreground mt-1">配置应用参数</p>
        </div>

        {/* API Settings */}
        <Section title="API 连接">
          <Field label="API 地址">
            <input
              type="text"
              value={settings.api.baseUrl}
              onChange={(e) =>
                updateSettings({ api: { ...settings.api, baseUrl: e.target.value } })
              }
              className="input-field"
              placeholder="http://localhost:3000"
            />
          </Field>
        </Section>

        {/* Translation Settings */}
        <Section title="翻译设置">
          <Field label="源语言">
            <select
              value={settings.translation.sourceLanguage}
              onChange={(e) =>
                updateSettings({
                  translation: { ...settings.translation, sourceLanguage: e.target.value }
                })
              }
              className="input-field"
            >
              {SUPPORTED_LANGUAGES.map((lang) => (
                <option key={lang.code} value={lang.code}>
                  {lang.label}
                </option>
              ))}
            </select>
          </Field>
          <Field label="目标语言">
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
          <Field label="翻译兜底模型">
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
                  {m.label}
                </option>
              ))}
            </select>
            <p className="text-xs text-muted-foreground mt-1">
              当实时翻译超时未响应时，使用此模型进行兜底翻译
            </p>
          </Field>
        </Section>

        {/* Audio Settings */}
        <Section title="音频设置">
          <Field label="输入设备">
            <select
              value={settings.audio.inputDeviceId}
              onChange={(e) =>
                updateSettings({
                  audio: { ...settings.audio, inputDeviceId: e.target.value }
                })
              }
              className="input-field"
            >
              <option value="">自动选择</option>
              {devices.map((d) => {
                let tag = ''
                if (d.isVirtualDevice) {
                  switch (d.virtualType) {
                    case 'blackhole': tag = ' (BlackHole - 系统音频)'; break
                    case 'teams': tag = ' (Teams 音频)'; break
                    case 'zoom': tag = ' (Zoom 音频)'; break
                    case 'loopback': tag = ' (Loopback - 系统音频)'; break
                    case 'soundflower': tag = ' (Soundflower - 系统音频)'; break
                    default: tag = ' (虚拟设备)'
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
                检测到虚拟音频设备：{virtualDevices.map((d) => d.label).join('、')}。
                选择虚拟设备可捕获系统/应用音频。
              </p>
            )}
            {!hasVirtualDevice && !settings.audio.inputDeviceId && (
              <p className="text-xs text-muted-foreground mt-1">
                未检测到虚拟音频设备。使用内置麦克风可正常工作。如需捕获系统音频，可安装 BlackHole 2ch。
              </p>
            )}
            {settings.audio.inputDeviceId && (
              <p className="text-xs text-muted-foreground mt-1">
                {devices.find((d) => d.deviceId === settings.audio.inputDeviceId)?.isVirtualDevice
                  ? '当前使用虚拟设备，将捕获系统/应用音频。'
                  : '当前使用物理麦克风录音。'}
              </p>
            )}
          </Field>
          <Field label="采样率">
            <select
              value={settings.audio.sampleRate}
              onChange={(e) =>
                updateSettings({
                  audio: { ...settings.audio, sampleRate: Number(e.target.value) }
                })
              }
              className="input-field"
            >
              <option value={24000}>24000 Hz (推荐)</option>
              <option value={16000}>16000 Hz</option>
              <option value={44100}>44100 Hz</option>
              <option value={48000}>48000 Hz</option>
            </select>
          </Field>
        </Section>

        {/* TTS Settings */}
        <Section title="语音合成 (TTS)">
          <Field label="启用 TTS">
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
              <span className="text-sm text-muted-foreground">自动朗读翻译结果</span>
            </label>
          </Field>
          <Field label="语音">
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
          <Field label="TTS 模型">
            <select
              value={settings.audio.ttsModel}
              onChange={(e) =>
                updateSettings({
                  audio: { ...settings.audio, ttsModel: e.target.value as 'tts-1' | 'tts-1-hd' }
                })
              }
              className="input-field"
            >
              <option value="tts-1">TTS-1 (快速)</option>
              <option value="tts-1-hd">TTS-1-HD (高质量)</option>
            </select>
          </Field>
        </Section>

        {/* Summary Settings */}
        <Section title="会议总结">
          <Field label="AI 模型">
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

        {/* Theme Settings */}
        <Section title="外观">
          <Field label="主题">
            <select
              value={settings.theme}
              onChange={(e) =>
                updateSettings({ theme: e.target.value as 'light' | 'dark' | 'system' })
              }
              className="input-field"
            >
              <option value="system">跟随系统</option>
              <option value="light">浅色</option>
              <option value="dark">深色</option>
            </select>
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
