/**
 * GeminiEmbeddingModel — text embeddings via Google Gemini API.
 *
 * Port of agentscope.embedding._gemini._model.GeminiEmbeddingModel
 */

import { GoogleGenAI } from '@google/genai';
import { EmbeddingModelBase } from './base.js';
import type { EmbeddingResponse } from './response.js';
import { createEmbeddingResponse } from './response.js';

export interface GeminiEmbeddingModelOpts {
  apiKey: string;
  model: string;
  dimensions: number;
  batchSize?: number;
  contextSize?: number;
  maxRetries?: number;
  retryDelay?: number;
}

export class GeminiEmbeddingModel extends EmbeddingModelBase {
  private _client: GoogleGenAI;
  private _model: string;

  constructor(opts: GeminiEmbeddingModelOpts) {
    const {
      apiKey,
      model,
      dimensions,
      batchSize = 128,
      contextSize = 8191,
      maxRetries = 3,
      retryDelay = 1,
    } = opts;

    super({ dimensions, contextSize, batchSize, maxRetries, retryDelay });

    this._client = new GoogleGenAI({ apiKey });
    this._model = model;
  }

  protected async _callApi(inputs: string[]): Promise<EmbeddingResponse> {
    const start = performance.now();
    const response = await this._client.models.embedContent({
      model: this._model,
      contents: inputs.map((t) => ({ role: 'user', parts: [{ text: t }] })),
    });
    const elapsed = (performance.now() - start) / 1000;

    const embeddings: number[][] = response.embeddings?.map(
      (e) => e.values ?? [],
    ) ?? [];

    return createEmbeddingResponse({
      embeddings,
      usage: { time: elapsed },
    });
  }
}
