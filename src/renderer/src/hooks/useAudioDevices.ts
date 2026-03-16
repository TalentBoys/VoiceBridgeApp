import { useState, useEffect, useCallback } from 'react'
import type { AudioDeviceInfo } from '../types'
import { api } from '../lib/tauri-bridge'

// Hook to enumerate audio devices and detect virtual audio devices.
// Uses cpal native enumeration to see all OS-level devices including
// virtual devices (Teams, BlackHole) that WKWebView may hide.
export function useAudioDevices() {
  const [devices, setDevices] = useState<AudioDeviceInfo[]>([])
  const [outputDevices, setOutputDevices] = useState<AudioDeviceInfo[]>([])
  const [loading, setLoading] = useState(true)

  const refresh = useCallback(async () => {
    setLoading(true)
    try {
      const inputs = await api.audio.listInputDevices() as AudioDeviceInfo[]
      setDevices(inputs)

      const outputs = await api.audio.listOutputDevices() as AudioDeviceInfo[]
      setOutputDevices(outputs)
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
