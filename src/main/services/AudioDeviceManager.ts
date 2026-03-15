import { createLogger } from '../utils/logger'

const log = createLogger('AudioDeviceManager')

export interface AudioDeviceInfo {
  deviceId: string
  label: string
  kind: 'audioinput' | 'audiooutput'
  isVirtualDevice: boolean
  virtualType: 'blackhole' | 'teams' | 'zoom' | 'loopback' | 'soundflower' | null
}

// Known virtual audio device patterns that can capture system/app audio
const VIRTUAL_DEVICE_PATTERNS: { pattern: RegExp; type: AudioDeviceInfo['virtualType'] }[] = [
  { pattern: /blackhole/i, type: 'blackhole' },
  { pattern: /microsoft teams audio/i, type: 'teams' },
  { pattern: /zoomaudiodevice/i, type: 'zoom' },
  { pattern: /loopback/i, type: 'loopback' },
  { pattern: /soundflower/i, type: 'soundflower' }
]

export function detectVirtualDevice(label: string): {
  isVirtual: boolean
  type: AudioDeviceInfo['virtualType']
} {
  for (const { pattern, type } of VIRTUAL_DEVICE_PATTERNS) {
    if (pattern.test(label)) {
      return { isVirtual: true, type }
    }
  }
  return { isVirtual: false, type: null }
}

export function getDeviceTag(info: AudioDeviceInfo): string {
  if (!info.isVirtualDevice) return ''
  switch (info.virtualType) {
    case 'blackhole':
      return '(BlackHole - 系统音频)'
    case 'teams':
      return '(Teams 音频)'
    case 'zoom':
      return '(Zoom 音频)'
    case 'loopback':
      return '(Loopback - 系统音频)'
    case 'soundflower':
      return '(Soundflower - 系统音频)'
    default:
      return '(虚拟设备)'
  }
}

export function parseDeviceList(
  devices: { deviceId: string; label: string; kind: string }[]
): AudioDeviceInfo[] {
  return devices
    .filter((d) => d.kind === 'audioinput' || d.kind === 'audiooutput')
    .map((d) => {
      const { isVirtual, type } = detectVirtualDevice(d.label)
      return {
        deviceId: d.deviceId,
        label: d.label || `Unknown Device (${d.deviceId.slice(0, 8)})`,
        kind: d.kind as 'audioinput' | 'audiooutput',
        isVirtualDevice: isVirtual,
        virtualType: type
      }
    })
}

log.info('AudioDeviceManager loaded')
