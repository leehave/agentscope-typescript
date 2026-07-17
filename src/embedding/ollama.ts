/**
 * OllamaEmbeddingModel — text embeddings via Ollama (local) API.
 *
 * Port of agentscope.embedding._ollama._model.OllamaEmbeddingModel
 */

import { EmbeddingModelBase } from './base.js';
import type { EmbeddingResponse } from './response.js';
import { createEmbeddingResponse } from './response.js';

export interface OllamaEmbeddingModelOpts {
  model: string;
  dimensions: number;
  host?: string;
  batchSize?: number;
  contextSize?: number;
  maxRetries?: number;
  retryDelay?: number;
}

const DEFAULT_HOST = 'http://localhost:11434';

export class OllamaEmbeddingModel extends EmbeddingModelBase {
  private _model: string;
  private _baseUrl: string;

  constructor(opts: OllamaEmbeddingModelOpts) {
    const {
      model,
      dimensions,
      host = DEFAULT_HOST,
      batchSize = 64,
      contextSize = 8191,
      maxRetries = 3,
      retryDelay = 1,
    } = opts;

    super({ dimensions, contextSize, batchSize, maxRetries, retryDelay });

    this._model = model;
    this._baseUrl = host.replace(/\/$/, '') + '/api';
  }

  protected async _callApi(inputs: string[]): Promise<EmbeddingResponse> {
    const embeddings: number[][] = [];

    for (const text of inputs) {
      const response = await fetch(`${this._baseUrl}/embeddings`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: this._model, prompt: text }),
      });

      if (!response.ok) {
        throw new Error(
          `Ollama embedding error: ${response.status} ${response.statusText}`,
        );
      }

      const data = (await response.json()) as { embedding?: number[] };
      if (!data.embedding) {
        throw new Error('Ollama returned no embedding');
      }
      embeddings.push(data.embedding);
    }

    return createEmbeddingResponse({ embeddings });
  }
}
