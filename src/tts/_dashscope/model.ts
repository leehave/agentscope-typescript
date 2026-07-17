/**
 * DashScopeTTSModel — DashScope MultiModalConversation API implementation.
 *
 * Port of agentscope.tts._dashscope._model.DashScopeTTSModel
 * Uses direct HTTP calls instead of the Python dashscope SDK.
 */

import { TTSModelBase } from '../base.js';
import { TTSResponse, TTSUsage } from '../response.js';
import { createDataBlock } from '../../types/content-block.js';
import type { DashScopeCredential } from '../../credential/dashscope.js';

const SAMPLE_RATE = 24000;
const CHANNELS = 1;
const BITS_PER_SAMPLE = 16;
const DEFAULT_MEDIA_TYPE = 'audio/wav';

const DASHSCOPE_API_URL =
  'https://dashscope.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation';

export class DashScopeTTSModel extends TTSModelBase {
  type: 'dashscope_tts' = 'dashscope_tts';
  realtime = false;
  declare credential: DashScopeCredential;

  constructor(
    credential: DashScopeCredential,
    model = 'qwen3-tts-flash',
    parameters?: Record<string, unknown>,
    stream = true,
  ) {
    super(credential, model, parameters, stream);
  }

  async synthesize(
    text?: string,
    ..._args: unknown[]
  ): Promise<TTSResponse | AsyncGenerator<TTSResponse, void, unknown>> {
    if (!text) {
      return new TTSResponse({ content: null });
    }

    const voice = (this.parameters.voice as string) ?? 'Cherry';

    if (this.stream) {
      return this._stream(text, voice);
    }

    return this._aggregate(text, voice);
  }

  private async _aggregate(
    text: string,
    voice: string,
  ): Promise<TTSResponse> {
    const startTime = Date.now();
    const baseUrl = this.credential.baseUrl.endsWith('/v1')
      ? this.credential.baseUrl.replace('/v1', '')
      : this.credential.baseUrl;
    const apiUrl = `${baseUrl}/api/v1/services/aigc/multimodal-generation/generation`;

    // Use streaming for reliable chunked parsing, but aggregate at the end
    const response = await fetch(apiUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.credential.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: this.model,
        input: { text },
        parameters: { voice },
        stream: true,
      }),
    });

    if (!response.ok) {
      const errText = await response.text();
      throw new Error(`DashScope TTS API error (${response.status}): ${errText}`);
    }

    const audioChunks: Uint8Array[] = [];
    const fullText = await response.text();

    // Parse SSE lines
    const lines = fullText.split('\n');
    for (const line of lines) {
      if (!line.startsWith('data:')) continue;
      const data = line.slice(5).trim();
      if (data === '[DONE]') break;
      try {
        const parsed = JSON.parse(data);
        const audioB64 = parsed?.output?.audio?.data;
        if (audioB64) {
          audioChunks.push(Buffer.from(audioB64, 'base64'));
        }
      } catch {
        // skip unparseable lines
      }
    }

    const elapsed = (Date.now() - startTime) / 1000;

    // Build WAV from raw PCM
    const wav = this._buildWav(Buffer.concat(audioChunks));

    return new TTSResponse({
      content: createDataBlock(
        {
          type: 'base64',
          data: wav.toString('base64'),
          mediaType: DEFAULT_MEDIA_TYPE,
        },
      ),
      usage: new TTSUsage({ inputTokens: 0, outputTokens: 0, time: elapsed }),
    });
  }

  private _stream(
    text: string,
    voice: string,
  ): AsyncGenerator<TTSResponse, void, unknown> {
    const self = this;

    async function* gen(): AsyncGenerator<TTSResponse, void, unknown> {
      const startTime = Date.now();
      const baseUrl = self.credential.baseUrl.endsWith('/v1')
        ? self.credential.baseUrl.replace('/v1', '')
        : self.credential.baseUrl;
      const apiUrl = `${baseUrl}/api/v1/services/aigc/multimodal-generation/generation`;

      const response = await fetch(apiUrl, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${self.credential.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: self.model,
          input: { text },
          parameters: { voice },
          stream: true,
        }),
      });

      if (!response.ok) {
        const errText = await response.text();
        throw new Error(
          `DashScope TTS API error (${response.status}): ${errText}`,
        );
      }

      let headerSent = false;
      let pending: TTSResponse | null = null;

      const reader = response.body!.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';

        for (const line of lines) {
          if (!line.startsWith('data:')) continue;
          const data = line.slice(5).trim();
          if (data === '[DONE]') break;
          try {
            const parsed = JSON.parse(data);
            const audioB64 = parsed?.output?.audio?.data;
            if (!audioB64) continue;

            const deltaBytes = Buffer.from(audioB64, 'base64');
            if (deltaBytes.length === 0) continue;

            let payload: Buffer;
            if (!headerSent) {
              // First chunk gets a streaming WAV header
              const { buildStreamingWavHeader } = await import(
                '../../_utils/_audio.js'
              );
              payload = Buffer.concat([
                buildStreamingWavHeader(SAMPLE_RATE, CHANNELS, BITS_PER_SAMPLE),
                deltaBytes,
              ]);
              headerSent = true;
            } else {
              payload = deltaBytes;
            }

            if (pending !== null) {
              yield pending;
            }
            pending = new TTSResponse({
              content: createDataBlock(
                {
                  type: 'base64',
                  data: payload.toString('base64'),
                  mediaType: DEFAULT_MEDIA_TYPE,
                },
              ),
              isLast: false,
            });
          } catch {
            // skip unparseable lines
          }
        }
      }

      const elapsed = (Date.now() - startTime) / 1000;

      if (pending !== null) {
        pending.isLast = true;
        pending.usage = new TTSUsage({
          inputTokens: 0,
          outputTokens: 0,
          time: elapsed,
        });
        yield pending;
      } else {
        yield new TTSResponse({
          content: null,
          isLast: true,
          usage: new TTSUsage({
            inputTokens: 0,
            outputTokens: 0,
            time: elapsed,
          }),
        });
      }
    }

    return gen();
  }

  private _buildWav(audioData: Buffer): Buffer {
    const buf = Buffer.alloc(44 + audioData.length);
    let offset = 0;

    // RIFF header
    buf.write('RIFF', offset); offset += 4;
    buf.writeUInt32LE(36 + audioData.length, offset); offset += 4;
    buf.write('WAVE', offset); offset += 4;

    // fmt chunk
    buf.write('fmt ', offset); offset += 4;
    buf.writeUInt32LE(16, offset); offset += 4; // chunk size
    buf.writeUInt16LE(1, offset); offset += 2; // PCM
    buf.writeUInt16LE(CHANNELS, offset); offset += 2;
    buf.writeUInt32LE(SAMPLE_RATE, offset); offset += 4;
    const byteRate = SAMPLE_RATE * CHANNELS * BITS_PER_SAMPLE / 8;
    buf.writeUInt32LE(byteRate, offset); offset += 4;
    const blockAlign = CHANNELS * BITS_PER_SAMPLE / 8;
    buf.writeUInt16LE(blockAlign, offset); offset += 2;
    buf.writeUInt16LE(BITS_PER_SAMPLE, offset); offset += 2;

    // data chunk
    buf.write('data', offset); offset += 4;
    buf.writeUInt32LE(audioData.length, offset); offset += 4;

    // PCM data
    audioData.copy(buf, offset);

    return buf;
  }
}
