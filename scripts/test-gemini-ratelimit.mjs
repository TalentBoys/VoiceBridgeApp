/**
 * Rate limit test: Send rapid concurrent audio requests to check
 * for "The request is not supported by this model" 400 errors.
 */

const BASE_URL = 'http://localhost:3000'
const MODEL = 'gemini-3.1-flash-lite'
const REQUESTS_PER_FORMAT = 5

function generateTestWav() {
  const sampleRate = 16000
  const duration = 0.3
  const numSamples = sampleRate * duration
  const frequency = 440
  const dataSize = numSamples * 2
  const buffer = Buffer.alloc(44 + dataSize)

  buffer.write('RIFF', 0)
  buffer.writeUInt32LE(36 + dataSize, 4)
  buffer.write('WAVE', 8)
  buffer.write('fmt ', 12)
  buffer.writeUInt32LE(16, 16)
  buffer.writeUInt16LE(1, 20)
  buffer.writeUInt16LE(1, 22)
  buffer.writeUInt32LE(sampleRate, 24)
  buffer.writeUInt32LE(sampleRate * 2, 28)
  buffer.writeUInt16LE(2, 32)
  buffer.writeUInt16LE(16, 34)
  buffer.write('data', 36)
  buffer.writeUInt32LE(dataSize, 40)

  for (let i = 0; i < numSamples; i++) {
    const sample = Math.sin(2 * Math.PI * frequency * i / sampleRate)
    buffer.writeInt16LE(Math.round(sample * 32767), 44 + i * 2)
  }
  return buffer
}

const base64Audio = generateTestWav().toString('base64')

function buildRequestBody(format) {
  if (format === 'input_audio') {
    return {
      model: MODEL,
      messages: [{
        role: 'user',
        content: [
          { type: 'input_audio', input_audio: { data: base64Audio, format: 'wav' } },
          { type: 'text', text: 'What do you hear? Reply in 5 words max.' }
        ]
      }],
      max_tokens: 50
    }
  }
  if (format === 'gemini_native') {
    return {
      model: MODEL,
      messages: [{
        role: 'user',
        content: [
          { type: 'audio', audio: { data: base64Audio, mime_type: 'audio/wav' } },
          { type: 'text', text: 'What do you hear? Reply in 5 words max.' }
        ]
      }],
      max_tokens: 50
    }
  }
  if (format === 'text_only') {
    return {
      model: MODEL,
      messages: [{ role: 'user', content: 'Reply with "ok". Nothing else.' }],
      max_tokens: 10
    }
  }
}

async function sendRequest(format, index) {
  const start = Date.now()
  try {
    const res = await fetch(`${BASE_URL}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(buildRequestBody(format))
    })
    const elapsed = Date.now() - start
    const text = await res.text()
    let result
    try {
      result = JSON.parse(text)
    } catch {
      return { index, status: res.status, elapsed, error: text.substring(0, 200) }
    }

    if (result.error) {
      const errMsg = typeof result.error === 'string' ? result.error : JSON.stringify(result.error)
      return { index, status: res.status, elapsed, error: errMsg.substring(0, 200) }
    }
    return { index, status: res.status, elapsed, ok: true, reply: result.choices?.[0]?.message?.content?.substring(0, 60) }
  } catch (e) {
    return { index, status: 0, elapsed: Date.now() - start, error: e.message }
  }
}

async function testFormat(format, label) {
  console.log(`\n=== ${label}: ${REQUESTS_PER_FORMAT} concurrent requests ===`)

  // Fire all requests at once
  const promises = Array.from({ length: REQUESTS_PER_FORMAT }, (_, i) => sendRequest(format, i + 1))
  const results = await Promise.all(promises)

  let okCount = 0
  let failCount = 0
  for (const r of results) {
    if (r.ok) {
      okCount++
      console.log(`  #${r.index} ✅ ${r.elapsed}ms — ${r.reply}`)
    } else {
      failCount++
      console.log(`  #${r.index} ❌ ${r.status} ${r.elapsed}ms — ${r.error}`)
    }
  }
  console.log(`  Result: ${okCount}/${REQUESTS_PER_FORMAT} ok, ${failCount}/${REQUESTS_PER_FORMAT} failed`)
  return { okCount, failCount }
}

async function main() {
  console.log(`Rate limit test — ${REQUESTS_PER_FORMAT} concurrent requests per format`)
  console.log(`Proxy: ${BASE_URL}  Model: ${MODEL}\n`)

  const textResult = await testFormat('text_only', 'Text-only (control group)')

  // Small gap between format groups to avoid cross-contamination
  await new Promise(r => setTimeout(r, 2000))
  const inputAudioResult = await testFormat('input_audio', 'OpenAI input_audio format')

  await new Promise(r => setTimeout(r, 2000))
  const nativeResult = await testFormat('gemini_native', 'Gemini native audio format')

  console.log('\n=== Summary ===')
  console.log(`  Text-only:      ${textResult.okCount}/${REQUESTS_PER_FORMAT} ok, ${textResult.failCount} failed`)
  console.log(`  input_audio:    ${inputAudioResult.okCount}/${REQUESTS_PER_FORMAT} ok, ${inputAudioResult.failCount} failed`)
  console.log(`  Gemini native:  ${nativeResult.okCount}/${REQUESTS_PER_FORMAT} ok, ${nativeResult.failCount} failed`)

  if (textResult.failCount > 0) {
    console.log('\n⚠️  Even text-only has failures — rate limit affects ALL request types')
  } else if (inputAudioResult.failCount > 0 || nativeResult.failCount > 0) {
    console.log('\n⚠️  Only audio requests fail — rate limit is specific to audio/multimodal')
  } else {
    console.log('\n✅ No failures detected at this concurrency level')
  }
}

main().catch(console.error)
