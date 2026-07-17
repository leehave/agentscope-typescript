/**
 * DashScopeEmbeddingModel — text embeddings via Alibaba DashScope API.
 *
 * Port of agentscope.embedding._dashscope._model.DashScopeEmbeddingModel
 * Uses the OpenAI-compatible endpoint under the hood.
 */

import OpenAI from 'openai';
import { EmbeddingModelBase } from './base.js';
import type { EmbeddingResponse } from './response.js';
import { createEmbeddingResponse } from './response.js';
import type { EmbeddingCacheBase } from './cache-base.js';

export interface DashScopeEmbeddingModelOpts {
  apiKey: string;
  model: string;
  dimensions: number;
  baseUrl?: string;
  batchSize?: number;
  contextSize?: number;
  maxRetries?: number;
  retryDelay?: number;
  embeddingCache?: EmbeddingCacheBase;
}

const DEFAULT_BASE_URL = 'https://dashscope.aliyuncs.com/compatible-mode/v1';

export class DashScopeEmbeddingModel extends EmbeddingModelBase {
  private _client: OpenAI;
  private _model: string;
  private _embeddingCache?: EmbeddingCacheBase;

  constructor(opts: DashScopeEmbeddingModelOpts) {
    const {
      apiKey,
      model,
      dimensions,
      baseUrl = DEFAULT_BASE_URL,
      batchSize = 2048,
      contextSize = 8191,
      maxRetries = 3,
      retryDelay = 1,
      embeddingCache,
    } = opts;

    super({ dimensions, contextSize, batchSize, maxRetries, retryDelay });

    this._client = new OpenAI({ apiKey, baseURL: baseUrl });
    this._model = model;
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

    const embeddings: number[][] = new Array(inputs.length);
    for (const item of response.data) {
      if (item.index >= 0 && item.index < inputs.length) {
        embeddings[item.index] = item.embedding;
      }
    }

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
