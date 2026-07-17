/**
 * Agent model types for storage.
 * Port of agentscope.app.storage._model._agent
 */

import type { RecordBase } from './_base.js';
import type { ContextConfig, ReActConfig } from '../../../agent/config.js';

export interface InviteConfig {
  invitable: boolean;
  inviteDescription?: string | null;
}

export interface AgentData {
  id?: string;
  name: string;
  systemPrompt?: string;
  contextConfig?: ContextConfig;
  reactConfig?: ReActConfig;
  inviteConfig?: InviteConfig;
}

export interface AgentRecord extends RecordBase {
  userId: string;
  source: 'user' | 'team';
  data: AgentData;
}
