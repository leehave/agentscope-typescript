/**
 * CredentialFactory — registry and deserializer for CredentialBase subclasses.
 *
 * Port of agentscope.credential._factory.CredentialFactory
 */

import type { CredentialBase } from './base.js';
import { AnthropicCredential } from './anthropic.js';
import { DashScopeCredential } from './dashscope.js';
import { DeepSeekCredential } from './deepseek.js';
import { GeminiCredential } from './gemini.js';
import { MoonshotCredential } from './moonshot.js';
import { OllamaCredential } from './ollama.js';
import { OpenAICredential } from './openai.js';
import { XAICredential } from './xai.js';

/** Constructor type — loosened for type-erased registry storage. */
type CredentialCtor = new (...args: any[]) => CredentialBase;

export class CredentialFactory {
  /** Pre-registered built-in credential classes. */
  private static _classes: CredentialCtor[] = [
    AnthropicCredential,
    DashScopeCredential,
    DeepSeekCredential,
    GeminiCredential,
    MoonshotCredential,
    OllamaCredential,
    OpenAICredential,
    XAICredential,
  ];

  // ── Registration ──────────────────────────────────────────

  /**
   * Register a custom CredentialBase subclass.
   * The class must have a `type` property with a unique literal value.
   */
  static registerCredential(cls: CredentialCtor): void {
    if (this._classes.includes(cls)) return;
    this._classes.push(cls);
  }

  // ── Lookup ────────────────────────────────────────────────

  /**
   * Return the credential class for the given type discriminator, or undefined.
   */
  static getCredentialClass(type: string): CredentialCtor | undefined {
    for (const cls of this._classes) {
      // Peek at the instance-level `type` property defined on the class
      const typeVal = this._getTypeForClass(cls);
      if (typeVal === type) return cls;
    }
    return undefined;
  }

  /** Return all registered credential constructors. */
  static listClasses(): CredentialCtor[] {
    return [...this._classes];
  }

  /**
   * Return the concrete `type` discriminator for a registered class.
   */
  static getTypeForClass(cls: CredentialCtor): string | undefined {
    return this._getTypeForClass(cls);
  }

  /**
   * Extract the `type` discriminator from a credential class prototype.
   */
  private static _getTypeForClass(cls: CredentialCtor): string | undefined {
    const proto = cls.prototype as CredentialBase;
    const desc = Object.getOwnPropertyDescriptor(proto, 'type');
    return desc?.value as string | undefined;
  }

  // ── Deserialization ───────────────────────────────────────

  /**
   * Deserialize a credential from a plain JSON object (e.g. from storage).
   *
   * Expects `data.type` to match a registered discriminator.
   */
  static fromDict<T extends CredentialBase = CredentialBase>(
    data: Record<string, unknown>,
  ): T {
    const type = data.type as string | undefined;
    if (!type) {
      throw new Error(
        `CredentialFactory.fromDict: missing "type" field in data`,
      );
    }
    const cls = this.getCredentialClass(type);
    if (!cls) {
      throw new Error(
        `CredentialFactory.fromDict: unknown credential type "${type}". `
        + `Registered types: ${this.listClasses().map((c) => {
          return this.getTypeForClass(c) ?? '?';
        }).join(', ')}`,
      );
    }
    return new cls(data as never) as T;
  }

  // ── Schema ────────────────────────────────────────────────

  /**
   * Return minimal JSON schemas for all registered credential types.
   * Used by UI forms to render credential config panels dynamically.
   */
  static listSchemas(): Record<string, unknown>[] {
    return this._classes.map((cls) => {
      const typeValue = this.getTypeForClass(cls) ?? 'unknown';
      return {
        type: typeValue,
        className: cls.name,
        fields: this._inferFields(cls),
      };
    });
  }

  /**
   * Infer fields from a credential class.
   * Creates a minimal instance and reflects its own enumerable keys.
   */
  private static _inferFields(cls: CredentialCtor): Record<string, unknown>[] {
    const sample = new cls({} as never) as unknown as Record<string, unknown>;
    const keys = Object.keys(sample).filter(
      (k) => k !== 'id' && k !== 'name' && k !== 'type',
    );
    return keys.map((k) => ({
      key: k,
      type: typeof (sample as unknown as Record<string, unknown>)[k],
    }));
  }
}
