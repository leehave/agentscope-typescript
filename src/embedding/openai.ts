/**
 * OpenAIEmbeddingModel — text embeddings via the OpenAI API.
 *
 * Port of agentscope.embedding._openai._model.OpenAIEmbeddingModel
 */

import OpenAI from 'openai';
import { EmbeddingModelBase } from './base.js';
import type { EmbeddingResponse } from './response.js';
import { createEmbeddingResponse } from './response.js';
import type { EmbeddingCacheBase } from './cache-base.js';

export interface OpenAIEmbeddingModelOpts {
  apiKey: string;
  model: string;
  dimensions: number;
  baseUrl?: string;
  organization?: string;
  passDimensions?: boolean;
  batchSize?: number;
  contextSize?: number;
  maxRetries?: number;
  retryDelay?: number;
  embeddingCache?: EmbeddingCacheBase;
}

export class OpenAIEmbeddingModel extends EmbeddingModelBase {
  private _client: OpenAI;
  private _model: string;
  private _passDimensions: boolean;
  private _embeddingCache?: EmbeddingCacheBase;

  constructor(opts: OpenAIEmbeddingModelOpts) {
    const {
      apiKey,
      model,
      dimensions,
      baseUrl,
      organization,
      passDimensions = true,
      batchSize = 2048,
      contextSize = 8191,
      maxRetries = 3,
      retryDelay = 1,
      embeddingCache,
    } = opts;

    super({ dimensions, contextSize, batchSize, maxRetries, retryDelay });

    this._client = new OpenAI({ apiKey, baseURL: baseUrl, organization });
    this._model = model;
    this._passDimensions = passDimensions;
    this._embeddingCache = embeddingCache;
  }

  protected getRetryableExceptions(): ((err: unknown) => boolean)[] {
    return [
      (err) => err instanceof OpenAI.APIConnectionError,
      (err) => err instanceof OpenAI.RateLimitError,
      (err) => err instanceof OpenAI.InternalServerError,
      (err) =>
        err instanceof Error &&
        (err.name === 'AbortError' || err.message.includes('timeout')),
    ];
  }

  protected async _callApi(inputs: string[]): Promise<EmbeddingResponse> {
    const apiParams: Record<string, unknown> = {
      input: inputs,
      model: this._model,
      encoding_format: 'float',
    };
    if (this._passDimensions) {
      apiParams.dimensions = this.dimensions;
    }

    // Check cache
    if (this._embeddingCache) {
      const cacheKey = JSON.stringify(apiParams);
      const cached = await this._embeddingCache.retrieve(cacheKey);
      if (cached) {
        return createEmbeddingResponse({
          embeddings: cached,
          usage: { tokens: 0, time: 0 },
          source: 'cache',
        });
      }
    }

    const start = performance.now();
    const response = await this._client.embeddings.create(
      apiParams as unknown as OpenAI.EmbeddingCreateParams,
    );
    const elapsed = (performance.now() - start) / 1000;

    // Build result preserving input order
    const embeddings: number[][] = new Array(inputs.length);
    for (const item of response.data) {
      const index = item.index;
      if (index >= 0 && index < inputs.length) {
        embeddings[index] = item.embedding;
      }
    }

    // Store in cache
    if (this._embeddingCache) {
      const cacheKey = JSON.stringify(apiParams);
      await this._embeddingCache.store(embeddings, cacheKey);
    }

    return createEmbeddingResponse({
      embeddings,
      usage: { tokens: response.usage?.total_tokens ?? 0, time: elapsed },
    });
  }
}
