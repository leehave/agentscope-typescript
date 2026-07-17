/**
 * DeepSeekCredential — config for DeepSeek API.
 *
 * Port of agentscope.credential._deepseek.DeepSeekCredential
 */

import { CredentialBase } from './base.js';

const DEFAULT_BASE_URL = 'https://api.deepseek.com';

export class DeepSeekCredential extends CredentialBase {
  readonly type = 'deepseek_credential';

  apiKey: string;
  baseUrl: string;

  constructor(params: {
    apiKey: string;
    name?: string;
    id?: string;
    baseUrl?: string;
  }) {
    super(params.name, params.id);
    this.apiKey = params.apiKey;
    this.baseUrl = params.baseUrl ?? DEFAULT_BASE_URL;
  }

  static override async getChatModelClass(): Promise<new (...args: never[]) => unknown> {
    const { DeepSeekChatModel } = await import('../model/deepseek.js');
    return DeepSeekChatModel;
  }

  override toJSON(): Record<string, unknown> {
    return {
      ...super.toJSON(),
      apiKey: this.apiKey,
      baseUrl: this.baseUrl,
    };
  }
}
