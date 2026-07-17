/**
 * Bridge re-exports — delegates to the full embedding module.
 *
 * The RAG pipeline expects concrete `EmbeddingModel` instances
 * that satisfy the minimal interface below.  The full
 * `EmbeddingModelBase` class from `src/embedding/` implements
 * this interface, so they are interchangeable.
 */

export type {
  EmbeddingResponse,
  EmbeddingUsage,
} from '../embedding/response.js';

import type { EmbeddingInput } from '../embedding/base.js';
import type { EmbeddingResponse } from '../embedding/response.js';

/**
 * Minimal embedding-model interface expected by KnowledgeBase.
 * `EmbeddingModelBase` (src/embedding/) satisfies this contract.
 */
export interface EmbeddingModel {
  supportsMultimodal: boolean;
  dimensions: number;
  call(inputs: EmbeddingInput[]): Promise<EmbeddingResponse>;
}
