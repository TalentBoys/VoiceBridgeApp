/**
 * Test script: Verify if Gemini 3.1 Flash Lite supports audio input
 * via SAP AI Core Proxy's OpenAI-compatible API.
 *
 * Tests multiple approaches:
 * 1. Chat Completions with inline base64 audio (OpenAI multimodal format)
 * 2. Chat Completions with audio URL
 * 3. Direct Gemini-style content parts (if proxy supports)
 */

const BASE_URL = 'http://localhost:3000'
const MODEL = 'gemini-3.1-flash-lite'

// Generate a tiny WAV file (0.5s sine wave at 440Hz, 16kHz mono 16-bit)
function generateTestWav() {
  const sampleRate = 16000
  const duration = 0.5
  const numSamples = sampleRate * duration
  const frequency = 440

  // WAV header (44 bytes) + PCM data
  const dataSize = numSamples * 2 // 16-bit = 2 bytes per sample
  const buffer = Buffer.alloc(44 + dataSize)

  // RIFF header
  buffer.write('RIFF', 0)
  buffer.writeUInt32LE(36 + dataSize, 4)
  buffer.write('WAVE', 8)

  // fmt chunk
  buffer.write('fmt ', 12)
  buffer.writeUInt32LE(16, 16)       // chunk size
  buffer.writeUInt16LE(1, 20)        // PCM format
  buffer.writeUInt16LE(1, 22)        // mono
  buffer.writeUInt32LE(sampleRate, 24)
  buffer.writeUInt32LE(sampleRate * 2, 28) // byte rate
  buffer.writeUInt16LE(2, 32)        // block align
  buffer.writeUInt16LE(16, 34)       // bits per sample

  // data chunk
  buffer.write('data', 36)
  buffer.writeUInt32LE(dataSize, 40)

  for (let i = 0; i < numSamples; i++) {
    const sample = Math.sin(2 * Math.PI * frequency * i / sampleRate)
    const intSample = Math.max(-32768, Math.min(32767, Math.round(sample * 32767)))
    buffer.writeInt16LE(intSample, 44 + i * 2)
  }

  return buffer
}

async function testModelsEndpoint() {
  console.log('\n=== Test 0: List available models ===')
  try {
    const res = await fetch(`${BASE_URL}/v1/models`)
    const data = await res.json()
    const geminiModels = (data.data || []).filter(m => m.id?.includes('gemini'))
    console.log('Gemini models available:', geminiModels.map(m => m.id))
    return true
  } catch (e) {
    console.error('Failed to list models:', e.message)
    return false
  }
}

async function testTextOnly() {
  console.log('\n=== Test 1: Text-only (baseline) ===')
  try {
    const res = await fetch(`${BASE_URL}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: MODEL,
        messages: [
          { role: 'user', content: 'Reply with exactly: "hello". Nothing else.' }
        ],
        max_tokens: 50
      })
    })
    const data = await res.json()
    if (data.error) {
      console.error('Error:', data.error)
      return false
    }
    console.log('Response:', data.choices?.[0]?.message?.content)
    return true
  } catch (e) {
    console.error('Failed:', e.message)
    return false
  }
}

async function testAudioInputOpenAIFormat() {
  console.log('\n=== Test 2: Audio input (OpenAI input_audio format) ===')
  const wavBuffer = generateTestWav()
  const base64Audio = wavBuffer.toString('base64')

  try {
    const res = await fetch(`${BASE_URL}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: MODEL,
        messages: [
          {
            role: 'user',
            content: [
              {
                type: 'input_audio',
                input_audio: {
                  data: base64Audio,
                  format: 'wav'
                }
              },
              {
                type: 'text',
                text: 'This is a test audio. What do you hear? Just describe briefly.'
              }
            ]
          }
        ],
        max_tokens: 200
      })
    })

    const text = await res.text()
    console.log(`Status: ${res.status}`)
    try {
      const data = JSON.parse(text)
      if (data.error) {
        console.log('Error:', JSON.stringify(data.error, null, 2))
        return false
      }
      console.log('Response:', data.choices?.[0]?.message?.content)
      return true
    } catch {
      console.log('Raw response:', text.substring(0, 500))
      return false
    }
  } catch (e) {
    console.error('Failed:', e.message)
    return false
  }
}

async function testAudioInputImageUrlFormat() {
  console.log('\n=== Test 3: Audio input (image_url-style with audio MIME) ===')
  const wavBuffer = generateTestWav()
  const base64Audio = wavBuffer.toString('base64')

  try {
    const res = await fetch(`${BASE_URL}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: MODEL,
        messages: [
          {
            role: 'user',
            content: [
              {
                type: 'image_url',
                image_url: {
                  url: `data:audio/wav;base64,${base64Audio}`
                }
              },
              {
                type: 'text',
                text: 'This is a test audio. What do you hear? Just describe briefly.'
              }
            ]
          }
        ],
        max_tokens: 200
      })
    })

    const text = await res.text()
    console.log(`Status: ${res.status}`)
    try {
      const data = JSON.parse(text)
      if (data.error) {
        console.log('Error:', JSON.stringify(data.error, null, 2))
        return false
      }
      console.log('Response:', data.choices?.[0]?.message?.content)
      return true
    } catch {
      console.log('Raw response:', text.substring(0, 500))
      return false
    }
  } catch (e) {
    console.error('Failed:', e.message)
    return false
  }
}

async function testAudioInputGeminiNativeFormat() {
  console.log('\n=== Test 4: Audio input (Gemini-native inline_data format) ===')
  const wavBuffer = generateTestWav()
  const base64Audio = wavBuffer.toString('base64')

  try {
    // Try Gemini's native format via proxy - some proxies pass through
    const res = await fetch(`${BASE_URL}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: MODEL,
        messages: [
          {
            role: 'user',
            content: [
              {
                type: 'audio',
                audio: {
                  data: base64Audio,
                  mime_type: 'audio/wav'
                }
              },
              {
                type: 'text',
                text: 'This is a test audio. What do you hear? Just describe briefly.'
              }
            ]
          }
        ],
        max_tokens: 200
      })
    })

    const text = await res.text()
    console.log(`Status: ${res.status}`)
    try {
      const data = JSON.parse(text)
      if (data.error) {
        console.log('Error:', JSON.stringify(data.error, null, 2))
        return false
      }
      console.log('Response:', data.choices?.[0]?.message?.content)
      return true
    } catch {
      console.log('Raw response:', text.substring(0, 500))
      return false
    }
  } catch (e) {
    console.error('Failed:', e.message)
    return false
  }
}

async function main() {
  console.log('Testing Gemini 3.1 Flash Lite audio input support')
  console.log(`Proxy: ${BASE_URL}`)
  console.log(`Model: ${MODEL}`)

  const proxyUp = await testModelsEndpoint()
  if (!proxyUp) {
    console.log('\n❌ Proxy is not reachable. Make sure it is running on localhost:3000')
    return
  }

  const textOk = await testTextOnly()
  if (!textOk) {
    console.log('\n❌ Text-only request failed. Model may not be available.')
    return
  }

  console.log('\n--- Now testing audio input formats ---')

  const results = {
    'OpenAI input_audio format': await testAudioInputOpenAIFormat(),
    'image_url with audio MIME': await testAudioInputImageUrlFormat(),
    'Gemini native audio format': await testAudioInputGeminiNativeFormat()
  }

  console.log('\n=== Summary ===')
  for (const [name, success] of Object.entries(results)) {
    console.log(`  ${success ? '✅' : '❌'} ${name}`)
  }

  const anySuccess = Object.values(results).some(v => v)
  if (anySuccess) {
    console.log('\n✅ Gemini 3.1 Flash Lite SUPPORTS audio input via at least one format!')
  } else {
    console.log('\n❌ Gemini 3.1 Flash Lite does NOT support audio input through this proxy.')
    console.log('   The proxy may not forward audio content parts to the Gemini API.')
  }
}

main().catch(console.error)
