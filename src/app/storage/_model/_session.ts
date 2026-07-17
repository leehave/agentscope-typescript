/**
 * Session model types for storage.
 * Port of agentscope.app.storage._model._session
 */

import type { RecordBase } from './_base.js';
import type { AgentState } from '../../../state/index.js';

export enum SessionSource {
  USER = 'user',
  SCHEDULE = 'schedule',
}

export interface ChatModelConfig {
  type: string;
  credentialId: string;
  model: string;
  parameters: Record<string, unknown>;
}

export interface TTSModelConfig {
  type: string;
  credentialId: string;
  model: string;
  parameters: Record<string, unknown>;
}

export interface EmbeddingModelConfig {
  type: string;
  credentialId: string;
  model: string;
  dimensions: number;
  parameters?: Record<string, unknown>;
}

export interface SessionKnowledgeConfig {
  knowledgeBaseIds: string[];
  parameters?: Record<string, unknown>;
}

export interface SessionConfig {
  workspaceId: string;
  name?: string;
  chatModelConfig?: ChatModelConfig | null;
  fallbackChatModelConfig?: ChatModelConfig | null;
  ttsModelConfig?: TTSModelConfig | null;
  knowledgeConfig?: SessionKnowledgeConfig | null;
}

export interface SessionRecord extends RecordBase {
  userId: string;
  agentId: string;
  source: SessionSource;
  sourceScheduleId?: string | null;
  teamId?: string | null;
  config: SessionConfig;
  state: AgentState;
}
