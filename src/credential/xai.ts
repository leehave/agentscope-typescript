/**
 * XAICredential — config for xAI API (Grok).
 *
 * Port of agentscope.credential._xai.XAICredential
 */

import { CredentialBase } from './base.js';

export class XAICredential extends CredentialBase {
  readonly type = 'xai_credential';

  apiKey: string;
  apiHost: string;

  constructor(params: {
    apiKey: string;
    name?: string;
    id?: string;
    apiHost?: string;
  }) {
    super(params.name, params.id);
    this.apiKey = params.apiKey;
    this.apiHost = params.apiHost ?? 'api.x.ai';
  }

  static override async getChatModelClass(): Promise<new (...args: never[]) => unknown> {
    const { XAIChatModel } = await import('../model/xai.js');
    return XAIChatModel;
  }

  override toJSON(): Record<string, unknown> {
    return {
      ...super.toJSON(),
      apiKey: this.apiKey,
      apiHost: this.apiHost,
    };
  }
}
