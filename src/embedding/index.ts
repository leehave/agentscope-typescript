/**
 * Embedding module — embedding models, response types, and cache.
 *
 * Port of agentscope.embedding
 */

export { EmbeddingModelBase } from './base.js';
export type { EmbeddingInput } from './base.js';

export type { EmbeddingResponse, EmbeddingUsage } from './response.js';
export { createEmbeddingResponse } from './response.js';

export type { EmbeddingModelCard } from './model-card.js';

export type { EmbeddingCacheBase, CacheIdentifier } from './cache-base.js';
export { FileEmbeddingCache } from './file-cache.js';

export { OpenAIEmbeddingModel } from './openai.js';
export type { OpenAIEmbeddingModelOpts } from './openai.js';

export { DashScopeEmbeddingModel } from './dashscope.js';
export type { DashScopeEmbeddingModelOpts } from './dashscope.js';

export { GeminiEmbeddingModel } from './gemini.js';
export type { GeminiEmbeddingModelOpts } from './gemini.js';

export { OllamaEmbeddingModel } from './ollama.js';
export type { OllamaEmbeddingModelOpts } from './ollama.js';
