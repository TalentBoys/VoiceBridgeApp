import { getBaseUrl } from '../utils/api-client'
import { createLogger } from '../utils/logger'

const log = createLogger('TTSService')

interface TTSOptions {
  text: string
  voice: string
  model: string
  speed?: number
}

export class TTSService {
  // Call the TTS API and return audio buffer
  async synthesize(options: TTSOptions): Promise<Buffer> {
    const { text, voice, model, speed = 1.0 } = options

    log.info(`TTS request: voice=${voice}, model=${model}, text length=${text.length}`)

    const response = await fetch(`${getBaseUrl()}/v1/audio/speech`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        input: text,
        voice,
        speed,
        response_format: 'pcm'
      })
    })

    if (!response.ok) {
      throw new Error(`TTS API error: ${response.status}`)
    }

    const arrayBuf = await response.arrayBuffer()
    return Buffer.from(arrayBuf)
  }
}

export const ttsService = new TTSService()
