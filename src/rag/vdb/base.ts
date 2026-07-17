/**
 * Abstract base class for vector store backends.
 *
 * Port of agentscope.rag._vdb._vector_store
 */

import type { Chunk } from '../document.js';

// ── Data models ─────────────────────────────────────────

/**
 * A single record to insert into a vector store collection.
 */
export interface VectorRecord {
  vector: number[];
  documentId: string;
  chunk: Chunk;
}

/**
 * A single result returned by a similarity search.
 */
export interface VectorSearchResult {
  score: number;
  documentId: string;
  chunk: Chunk;
}

/**
 * A lightweight description of one source document inside a collection.
 */
export interface DocumentSummary {
  documentId: string;
  source: string;
  chunkCount: number;
  metadata: Record<string, unknown>;
}

// ── Abstract base ───────────────────────────────────────

/**
 * Abstract base class for vector store backends.
 *
 * Subclasses implement concrete connection and query logic for
 * a specific vector database (Qdrant, Milvus Lite, MongoDB, etc.).
 */
export abstract class VectorStoreBase {
  // ── Collection management ─────────────────────────────

  abstract createCollection(name: string, dimensions: number): Promise<void>;
  abstract deleteCollection(name: string): Promise<void>;
  abstract hasCollection(name: string): Promise<boolean>;

  // ── Data operations ──────────────────────────────────

  abstract insert(
    collection: string,
    records: VectorRecord[],
  ): Promise<void>;

  abstract delete(collection: string, documentId: string): Promise<void>;

  // ── Search ────────────────────────────────────────────

  abstract search(
    collection: string,
    queryVector: number[],
    options?: {
      topK?: number;
      metadataFilter?: Record<string, unknown>;
    },
  ): Promise<VectorSearchResult[]>;

  // ── Document listing ─────────────────────────────────

  abstract listDocuments(
    collection: string,
    metadataFilter?: Record<string, unknown>,
  ): Promise<DocumentSummary[]>;
}
