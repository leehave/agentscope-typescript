/**
 * CredentialBase — abstract base for all provider credentials.
 *
 * Port of agentscope.credential._base.CredentialBase
 */

import { generateId } from '../utils/id.js';
import type { TTSModelBase } from '../tts/base.js';
import type { TTSModelCard } from '../tts/model-card.js';

/** Minimal model-card shape. */
export interface ModelCard {
  modelId: string;
  provider: string;
  description?: string;
  [key: string]: unknown;
}

/** Minimal embedding-model shape. */
export interface EmbeddingModelBase {
  [key: string]: unknown;
}

// ── CredentialBase ──────────────────────────────────────────

export abstract class CredentialBase {
  /** Auto-generated unique identifier. */
  readonly id: string;

  /** User-facing display name. */
  name: string;

  /** Discriminator literal (e.g. "openai_credential"). */
  abstract readonly type: string;

  constructor(name?: string, id?: string) {
    this.id = id ?? generateId();
    this.name = name ?? '';
  }

  /**
   * Return the ChatModelBase constructor that consumes this credential.
   * Subclasses MUST override. Uses dynamic import to avoid circular deps.
   */
  static async getChatModelClass(): Promise<new (...args: never[]) => unknown> {
    throw new Error(`${this.name} must implement getChatModelClass()`);
  }

  /**
   * Return TTS model constructors supported by this credential.
   * Default: none.
   */
  static getTTSModelClasses(): (new (...args: never[]) => TTSModelBase)[] {
    return [];
  }

  /**
   * List candidate TTS models (delegates to TTS model classes).
   */
  static listTTSModels(): TTSModelCard[] {
    const cards: TTSModelCard[] = [];
    for (const ttsCls of this.getTTSModelClasses()) {
      const lm = (ttsCls as unknown as { listModels(): TTSModelCard[] }).listModels();
      cards.push(...lm);
    }
    return cards;
  }

  /**
   * List candidate chat models (delegates to the model class).
   */
  static async listModels(): Promise<ModelCard[]> {
    const modelCls = await this.getChatModelClass();
    const lm = modelCls as unknown as { listModels(): ModelCard[] };
    return lm.listModels();
  }

  /**
   * Return the matching EmbeddingModelBase constructor, or undefined.
   */
  static getEmbeddingModelClass():
    | (new (...args: never[]) => EmbeddingModelBase)
    | undefined {
    return undefined;
  }

  /**
   * Serialize to a plain JSON object (for storage / transport).
   */
  toJSON(): Record<string, unknown> {
    return {
      id: this.id,
      name: this.name,
      type: this.type,
    };
  }
}
