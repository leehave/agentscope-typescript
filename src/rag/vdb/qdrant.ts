/**
 * Qdrant implementation of the vector store backend.
 *
 * Port of agentscope.rag._vdb._qdrant.QdrantStore
 */

import { QdrantClient } from '@qdrant/js-client-rest';
import type { Chunk } from '../document.js';
import {
  VectorStoreBase,
  type VectorRecord,
  type VectorSearchResult,
  type DocumentSummary,
} from './base.js';

export type QdrantDistance = 'Cosine' | 'Dot' | 'Euclid' | 'Manhattan';

export class QdrantStore extends VectorStoreBase {
  private _client: QdrantClient | null = null;
  private _url: string | undefined;
  private _host: string | undefined;
  private _path: string | undefined;
  private _apiKey: string | undefined;
  private _distance: QdrantDistance;

  constructor(opts?: {
    url?: string;
    host?: string;
    path?: string;
    apiKey?: string;
    distance?: QdrantDistance;
  }) {
    super();
    this._url = opts?.url;
    this._host = opts?.host;
    this._path = opts?.path;
    this._apiKey = opts?.apiKey;
    this._distance = opts?.distance ?? 'Cosine';
  }

  getClient(): QdrantClient {
    if (!this._client) {
      this._client = new QdrantClient({
        url: this._url,
        host: this._host,
        // path removed: this._path,
        apiKey: this._apiKey,
      });
    }
    return this._client;
  }

  async close(): Promise<void> {
    this._client = null;
  }

  // ── Collection management ─────────────────────────────

  async createCollection(name: string, dimensions: number): Promise<void> {
    const client = this.getClient();
    const exists = await this.hasCollection(name);
    if (exists) return;
    await client.createCollection(name, {
      vectors: { size: dimensions, distance: this._distance },
    });
  }

  async deleteCollection(name: string): Promise<void> {
    await this.getClient().deleteCollection(name);
  }

  async hasCollection(name: string): Promise<boolean> {
    try {
      const result = await this.getClient().getCollection(name);
      return result !== null;
    } catch {
      return false;
    }
  }

  // ── Data operations ──────────────────────────────────

  async insert(collection: string, records: VectorRecord[]): Promise<void> {
    if (records.length === 0) return;
    const client = this.getClient();
    const points = records.map((r) => ({
      id: crypto.randomUUID(),
      vector: r.vector,
      payload: {
        document_id: r.documentId,
        chunk: serializeChunk(r.chunk),
      },
    }));
    await client.upsert(collection, { points, wait: true });
  }

  async delete(collection: string, documentId: string): Promise<void> {
    const client = this.getClient();
    await client.delete(collection, {
      filter: {
        must: [{ key: 'document_id', match: { value: documentId } }],
      },
    });
  }

  // ── Search ────────────────────────────────────────────

  async search(
    collection: string,
    queryVector: number[],
    options?: {
      topK?: number;
      metadataFilter?: Record<string, unknown>;
    },
  ): Promise<VectorSearchResult[]> {
    const client = this.getClient();
    const filter = buildMetadataFilter(options?.metadataFilter);
    const response = await client.query(collection, {
      query: queryVector,
      limit: options?.topK ?? 5,
      with_payload: true,
      filter: filter ?? undefined,
    });

    return (response.points as any[]).map((p: any) => ({
      score: p.score ?? 0,
      documentId: p.payload?.document_id ?? '',
      chunk: deserializeChunk(p.payload?.chunk ?? {}),
    }));
  }

  // ── Document listing ─────────────────────────────────

  async listDocuments(
    collection: string,
    metadataFilter?: Record<string, unknown>,
  ): Promise<DocumentSummary[]> {
    const client = this.getClient();
    const filter = buildMetadataFilter(metadataFilter);
    const summaries = new Map<string, DocumentSummary>();
    let offset: any = undefined;

    while (true) {
      const page: any = await client.scroll(collection, {
        limit: 256,
        offset,
        with_payload: true,
        with_vector: false,
        filter: filter ?? undefined,
      });

      for (const point of page.points ?? []) {
        const docId = String(point.payload?.document_id ?? '');
        const existing = summaries.get(docId);
        if (existing) {
          existing.chunkCount += 1;
        } else {
          const cp = point.payload?.chunk ?? {};
          summaries.set(docId, {
            documentId: docId,
            source: String(cp.source ?? ''),
            chunkCount: 1,
            metadata: { ...(cp.metadata ?? {}) },
          });
        }
      }

      if (page.next_page_offset == null) break;
      offset = page.next_page_offset;
    }

    return [...summaries.values()];
  }
}

// ── Helpers ─────────────────────────────────────────────

function buildMetadataFilter(
  metadataFilter?: Record<string, unknown>,
): Record<string, unknown> | undefined {
  if (!metadataFilter || Object.keys(metadataFilter).length === 0) {
    return undefined;
  }
  const must: Record<string, unknown>[] = [];
  for (const [key, value] of Object.entries(metadataFilter)) {
    must.push({
      key: `chunk.metadata.${key}`,
      match: { value },
    });
  }
  return { must };
}

function serializeChunk(chunk: Chunk): Record<string, unknown> {
  return {
    content:
      chunk.content.type === 'text'
        ? { type: 'text', text: (chunk.content as any).text, id: (chunk.content as any).id }
        : { type: 'data', id: (chunk.content as any).id, source: (chunk.content as any).source, name: (chunk.content as any).name },
    source: chunk.source,
    chunk_index: chunk.chunkIndex,
    total_chunks: chunk.totalChunks,
    metadata: { ...chunk.metadata },
  };
}

function deserializeChunk(raw: any): Chunk {
  const contentRaw = raw.content ?? {};
  let content: any;
  if (contentRaw.type === 'text') {
    content = { type: 'text', text: contentRaw.text ?? '', id: contentRaw.id ?? '' };
  } else {
    content = {
      type: 'data',
      id: contentRaw.id ?? '',
      source: contentRaw.source ?? { type: 'url', url: '', mediaType: '' },
      name: contentRaw.name ?? null,
    };
  }
  return {
    content,
    source: raw.source ?? '',
    chunkIndex: raw.chunk_index ?? 0,
    totalChunks: raw.total_chunks ?? 0,
    metadata: { ...(raw.metadata ?? {}) },
  };
}

import * as crypto from 'node:crypto';
