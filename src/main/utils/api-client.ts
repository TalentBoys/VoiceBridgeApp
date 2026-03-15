import { createLogger } from './logger'

const log = createLogger('api-client')

interface RequestOptions {
  method?: string
  body?: unknown
  headers?: Record<string, string>
}

let baseUrl = 'http://localhost:3000'

export function setBaseUrl(url: string): void {
  baseUrl = url
  log.info(`API base URL set to: ${url}`)
}

export function getBaseUrl(): string {
  return baseUrl
}

export async function apiRequest<T>(
  endpoint: string,
  options: RequestOptions = {}
): Promise<T> {
  const { method = 'GET', body, headers = {} } = options
  const url = `${baseUrl}${endpoint}`

  log.debug(`${method} ${url}`)

  const fetchOptions: RequestInit = {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...headers
    }
  }

  if (body) {
    fetchOptions.body = JSON.stringify(body)
  }

  const response = await fetch(url, fetchOptions)

  if (!response.ok) {
    const errorText = await response.text().catch(() => 'Unknown error')
    throw new Error(`API request failed: ${response.status} ${response.statusText} - ${errorText}`)
  }

  return response.json() as Promise<T>
}

// POST with binary body (for audio)
export async function apiPostBinary(
  endpoint: string,
  body: Buffer | ArrayBuffer,
  contentType: string
): Promise<Buffer> {
  const url = `${baseUrl}${endpoint}`

  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': contentType },
    body
  })

  if (!response.ok) {
    const errorText = await response.text().catch(() => 'Unknown error')
    throw new Error(`API request failed: ${response.status} - ${errorText}`)
  }

  const arrayBuf = await response.arrayBuffer()
  return Buffer.from(arrayBuf)
}
