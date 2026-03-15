import { useState, useEffect, useCallback } from 'react'
import type { AudioDeviceInfo } from '../types'
import { api, isTauri } from '../lib/tauri-bridge'

// Hook to enumerate audio devices and detect virtual audio devices.
// In Tauri mode, uses cpal native enumeration (sees all OS devices including Teams/Zoom).
// In Electron mode, falls back to browser enumerateDevices + Rust annotation.
export function useAudioDevices() {
  const [devices, setDevices] = useState<AudioDeviceInfo[]>([])
  const [outputDevices, setOutputDevices] = useState<AudioDeviceInfo[]>([])
  const [loading, setLoading] = useState(true)

  const refresh = useCallback(async () => {
    setLoading(true)
    try {
      if (isTauri()) {
        // Native cpal enumeration — sees all OS-level devices
        // including virtual devices (Teams, BlackHole) that WKWebView may hide
        const tauriAudio = api.audio as typeof api.audio & {
          listInputDevices: () => Promise<AudioDeviceInfo[]>
          listOutputDevices: () => Promise<AudioDeviceInfo[]>
        }
        const inputs = await tauriAudio.listInputDevices()
        setDevices(inputs)

        const outputs = await tauriAudio.listOutputDevices()
        setOutputDevices(outputs)
      } else {
        // Electron fallback: browser API + Rust annotation
        await navigator.mediaDevices.getUserMedia({ audio: true }).then((stream) => {
          stream.getTracks().forEach((t) => t.stop())
        })

        const rawDevices = await navigator.mediaDevices.enumerateDevices()

        // Parse input devices
        const audioInputs = rawDevices
          .filter((d) => d.kind === 'audioinput')
          .map((d) => ({
            deviceId: d.deviceId,
            label: d.label,
            kind: d.kind
          }))
        const parsedInputs = await api.audio.parseDevices(audioInputs)
        setDevices(parsedInputs)

        // Parse output devices
        const audioOutputs = rawDevices
          .filter((d) => d.kind === 'audiooutput')
          .map((d) => ({
            deviceId: d.deviceId,
            label: d.label,
            kind: d.kind
          }))
        const parsedOutputs = await api.audio.parseDevices(audioOutputs)
        setOutputDevices(parsedOutputs)
      }
    } catch (err) {
      console.error('Failed to enumerate devices:', err)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    refresh()

    // Listen for device changes — navigator.mediaDevices is unavailable
    // in Tauri release mode (tauri:// is not a secure context in WKWebView)
    if (navigator.mediaDevices) {
      navigator.mediaDevices.addEventListener('devicechange', refresh)
      return () => {
        navigator.mediaDevices.removeEventListener('devicechange', refresh)
      }
    }
    return undefined
  }, [refresh])

  // Find virtual devices that can capture system/app audio
  const virtualDevices = devices.filter((d) => d.isVirtualDevice)
  const hasVirtualDevice = virtualDevices.length > 0

  // Virtual output devices (BlackHole, etc.) for routing audio to other apps
  const virtualOutputDevices = outputDevices.filter((d) => d.isVirtualDevice)

  // Prefer BlackHole > Loopback > Soundflower for full system audio, then app-specific
  const systemAudioDevice =
    virtualDevices.find((d) => d.virtualType === 'blackhole') ||
    virtualDevices.find((d) => d.virtualType === 'loopback') ||
    virtualDevices.find((d) => d.virtualType === 'soundflower') ||
    virtualDevices[0] || null

  return {
    devices,
    outputDevices,
    loading,
    refresh,
    virtualDevices,
    virtualOutputDevices,
    hasVirtualDevice,
    systemAudioDevice
  }
}
