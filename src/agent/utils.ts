/**
 * Agent utility classes.
 * Port of agentscope.agent._utils
 */

import { ToolCallBlock } from '../types/content-block.js';

/**
 * A batch of tool calls that execute either sequentially or concurrently.
 */
export interface ToolCallBatch {
  /** The batch type: sequential or concurrent. */
  type: 'sequential' | 'concurrent';
  /** The list of tool calls in the batch. */
  toolCalls: ToolCallBlock[];
}
