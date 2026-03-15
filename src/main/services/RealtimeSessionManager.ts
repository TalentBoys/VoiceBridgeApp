import WebSocket from 'ws'
import { BrowserWindow } from 'electron'
import { createLogger } from '../utils/logger'
import { getBaseUrl } from '../utils/api-client'

const log = createLogger('RealtimeSessionManager')

export type SessionState = 'disconnected' | 'connecting' | 'connected' | 'error'

interface SessionConfig {
  sourceLanguage: string
  targetLanguage: string
  enableTTS: boolean
  ttsVoice: string
}

export class RealtimeSessionManager {
  private ws: WebSocket | null = null
  private state: SessionState = 'disconnected'
  private mainWindow: BrowserWindow | null = null
  private reconnectTimer: NodeJS.Timeout | null = null
  private config: SessionConfig | null = null
  private audioChunkCount = 0

  setWindow(window: BrowserWindow): void {
    this.mainWindow = window
  }

  getState(): SessionState {
    return this.state
  }

  async connect(config: SessionConfig): Promise<void> {
    if (this.ws) {
      this.disconnect()
    }

    this.config = config
    this.audioChunkCount = 0
    this.setState('connecting')

    const baseUrl = getBaseUrl().replace('http', 'ws')
    const url = `${baseUrl}/v1/realtime?model=gpt-realtime`

    log.info(`Connecting to: ${url}`)

    this.ws = new WebSocket(url)

    this.ws.on('open', () => {
      log.info('WebSocket connected')
      this.setState('connected')
      this.sendSessionUpdate()
    })

    this.ws.on('message', (data: WebSocket.Data) => {
      this.handleMessage(data.toString())
    })

    this.ws.on('close', (code, reason) => {
      log.info(`WebSocket closed: ${code} ${reason}`)
      this.ws = null
      this.setState('disconnected')
    })

    this.ws.on('error', (err) => {
      log.error('WebSocket error:', err)
      this.setState('error')
    })
  }

  disconnect(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer)
      this.reconnectTimer = null
    }

    if (this.ws) {
      this.ws.close()
      this.ws = null
    }

    this.setState('disconnected')
    log.info('Disconnected')
  }

  sendAudioChunk(base64Audio: string): void {
    if (!this.ws || this.state !== 'connected') return

    this.audioChunkCount++
    if (this.audioChunkCount % 50 === 1) {
      log.debug(`Audio chunk #${this.audioChunkCount} (size: ${base64Audio.length})`)
    }

    this.sendEvent({
      type: 'input_audio_buffer.append',
      audio: base64Audio
    })
  }

  private sendSessionUpdate(): void {
    if (!this.ws || !this.config) return

    const { sourceLanguage, targetLanguage, enableTTS, ttsVoice } = this.config

    const instructions = [
      `You are a real-time speech translator.`,
      `Your ONLY job is to translate spoken ${sourceLanguage} into ${targetLanguage}.`,
      `Rules:`,
      `- Output ONLY the ${targetLanguage} translation, nothing else.`,
      `- Do NOT repeat or echo the original ${sourceLanguage} speech.`,
      `- Do NOT add explanations, notes, or commentary.`,
      `- Be natural, accurate, and concise.`
    ].join('\n')

    const audioConfig: Record<string, unknown> = {
      input: {
        transcription: {
          model: 'whisper-1'
        }
      }
    }

    const session: Record<string, unknown> = {
      type: 'realtime',
      instructions
    }

    if (enableTTS) {
      session.output_modalities = ['audio']
      audioConfig.output = {
        voice: ttsVoice || 'alloy',
        format: {
          type: 'audio/pcm',
          rate: 24000
        }
      }
    } else {
      session.output_modalities = ['text']
    }

    session.audio = audioConfig

    this.sendEvent({ type: 'session.update', session })
    log.info(`Session update sent (TTS: ${enableTTS})`)
  }

  private handleMessage(raw: string): void {
    try {
      const event = JSON.parse(raw)
      this.routeEvent(event)
    } catch (err) {
      log.error('Failed to parse message:', err)
    }
  }

  private routeEvent(event: Record<string, unknown>): void {
    const type = event.type as string

    switch (type) {
      // --- Session lifecycle ---
      case 'session.created':
        log.info('Session created')
        this.emitToRenderer('realtime:session-created', event)
        break

      case 'session.updated':
        log.info('Session updated')
        this.emitToRenderer('realtime:session-updated', event)
        break

      // --- Transcription ---
      case 'conversation.item.input_audio_transcription.completed': {
        const transcript = event.transcript as string
        log.info(`Original transcript: "${transcript}"`)
        this.emitToRenderer('realtime:original-transcript', {
          text: transcript,
          itemId: event.item_id
        })
        break
      }

      // --- Translation (fast path via Realtime response) ---
      case 'response.text.delta':
      case 'response.output_text.delta':
      case 'response.audio_transcript.delta':
      case 'response.output_audio_transcript.delta': {
        const delta = event.delta as string
        this.emitToRenderer('realtime:translation-delta', {
          text: delta,
          responseId: event.response_id
        })
        break
      }

      case 'response.text.done':
      case 'response.output_text.done':
      case 'response.audio_transcript.done':
      case 'response.output_audio_transcript.done': {
        const transcript = (event.transcript || event.text) as string
        log.info(`Translation done (realtime): "${transcript}"`)
        this.emitToRenderer('realtime:translation-done', {
          text: transcript,
          responseId: event.response_id
        })
        break
      }

      // --- TTS audio ---
      case 'response.audio.delta':
      case 'response.output_audio.delta': {
        const audioDelta = event.delta as string
        this.emitToRenderer('realtime:audio-delta', { audio: audioDelta })
        break
      }

      case 'response.audio.done':
      case 'response.output_audio.done':
        this.emitToRenderer('realtime:audio-done', {})
        break

      case 'response.done':
        this.emitToRenderer('realtime:response-done', event)
        break

      // --- Error ---
      case 'error': {
        const error = event.error as Record<string, unknown>
        log.error('Realtime API error:', error)
        this.emitToRenderer('realtime:error', error)
        break
      }

      // --- Silently ignored events ---
      case 'input_audio_buffer.speech_started':
      case 'input_audio_buffer.speech_stopped':
      case 'input_audio_buffer.committed':
      case 'conversation.item.added':
      case 'conversation.item.done':
      case 'response.created':
      case 'response.output_item.added':
      case 'response.output_item.done':
      case 'response.content_part.added':
      case 'response.content_part.done':
        break

      default:
        log.debug(`Unhandled event: ${type}`)
    }
  }

  private sendEvent(event: Record<string, unknown>): void {
    if (!this.ws) return
    this.ws.send(JSON.stringify(event))
  }

  private setState(state: SessionState): void {
    this.state = state
    this.emitToRenderer('realtime:state-changed', { state })
  }

  private emitToRenderer(channel: string, data: unknown): void {
    if (this.mainWindow && !this.mainWindow.isDestroyed()) {
      this.mainWindow.webContents.send(channel, data)
    }
  }
}

export const realtimeSession = new RealtimeSessionManager()
