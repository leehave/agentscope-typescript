/**
 * GeminiCredential — config for Google Gemini API.
 *
 * Port of agentscope.credential._gemini.GeminiCredential
 */

import { CredentialBase } from './base.js';

export class GeminiCredential extends CredentialBase {
  readonly type = 'gemini_credential';

  apiKey: string;

  constructor(params: {
    apiKey: string;
    name?: string;
    id?: string;
  }) {
    super(params.name, params.id);
    this.apiKey = params.apiKey;
  }

  static override async getChatModelClass(): Promise<new (...args: never[]) => unknown> {
    const { GeminiChatModel } = await import('../model/gemini.js');
    return GeminiChatModel;
  }

  static override getEmbeddingModelClass() {
    return undefined;
  }

  override toJSON(): Record<string, unknown> {
    return {
      ...super.toJSON(),
      apiKey: this.apiKey,
    };
  }
}
