/**
 * Data structures used in the RAG indexing pipeline.
 *
 * Port of agentscope.rag._document
 */

import type { TextBlock, DataBlock } from '../types/content-block.js';

/**
 * A single natural section produced by a ParserBase.
 */
export interface Section {
  content: TextBlock | DataBlock;
  source: string;
  metadata: Record<string, unknown>;
}

/**
 * A final indexable chunk produced by a ChunkerBase.
 */
export interface Chunk {
  content: TextBlock | DataBlock;
  source: string;
  chunkIndex: number;
  totalChunks: number;
  metadata: Record<string, unknown>;
}
