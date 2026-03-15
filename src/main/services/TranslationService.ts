import { apiRequest } from '../utils/api-client'
import { createLogger } from '../utils/logger'

const log = createLogger('TranslationService')

interface TranslationResult {
  translatedText: string
  detectedLanguage?: string
}

// Text translation via chat completions (used as fallback for realtime and standalone)
export class TranslationService {
  async translate(
    text: string,
    sourceLanguage: string,
    targetLanguage: string,
    model: string = 'gemini-3.1-flash-lite'
  ): Promise<TranslationResult> {
    log.info(`Translating: ${sourceLanguage} → ${targetLanguage}, model=${model}`)

    const sourceLang = sourceLanguage === 'auto' ? 'the source language' : sourceLanguage

    const response = await apiRequest<{
      choices: { message: { content: string } }[]
    }>('/v1/chat/completions', {
      method: 'POST',
      body: {
        model,
        messages: [
          {
            role: 'system',
            content: `You are a professional translator. Translate the following text from ${sourceLang} to ${targetLanguage}. Output ONLY the translation, nothing else.`
          },
          {
            role: 'user',
            content: text
          }
        ],
        temperature: 0.3
      }
    })

    const translatedText = response.choices[0]?.message?.content?.trim() || ''
    return { translatedText }
  }
}

export const translationService = new TranslationService()
