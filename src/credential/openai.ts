/**
 * OpenAICredential — config for OpenAI-compatible API endpoints.
 *
 * Port of agentscope.credential._openai.OpenAICredential
 */

import { CredentialBase } from './base.js';

export class OpenAICredential extends CredentialBase {
  readonly type = 'openai_credential';

  apiKey: string;
  organization?: string;
  baseUrl?: string;

  constructor(params: {
    apiKey: string;
    name?: string;
    id?: string;
    organization?: string;
    baseUrl?: string;
  }) {
    super(params.name, params.id);
    this.apiKey = params.apiKey;
    this.organization = params.organization;
    this.baseUrl = params.baseUrl;
  }

  static override async getChatModelClass(): Promise<new (...args: never[]) => unknown> {
    const { OpenAIChatModel } = await import('../model/openai.js');
    return OpenAIChatModel;
  }

  static override getEmbeddingModelClass() {
    return undefined;
  }

  static override getTTSModelClasses() {
    return [];
  }

  override toJSON(): Record<string, unknown> {
    return {
      ...super.toJSON(),
      apiKey: this.apiKey,
      organization: this.organization,
      baseUrl: this.baseUrl,
    };
  }
}
