/**
 * Knowledge document model types for storage.
 * Port of agentscope.app.storage._model._knowledge_document
 */

import type { RecordBase } from './_base.js';

export type KnowledgeDocumentStatus =
  | 'pending'
  | 'parsing'
  | 'chunking'
  | 'indexing'
  | 'ready'
  | 'error';

export interface KnowledgeDocumentData {
  filename: string;
  size: number;
  contentType?: string | null;
  blobUri: string;
  status?: KnowledgeDocumentStatus;
  error?: string | null;
  chunkCount?: number;
  leaseExpiresAt?: Date | null;
}

export interface KnowledgeDocumentRecord extends RecordBase {
  userId: string;
  knowledgeBaseId: string;
  processingNode?: string | null;
  data: KnowledgeDocumentData;
}
