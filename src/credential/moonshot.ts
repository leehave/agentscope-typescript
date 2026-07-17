/**
 * MoonshotCredential — config for Moonshot AI API.
 *
 * Port of agentscope.credential._moonshot.MoonshotCredential
 */

import { CredentialBase } from './base.js';

const DEFAULT_BASE_URL = 'https://api.moonshot.cn/v1';

export class MoonshotCredential extends CredentialBase {
  readonly type = 'moonshot_credential';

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
    const { MoonshotChatModel } = await import('../model/moonshot.js');
    return MoonshotChatModel;
  }

  override toJSON(): Record<string, unknown> {
    return {
      ...super.toJSON(),
      apiKey: this.apiKey,
      baseUrl: this.baseUrl,
    };
  }
}
