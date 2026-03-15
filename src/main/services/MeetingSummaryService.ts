import { apiRequest } from '../utils/api-client'
import { createLogger } from '../utils/logger'
import type { TranscriptEntry, MeetingSummary } from '../store/MeetingStore'

const log = createLogger('MeetingSummaryService')

export class MeetingSummaryService {
  async generateSummary(
    entries: TranscriptEntry[],
    model: string = 'claude-sonnet-4-6'
  ): Promise<MeetingSummary> {
    log.info(`Generating summary with model: ${model}, entries: ${entries.length}`)

    // Build transcript text
    const transcriptText = entries
      .map((e) => {
        const time = this.formatTimestamp(e.timestamp)
        return `[${time}] Original: ${e.originalText}\nTranslation: ${e.translatedText}`
      })
      .join('\n\n')

    const response = await apiRequest<{
      choices: { message: { content: string } }[]
    }>('/v1/chat/completions', {
      method: 'POST',
      body: {
        model,
        messages: [
          {
            role: 'system',
            content: `You are a meeting assistant. Analyze the following bilingual meeting transcript and provide a structured summary in BOTH English and Chinese.

You MUST respond with ONLY a valid JSON object (no markdown fences, no extra text) containing these fields:

English version:
- "keyPoints": array of key discussion points in English (strings)
- "actionItems": array of action items in English (strings)
- "fullSummary": a comprehensive markdown summary in English

Chinese version (keep English technical terms, proper nouns, and abbreviations as-is):
- "keyPointsZh": array of key discussion points in Chinese (strings)
- "actionItemsZh": array of action items in Chinese (strings)
- "fullSummaryZh": a comprehensive markdown summary in Chinese

Be thorough and professional. In the Chinese version, preserve all English technical terms (e.g. API, SDK, Sprint, PR, CI/CD, Kubernetes), product names, and abbreviations — do not translate them.`
          },
          {
            role: 'user',
            content: transcriptText
          }
        ],
        temperature: 0.3
      }
    })

    let content = response.choices[0]?.message?.content || '{}'
    // Strip markdown code fences if present (e.g. ```json ... ```)
    content = content.replace(/^```(?:json)?\s*\n?/i, '').replace(/\n?```\s*$/, '')
    const parsed = JSON.parse(content)

    return {
      provider: model,
      generatedAt: new Date().toISOString(),
      keyPoints: parsed.keyPoints || [],
      actionItems: parsed.actionItems || [],
      fullSummary: parsed.fullSummary || '',
      keyPointsZh: parsed.keyPointsZh || [],
      actionItemsZh: parsed.actionItemsZh || [],
      fullSummaryZh: parsed.fullSummaryZh || ''
    }
  }

  private formatTimestamp(ms: number): string {
    const totalSeconds = Math.floor(ms / 1000)
    const minutes = Math.floor(totalSeconds / 60)
    const seconds = totalSeconds % 60
    return `${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}`
  }
}

export const meetingSummaryService = new MeetingSummaryService()
