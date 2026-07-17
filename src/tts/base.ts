/**
 * TTSModelBase — abstract base for all TTS model implementations.
 *
 * Port of agentscope.tts._tts_base.TTSModelBase
 */

import type { CredentialBase } from '../credential/base.js';
import type { TTSResponse } from './response.js';
import type { TTSModelCard } from './model-card.js';

export interface TTSModelParams {
  [key: string]: unknown;
}

export abstract class TTSModelBase {
  credential: CredentialBase;
  model: string;
  parameters: TTSModelParams;
  stream: boolean;
  realtime = false;

  constructor(
    credential: CredentialBase,
    model: string,
    parameters?: TTSModelParams,
    stream = true,
  ) {
    this.credential = credential;
    this.model = model;
    this.parameters = parameters ?? {};
    this.stream = stream;
  }

  async connect(): Promise<void> {
    return;
  }

  async close(): Promise<void> {
    return;
  }

  async push(
    _text: string,
    _kwargs?: Record<string, unknown>,
  ): Promise<TTSResponse> {
    const { TTSResponse } = await import('./response.js');
    return new TTSResponse({ content: null });
  }

  abstract synthesize(
    text?: string,
    ...args: unknown[]
  ): Promise<TTSResponse | AsyncGenerator<TTSResponse, void, unknown>>;

  static listModels(
    _customYamlDir?: string,
  ): TTSModelCard[] {
    return [];
  }
}
