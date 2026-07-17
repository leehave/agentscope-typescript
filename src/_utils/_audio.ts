/**
 * Audio utilities shared across model providers.
 *
 * Port of agentscope._utils._audio
 */

/**
 * Build a 44-byte WAV/RIFF header for streaming PCM.
 *
 * Both RIFF and ``data`` chunk sizes are set to 0xFFFFFFFF since the
 * total length isn't known yet. This is sufficient for live decoding of
 * an open-ended stream.
 */
export function buildStreamingWavHeader(
  sampleRate = 24000,
  channels = 1,
  bitsPerSample = 16,
): Buffer {
  const byteRate = sampleRate * channels * bitsPerSample / 8;
  const blockAlign = channels * bitsPerSample / 8;

  const buf = Buffer.alloc(44);
  let offset = 0;

  // RIFF header
  buf.write('RIFF', offset); offset += 4;
  buf.writeUInt32LE(0xFFFFFFFF, offset); offset += 4; // RIFF size (unknown)
  buf.write('WAVE', offset); offset += 4;

  // fmt chunk
  buf.write('fmt ', offset); offset += 4;
  buf.writeUInt32LE(16, offset); offset += 4; // chunk size
  buf.writeUInt16LE(1, offset); offset += 2; // PCM
  buf.writeUInt16LE(channels, offset); offset += 2;
  buf.writeUInt32LE(sampleRate, offset); offset += 4;
  buf.writeUInt32LE(byteRate, offset); offset += 4;
  buf.writeUInt16LE(blockAlign, offset); offset += 2;
  buf.writeUInt16LE(bitsPerSample, offset); offset += 2;

  // data chunk
  buf.write('data', offset); offset += 4;
  buf.writeUInt32LE(0xFFFFFFFF, offset); // data size (unknown)

  return buf;
}
