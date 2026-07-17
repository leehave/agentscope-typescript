/**
 * OllamaCredential — config for Ollama (local) server.
 *
 * Port of agentscope.credential._ollama.OllamaCredential
 */

import { CredentialBase } from './base.js';

export class OllamaCredential extends CredentialBase {
  readonly type = 'ollama_credential';

  host?: string;

  constructor(params: {
    host?: string;
    name?: string;
    id?: string;
  }) {
    super(params.name, params.id);
    this.host = params.host;
  }

  static override async getChatModelClass(): Promise<new (...args: never[]) => unknown> {
    const { OllamaChatModel } = await import('../model/ollama.js');
    return OllamaChatModel;
  }

  static override getEmbeddingModelClass() {
    return undefined;
  }

  override toJSON(): Record<string, unknown> {
    return {
      ...super.toJSON(),
      host: this.host,
    };
  }
}
