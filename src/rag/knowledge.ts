/**
 * Runtime handle for a single knowledge base.
 *
 * Port of agentscope.rag._knowledge.KnowledgeBase
 *
 * A KnowledgeBase instance pairs an embedding model with a
 * vector-store collection and exposes the four operations callers
 * need: search, insertDocument, deleteDocument, listDocuments.
 */

import type { Chunk } from './document.js';
import type { TextBlock, DataBlock } from '../types/content-block.js';
import type { EmbeddingModel } from './embedding.js';
import type {
  VectorStoreBase,
  VectorSearchResult,
  DocumentSummary,
} from './vdb/base.js';
import { generateId } from '../utils/id.js';

export class KnowledgeBase {
  /** Agent-oriented knowledge base name. */
  readonly name: string;
  /** Agent-oriented description — what this KB contains and when to search it. */
  readonly description: string;

  private _embeddingModel: EmbeddingModel;
  private _vectorStore: VectorStoreBase;
  private _collection: string;
  private _metadataFilter: Record<string, unknown> | null;
  private _collectionReady = false;

  constructor(opts: {
    name: string;
    description: string;
    embeddingModel: EmbeddingModel;
    vectorStore: VectorStoreBase;
    collection: string;
    metadataFilter?: Record<string, unknown> | null;
  }) {
    this.name = opts.name;
    this.description = opts.description;
    this._embeddingModel = opts.embeddingModel;
    this._vectorStore = opts.vectorStore;
    this._collection = opts.collection;
    this._metadataFilter = opts.metadataFilter ?? null;
  }

  // ── Read-only accessors ──────────────────────────────

  get embeddingModel(): EmbeddingModel { return this._embeddingModel; }
  get vectorStore(): VectorStoreBase { return this._vectorStore; }
  get collection(): string { return this._collection; }
  get metadataFilter(): Record<string, unknown> | null { return this._metadataFilter; }

  // ── Lifecycle ────────────────────────────────────────

  async ensureCollection(): Promise<void> {
    if (this._collectionReady) return;
    if (!(await this._vectorStore.hasCollection(this._collection))) {
      await this._vectorStore.createCollection(
        this._collection,
        this._embeddingModel.dimensions,
      );
    }
    this._collectionReady = true;
  }

  // ── Search ───────────────────────────────────────────

  async search(
    queries: (string | TextBlock | DataBlock)[],
    topK = 5,
    scoreThreshold?: number,
  ): Promise<VectorSearchResult[]> {
    if (queries.length === 0) return [];

    // Filter out DataBlock if model doesn't support multimodal
    let filteredQueries = queries;
    if (!this._embeddingModel.supportsMultimodal) {
      filteredQueries = queries.filter(
        (q) => typeof q !== 'object' || (q as any).type !== 'data',
      );
      if (filteredQueries.length === 0) return [];
    }

    await this.ensureCollection();
    const response = await this._embeddingModel.call(filteredQueries);

    // Search all query vectors concurrently
    const resultsPerQuery = await Promise.all(
      response.embeddings.map((vector) =>
        this._vectorStore.search(this._collection, vector, {
          topK,
          metadataFilter: this._metadataFilter ?? undefined,
        }),
      ),
    );

    // Deduplicate by (documentId, chunkIndex), keeping best score
    const best = new Map<string, VectorSearchResult>();
    for (const results of resultsPerQuery) {
      for (const result of results) {
        if (scoreThreshold !== undefined && result.score < scoreThreshold) {
          continue;
        }
        const key = `${result.documentId}:${result.chunk.chunkIndex}`;
        const existing = best.get(key);
        if (!existing || result.score > existing.score) {
          best.set(key, result);
        }
      }
    }

    // Sort by descending score
    const merged = [...best.values()].sort((a, b) => b.score - a.score);
    return merged.slice(0, topK);
  }

  // ── Document management ─────────────────────────────

  async insertDocument(
    chunks: Chunk[],
    documentId?: string,
    documentMetadata?: Record<string, unknown>,
  ): Promise<string> {
    if (chunks.length === 0) {
      return documentId ?? generateId();
    }
    const resolvedDocId = documentId ?? generateId();

    await this.ensureCollection();

    // Precedence: metadataFilter wins (security), then chunk metadata,
    // then documentMetadata
    for (const chunk of chunks) {
      chunk.metadata = {
        ...(documentMetadata ?? {}),
        ...chunk.metadata,
        ...(this._metadataFilter ?? {}),
      };
    }

    const response = await this._embeddingModel.call(
      chunks.map((c) => c.content),
    );

    if (response.embeddings.length !== chunks.length) {
      throw new Error(
        `Embedding model returned ${response.embeddings.length} ` +
        `vectors for ${chunks.length} chunks.`,
      );
    }

    const records = response.embeddings.map((vector, i) => ({
      vector,
      documentId: resolvedDocId,
      chunk: chunks[i],
    }));

    await this._vectorStore.insert(this._collection, records);
    return resolvedDocId;
  }

  async deleteDocument(documentId: string): Promise<void> {
    await this.ensureCollection();
    await this._vectorStore.delete(this._collection, documentId);
  }

  async listDocuments(): Promise<DocumentSummary[]> {
    await this.ensureCollection();
    return this._vectorStore.listDocuments(
      this._collection,
      this._metadataFilter ?? undefined,
    );
  }
}
