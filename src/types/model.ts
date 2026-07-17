/**
 * Model response types mirroring agentscope.model._model_response
 * and agentscope.model._model_usage
 */

import type { TextBlock, ThinkingBlock, ToolCallBlock, DataBlock } from './content-block.js';

export enum FinishedReason {
  INTERRUPTED = 'interrupted',
  COMPLETED = 'completed',
}

export interface ChatUsage {
  inputTokens: number;
  outputTokens: number;
  /** Optional provider-specific usage metadata */
  extra?: Record<string, unknown>;
}

/**
 * The response of chat models.
 */
export interface ChatResponse {
  content: (TextBlock | ToolCallBlock | ThinkingBlock | DataBlock)[];
  isLast: boolean;
  id: string;
  createdAt: string;
  usage: ChatUsage | null;
  finishedReason: FinishedReason;
  metadata: Record<string, unknown>;
}

/**
 * The structured response of chat models.
 */
export interface StructuredResponse {
  content: Record<string, unknown>;
  id: string;
  createdAt: string;
  usage: ChatUsage | null;
  metadata: Record<string, unknown>;
  finishedReason: FinishedReason;
}
