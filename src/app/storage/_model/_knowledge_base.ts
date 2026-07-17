/**
 * Knowledge base record for storage.
 * Port of agentscope.app.storage._model._knowledge_base.KnowledgeBaseRecord
 */

import type { RecordBase } from './_base.js';
import type { EmbeddingModelConfig } from './_session.js';

export interface KnowledgeBaseRecord extends RecordBase {
  userId: string;
  name: string;
  description?: string;
  embeddingModelConfig: EmbeddingModelConfig;
  collectionName: string;
}
