/**
 * EmbeddingResponse and EmbeddingUsage — response types for embedding models.
 *
 * Port of agentscope.embedding._embedding_response / _embedding_usage
 */

export interface EmbeddingUsage {
  /** Wall-clock time in seconds for the API call. */
  time: number;
  /** Total tokens consumed, or undefined if unknown. */
  tokens?: number;
}

export interface EmbeddingResponse {
  /** Dense embedding vectors, one per input item. */
  embeddings: number[][];
  /** Unique identifier for this response. */
  id: string;
  /** ISO-8601 timestamp. */
  createdAt: string;
  /** Always "embedding". */
  type: 'embedding';
  /** Usage stats, if available. */
  usage?: EmbeddingUsage;
  /** Whether the result came from cache or the live API. */
  source: 'cache' | 'api';
}

/**
 * Create an EmbeddingResponse.
 * Convenience factory that fills defaults.
 */
export function createEmbeddingResponse(params: {
  embeddings: number[][];
  usage?: EmbeddingUsage;
  source?: 'cache' | 'api';
}): EmbeddingResponse {
  const now = new Date();
  return {
    embeddings: params.embeddings,
    id: `${now.getTime()}`,
    createdAt: now.toISOString(),
    type: 'embedding',
    usage: params.usage,
    source: params.source ?? 'api',
  };
}
