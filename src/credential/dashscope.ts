/**
 * DashScopeCredential — config for DashScope (Alibaba) API.
 *
 * Port of agentscope.credential._dashscope.DashScopeCredential
 */

import { CredentialBase } from './base.js';

const DEFAULT_BASE_URL = 'https://dashscope.aliyuncs.com/compatible-mode/v1';

export class DashScopeCredential extends CredentialBase {
  readonly type = 'dashscope_credential';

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
    const { DashScopeChatModel } = await import('../model/dashscope.js');
    return DashScopeChatModel;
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
      baseUrl: this.baseUrl,
    };
  }
}
