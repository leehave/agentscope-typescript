/**
 * EmbeddingModelBase — abstract base for embedding models.
 *
 * Port of agentscope.embedding._embedding_base.EmbeddingModelBase
 *
 * Provides batching, concurrent dispatch, and retry logic.
 * Subclasses only implement `_callApi()` for a single batch.
 */

import type { TextBlock, DataBlock } from '../types/content-block.js';
import type { EmbeddingResponse } from './response.js';

/** Input types accepted by embedding models. */
export type EmbeddingInput = string | TextBlock | DataBlock;

/** Retryable exception predicate — return true to trigger a retry. */
type ExceptionCheck = (err: unknown) => boolean;

export abstract class EmbeddingModelBase {
  /** Output vector dimensions. */
  readonly dimensions: number;
  /** Max input tokens per item. */
  readonly contextSize: number;
  /** Max items per API call (models batch at this level, not token-level). */
  readonly batchSize: number;
  /** Max retry attempts per batch. */
  readonly maxRetries: number;
  /** Delay in seconds between retries. */
  readonly retryDelay: number;
  /** Whether this instance accepts DataBlock inputs. */
  supportsMultimodal = false;

  constructor(opts: {
    dimensions: number;
    contextSize?: number;
    batchSize?: number;
    maxRetries?: number;
    retryDelay?: number;
  }) {
    if (opts.dimensions <= 0) {
      throw new Error(`dimensions must be positive, got ${opts.dimensions}`);
    }
    this.dimensions = opts.dimensions;
    this.contextSize = opts.contextSize ?? 8191;
    this.batchSize = opts.batchSize ?? 64;
    this.maxRetries = opts.maxRetries ?? 3;
    this.retryDelay = opts.retryDelay ?? 1;
  }

  /**
   * Return exception classes that should trigger a retry.
   * Override in subclasses for provider-specific errors.
   */
  protected getRetryableExceptions(): ExceptionCheck[] {
    return [];
  }

  /**
   * Embed a list of inputs with automatic batching and retry.
   *
   * TextBlock items are unpacked to their `.text` field internally.
   * Batches are dispatched concurrently. Results preserve input order.
   */
  async call(inputs: EmbeddingInput[]): Promise<EmbeddingResponse> {
    if (inputs.length === 0) {
      return {
        embeddings: [],
        id: 'empty',
        createdAt: new Date().toISOString(),
        type: 'embedding',
        source: 'api',
      };
    }

    // Normalize: unpack TextBlock items
    const normalized: string[] = inputs.map((item) => {
      if (typeof item === 'string') return item;
      if ('text' in item && typeof (item as TextBlock).text === 'string') {
        return (item as TextBlock).text;
      }
      return String(item);
    });

    // Split into batches
    const batches: string[][] = [];
    for (let i = 0; i < normalized.length; i += this.batchSize) {
      batches.push(normalized.slice(i, i + this.batchSize));
    }

    // Dispatch all batches concurrently, each with retry
    const results = await Promise.all(
      batches.map((batch) => this._callWithRetry(batch)),
    );

    return this._mergeResponses(results);
  }

  // ── Internal helpers ─────────────────────────────────

  private async _callWithRetry(inputs: string[]): Promise<EmbeddingResponse> {
    const checks = this.getRetryableExceptions();
    let lastErr: unknown;

    for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
      try {
        return await this._callApi(inputs);
      } catch (err) {
        const retriable = checks.length === 0 || checks.some((c) => c(err));
        if (!retriable) throw err;
        lastErr = err;
        if (attempt < this.maxRetries) {
          await this._sleep(this.retryDelay * 1000);
        }
      }
    }
    throw lastErr;
  }

  private _mergeResponses(responses: EmbeddingResponse[]): EmbeddingResponse {
    if (responses.length === 1) return responses[0];

    const allEmbeddings: number[][] = [];
    let totalTokens = 0;
    let totalTime = 0;

    for (const r of responses) {
      allEmbeddings.push(...r.embeddings);
      if (r.usage) {
        totalTime += r.usage.time;
        totalTokens += r.usage.tokens ?? 0;
      }
    }

    return {
      embeddings: allEmbeddings,
      id: responses[0]?.id ?? 'merged',
      createdAt: new Date().toISOString(),
      type: 'embedding',
      usage: { tokens: totalTokens, time: totalTime },
      source: 'api',
    };
  }

  private _sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  // ── Abstract ─────────────────────────────────────────

  /**
   * Call the underlying embedding API for a SINGLE batch.
   * Subclasses implement this. Inputs are guaranteed to be
   * plain strings (TextBlock already unpacked).
   */
  protected abstract _callApi(inputs: string[]): Promise<EmbeddingResponse>;
}
