/**
 * AnthropicCredential — config for Anthropic API.
 *
 * Port of agentscope.credential._anthropic.AnthropicCredential
 */

import { CredentialBase } from './base.js';

export class AnthropicCredential extends CredentialBase {
  readonly type = 'anthropic_credential';

  apiKey: string;
  baseUrl?: string;

  constructor(params: {
    apiKey: string;
    name?: string;
    id?: string;
    baseUrl?: string;
  }) {
    super(params.name, params.id);
    this.apiKey = params.apiKey;
    this.baseUrl = params.baseUrl;
  }

  static override async getChatModelClass(): Promise<new (...args: never[]) => unknown> {
    const { AnthropicChatModel } = await import('../model/anthropic.js');
    return AnthropicChatModel;
  }

  override toJSON(): Record<string, unknown> {
    return {
      ...super.toJSON(),
      apiKey: this.apiKey,
      baseUrl: this.baseUrl,
    };
  }
}
