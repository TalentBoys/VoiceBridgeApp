/**
 * Encode a Float32Array of audio samples into a base64-encoded WAV file.
 * Produces a mono 16-bit PCM WAV.
 */
export function encodeWavBase64(samples: Float32Array, sampleRate: number): string {
  const numSamples = samples.length
  const bytesPerSample = 2 // 16-bit
  const dataSize = numSamples * bytesPerSample
  const buffer = new ArrayBuffer(44 + dataSize)
  const view = new DataView(buffer)

  // RIFF header
  writeString(view, 0, 'RIFF')
  view.setUint32(4, 36 + dataSize, true)
  writeString(view, 8, 'WAVE')

  // fmt chunk
  writeString(view, 12, 'fmt ')
  view.setUint32(16, 16, true)            // chunk size
  view.setUint16(20, 1, true)             // PCM format
  view.setUint16(22, 1, true)             // mono
  view.setUint32(24, sampleRate, true)    // sample rate
  view.setUint32(28, sampleRate * bytesPerSample, true) // byte rate
  view.setUint16(32, bytesPerSample, true) // block align
  view.setUint16(34, 16, true)            // bits per sample

  // data chunk
  writeString(view, 36, 'data')
  view.setUint32(40, dataSize, true)

  // Convert Float32 → Int16
  let offset = 44
  for (let i = 0; i < numSamples; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]))
    const val = s < 0 ? s * 0x8000 : s * 0x7FFF
    view.setInt16(offset, val, true)
    offset += 2
  }

  // Base64 encode
  const bytes = new Uint8Array(buffer)
  let binary = ''
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i])
  }
  return btoa(binary)
}

function writeString(view: DataView, offset: number, str: string) {
  for (let i = 0; i < str.length; i++) {
    view.setUint8(offset + i, str.charCodeAt(i))
  }
}

/**
 * Encode a Float32Array of audio samples into a base64-encoded raw PCM16 LE string.
 * No WAV header — suitable for feeding directly into AudioRecorderState.write_chunk().
 * Applies peak normalization to ~90% of full scale to ensure audible recordings.
 */
export function encodePcm16Base64(samples: Float32Array): string {
  // Find peak amplitude
  let peak = 0
  for (let i = 0; i < samples.length; i++) {
    const abs = Math.abs(samples[i])
    if (abs > peak) peak = abs
  }
  // Normalize to 90% of full scale (avoid clipping)
  const gain = peak > 0.001 ? 0.9 / peak : 1

  const buffer = new ArrayBuffer(samples.length * 2)
  const view = new DataView(buffer)
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i] * gain))
    const val = s < 0 ? s * 0x8000 : s * 0x7FFF
    view.setInt16(i * 2, val, true)
  }
  // Use Uint8Array + chunked String.fromCharCode to avoid stack overflow & slow concat
  const bytes = new Uint8Array(buffer)
  const chunks: string[] = []
  for (let i = 0; i < bytes.length; i += 8192) {
    chunks.push(String.fromCharCode(...bytes.subarray(i, Math.min(i + 8192, bytes.length))))
  }
  return btoa(chunks.join(''))
}

/**
 * Generate a base64-encoded silent PCM16 chunk of the given number of samples.
 * All samples are zero (silence).
 */
export function encodeSilencePcm16Base64(numSamples: number): string {
  // All zeros — PCM16 silence
  const buffer = new ArrayBuffer(numSamples * 2)
  const bytes = new Uint8Array(buffer) // already zeroed
  const chunks: string[] = []
  for (let i = 0; i < bytes.length; i += 8192) {
    chunks.push(String.fromCharCode(...bytes.subarray(i, Math.min(i + 8192, bytes.length))))
  }
  return btoa(chunks.join(''))
}

/**
 * Resolve ORT WASM paths for MicVAD.
 *
 * Tauri's WKWebView can't do dynamic `import()` of paths served by Vite dev middleware.
 * Workaround: fetch the .mjs glue code, create a blob: URL, and pass it as wasmPaths.mjs.
 * Blob URLs work with dynamic import() in WebKit.
 *
 * Returns an ortConfig callback to pass to MicVAD.new().
 */
let _cachedOrtWasmMjsBlobUrl: string | null = null

export async function getOrtWasmConfig(): Promise<{
  ortConfig: (ort: Record<string, unknown>) => void
}> {
  const basePath = import.meta.env.DEV ? '/@ort-wasm/' : '/'

  // Create a blob URL for the .mjs glue file (cached across calls)
  if (!_cachedOrtWasmMjsBlobUrl) {
    // The pre-bundled ORT inside vad-web uses "ort-wasm-simd-threaded.mjs"
    const mjsUrl = `${basePath}ort-wasm-simd-threaded.mjs`
    const res = await fetch(mjsUrl)
    if (!res.ok) throw new Error(`Failed to fetch ORT WASM glue: ${res.status} ${mjsUrl}`)
    const mjsCode = await res.text()
    const blob = new Blob([mjsCode], { type: 'application/javascript' })
    _cachedOrtWasmMjsBlobUrl = URL.createObjectURL(blob)
  }

  const mjsBlobUrl = _cachedOrtWasmMjsBlobUrl
  const wasmFileUrl = `${basePath}ort-wasm-simd-threaded.wasm`

  return {
    ortConfig: (ort: Record<string, unknown>) => {
      const env = ort.env as Record<string, unknown>
      const wasm = env.wasm as Record<string, unknown>
      wasm.numThreads = 1
      wasm.proxy = false
      wasm.wasmPaths = {
        mjs: mjsBlobUrl,
        wasm: wasmFileUrl,
      }
    },
  }
}
