/**
 * OpenAITTSModel — OpenAI Audio Speech API implementation.
 *
 * Port of agentscope.tts._openai._model.OpenAITTSModel
 */

import { TTSModelBase } from '../base.js';
import { TTSResponse, TTSUsage } from '../response.js';
import { createDataBlock } from '../../types/content-block.js';
import type { OpenAICredential } from '../../credential/openai.js';

const MEDIA_TYPES: Record<string, string> = {
  mp3: 'audio/mpeg',
  opus: 'audio/opus',
  aac: 'audio/aac',
  flac: 'audio/flac',
  wav: 'audio/wav',
  pcm: 'audio/pcm',
};

const DEFAULT_RESPONSE_FORMAT = 'mp3';

export class OpenAITTSModel extends TTSModelBase {
  type: 'openai_tts' = 'openai_tts';
  realtime = false;
  declare credential: OpenAICredential;

  constructor(
    credential: OpenAICredential,
    model = 'tts-1',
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

    const { default: OpenAI } = await import('openai');

    const client = new OpenAI({
      apiKey: this.credential.apiKey,
      ...(this.credential.organization
        ? { organization: this.credential.organization }
        : {}),
      ...(this.credential.baseUrl
        ? { baseURL: this.credential.baseUrl }
        : {}),
    });

    const responseFormat =
      (this.parameters.responseFormat as string) ?? DEFAULT_RESPONSE_FORMAT;
    const mediaType = MEDIA_TYPES[responseFormat] ?? MEDIA_TYPES[DEFAULT_RESPONSE_FORMAT];
    const voice = (this.parameters.voice as string) ?? 'alloy';
    const instructions = this.parameters.instructions as string | undefined;

    const requestKwargs: Record<string, unknown> = {
      model: this.model,
      voice,
      input: text,
      response_format: responseFormat,
    };
    if (instructions) {
      requestKwargs.instructions = instructions;
    }

    if (this.stream) {
      return this._stream(client, mediaType, requestKwargs);
    }

    return this._aggregate(client, mediaType, requestKwargs);
  }

  private async _aggregate(
    client: import('openai').OpenAI,
    mediaType: string,
    requestKwargs: Record<string, unknown>,
  ): Promise<TTSResponse> {
    const startTime = Date.now();
    const response = await client.audio.speech.create(
      requestKwargs as any,

    );
    const audioBuffer = Buffer.from(await response.arrayBuffer());
    const elapsed = (Date.now() - startTime) / 1000;

    return new TTSResponse({
      content: createDataBlock(
        { type: 'base64', data: audioBuffer.toString('base64'), mediaType },
      ),
      usage: new TTSUsage({ inputTokens: 0, outputTokens: 0, time: elapsed }),
    });
  }

  private async _stream(
    client: import('openai').OpenAI,
    mediaType: string,
    requestKwargs: Record<string, unknown>,
  ): Promise<AsyncGenerator<TTSResponse, void, unknown>> {
    const self = this;

    async function* gen(): AsyncGenerator<TTSResponse, void, unknown> {
      const startTime = Date.now();
      const response = await client.audio.speech.create(
        requestKwargs as any,
      );

      let pending: TTSResponse | null = null;

      const reader = response.body?.getReader();
      if (!reader) {
        throw new Error('No response body stream available from OpenAI TTS');
      }

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value || value.length === 0) continue;

        if (pending !== null) {
          yield pending;
        }

        pending = new TTSResponse({
          content: createDataBlock(
            { type: 'base64', data: Buffer.from(value).toString('base64'), mediaType },
          ),
          isLast: false,
        });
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
}
