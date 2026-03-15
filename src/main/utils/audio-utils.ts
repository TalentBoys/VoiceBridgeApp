// PCM audio conversion utilities

// Convert Float32 samples (-1.0 to 1.0) to Int16 PCM buffer
export function float32ToInt16(float32Array: Float32Array): Int16Array {
  const int16Array = new Int16Array(float32Array.length)
  for (let i = 0; i < float32Array.length; i++) {
    const sample = Math.max(-1, Math.min(1, float32Array[i]))
    int16Array[i] = sample < 0 ? sample * 0x8000 : sample * 0x7fff
  }
  return int16Array
}

// Convert Int16 PCM buffer to Float32 samples
export function int16ToFloat32(int16Array: Int16Array): Float32Array {
  const float32Array = new Float32Array(int16Array.length)
  for (let i = 0; i < int16Array.length; i++) {
    float32Array[i] = int16Array[i] / 0x8000
  }
  return float32Array
}

// Encode Int16 PCM buffer to base64 string
export function int16ToBase64(int16Array: Int16Array): string {
  const buffer = Buffer.from(int16Array.buffer)
  return buffer.toString('base64')
}

// Decode base64 string to Int16 PCM buffer
export function base64ToInt16(base64: string): Int16Array {
  const buffer = Buffer.from(base64, 'base64')
  return new Int16Array(buffer.buffer, buffer.byteOffset, buffer.length / 2)
}

// Resample audio from one sample rate to another (simple linear interpolation)
export function resample(
  input: Float32Array,
  inputSampleRate: number,
  outputSampleRate: number
): Float32Array {
  if (inputSampleRate === outputSampleRate) {
    return input
  }

  const ratio = inputSampleRate / outputSampleRate
  const outputLength = Math.round(input.length / ratio)
  const output = new Float32Array(outputLength)

  for (let i = 0; i < outputLength; i++) {
    const srcIndex = i * ratio
    const srcIndexFloor = Math.floor(srcIndex)
    const srcIndexCeil = Math.min(srcIndexFloor + 1, input.length - 1)
    const fraction = srcIndex - srcIndexFloor

    output[i] = input[srcIndexFloor] * (1 - fraction) + input[srcIndexCeil] * fraction
  }

  return output
}
