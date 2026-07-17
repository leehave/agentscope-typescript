/**
 * Message types mirroring agentscope.message._base
 */

import type { ContentBlock } from './content-block.js';

/**
 * Token usage information of a message.
 */
export interface Usage {
  inputTokens: number;
  outputTokens: number;
}

export type AgentRole = 'user' | 'assistant' | 'system';

/**
 * The message class in AgentScope, responsible for information storage
 * and transmission among different agents.
 */
export interface Msg {
  name: string;
  content: ContentBlock[];
  role: AgentRole;
  id: string;
  metadata: Record<string, unknown>;
  createdAt: string;
  finishedAt: string | null;
  usage: Usage | null;
}
