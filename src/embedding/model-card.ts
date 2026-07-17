/**
 * EmbeddingModelCard — describes an embedding model's capabilities.
 *
 * Port of agentscope.embedding._embedding_model_card.EmbeddingModelCard
 */

export interface EmbeddingModelCard {
  /** The card type discriminator, always "embedding_model". */
  type: 'embedding_model';

  /** Model name used in API calls (e.g. "text-embedding-3-small"). */
  name: string;

  /** Human-readable label (e.g. "Text Embedding 3 Small"). */
  label: string;

  /** Lifecycle status. */
  status: 'active' | 'deprecated' | 'sunset';

  /** Supported input MIME types (e.g. ["text/plain"]). */
  inputTypes: string[];

  /** Supported output MIME types. */
  outputTypes: string[];

  /** Default output vector dimensions. */
  dimensions: number;

  /** Supported dimension variants (for Matryoshka models), or undefined. */
  supportedDimensions?: number[];

  /** Max input tokens per item, or undefined. */
  contextSize?: number;

  /** JSON Schema for user-configurable parameters. */
  parameterSchema: Record<string, unknown>;
}
