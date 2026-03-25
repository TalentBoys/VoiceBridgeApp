import { clsx, type ClassValue } from 'clsx'
import { twMerge } from 'tailwind-merge'

export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs))
}

// Format milliseconds to mm:ss or hh:mm:ss
export function formatDuration(ms: number): string {
  const totalSeconds = Math.floor(ms / 1000)
  const hours = Math.floor(totalSeconds / 3600)
  const minutes = Math.floor((totalSeconds % 3600) / 60)
  const seconds = totalSeconds % 60

  const pad = (n: number): string => n.toString().padStart(2, '0')

  if (hours > 0) {
    return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`
  }
  return `${pad(minutes)}:${pad(seconds)}`
}

// Split text into sentences by punctuation marks, preserving order.
// Handles Chinese/Japanese/English punctuation. Empty segments are filtered out.
export function splitBySentence(text: string): string[] {
  // Split on sentence-ending punctuation (keeping the delimiter with the preceding text)
  // Covers: . ! ? 。！？；;  and ellipsis …
  const segments = text.split(/(?<=[.!?。！？；;…\n])\s*/)
  return segments.map((s) => s.trim()).filter(Boolean)
}

// Format ISO date string to display string with optional locale support
export function formatDateTime(isoString: string, locale?: string): string {
  const date = new Date(isoString)
  let localeStr = 'zh-CN'
  if (locale === 'en') {
    localeStr = 'en-US'
  } else if (locale === 'ja') {
    localeStr = 'ja-JP'
  } else if (locale) {
    localeStr = locale
  }
  return date.toLocaleString(localeStr, {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit'
  })
}
