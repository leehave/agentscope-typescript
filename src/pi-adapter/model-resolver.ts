/**
 * Maps island-agent credential objects to pi-ai Model instances.
 */

import type { Model, Api } from '@earendil-works/pi-ai';
import { getBuiltinModel, getBuiltinModels } from '@earendil-works/pi-ai/providers/all';
import type { Credential } from '../model/base.js';

// ─── Provider list ──────────────────────────────────────────

/** pi-ai builtin provider IDs to search when resolving a model. */
const SEARCH_PROVIDERS = [
  'openai',
  'anthropic',
  'deepseek',
  'google',
  'moonshotai-cn',
  'xai',
] as const;

// ─── Model resolution ───────────────────────────────────────

export interface ResolvedModel {
  /** The pi-ai Model instance (undefined if not found in builtin catalog). */
  model?: Model<Api>;
  /** The pi-ai provider ID string. */
  provider: string;
  /** API key for the provider. */
  apiKey?: string;
  /** baseUrl override if the credential specifies one. */
  baseUrl?: string;
}

/**
 * Resolve a model ID to a pi-ai builtin Model.
 *
 * Searches across known pi-ai providers (OpenAI, Anthropic, DeepSeek,
 * Gemini, Moonshot, xAI). Returns the first match.
 *
 * If the model is not found in pi-ai's catalog, returns `model: undefined`.
 * Callers should fall back to island-agent's ChatModelBase subclasses.
 */
export function resolveModel(
  credential: Credential,
  modelId: string,
): ResolvedModel {
  const apiKey = credential.apiKey;
  const baseUrl = credential.baseUrl;

  for (const provider of SEARCH_PROVIDERS) {
    const model = getBuiltinModel(provider as never, modelId as never) as unknown as Model<Api> | undefined;
    if (model) {
      return { model, provider, apiKey, baseUrl };
    }
  }

  return { provider: 'unknown', apiKey, baseUrl };
}

/**
 * Check if a model ID is natively supported by pi-ai.
 */
export function isProviderSupported(modelId: string): boolean {
  for (const provider of SEARCH_PROVIDERS) {
    const model = getBuiltinModel(provider as never, modelId as never);
    if (model) return true;
  }
  return false;
}

/**
 * List available model IDs across all pi-ai builtin providers.
 */
export function listProviderModels(): string[] {
  const ids = new Set<string>();
  for (const provider of SEARCH_PROVIDERS) {
    try {
      const models = getBuiltinModels(provider as never) as unknown as Model<Api>[];
      for (const m of models) {
        ids.add(m.id);
      }
    } catch {
      // Skip providers that fail
    }
  }
  return [...ids];
}
