/**
 * Event types for agent execution.
 * Mirrors agentscope.event._event fully.
 */

import type { ToolCallBlock, TextBlock, DataBlock, ToolResultBlock, ToolResultState } from './content-block.js';
import type { FinishedReason } from './model.js';
import type { AgentRole } from './message.js';

// ─── EventType ───────────────────────────────────────────────

export enum EventType {
  REPLY_START = 'REPLY_START',
  REPLY_END = 'REPLY_END',
  MODEL_CALL_START = 'MODEL_CALL_START',
  MODEL_CALL_END = 'MODEL_CALL_END',
  TEXT_BLOCK_START = 'TEXT_BLOCK_START',
  TEXT_BLOCK_DELTA = 'TEXT_BLOCK_DELTA',
  TEXT_BLOCK_END = 'TEXT_BLOCK_END',
  DATA_BLOCK_START = 'DATA_BLOCK_START',
  DATA_BLOCK_DELTA = 'DATA_BLOCK_DELTA',
  DATA_BLOCK_END = 'DATA_BLOCK_END',
  THINKING_BLOCK_START = 'THINKING_BLOCK_START',
  THINKING_BLOCK_DELTA = 'THINKING_BLOCK_DELTA',
  THINKING_BLOCK_END = 'THINKING_BLOCK_END',
  HINT_BLOCK = 'HINT_BLOCK',
  TOOL_CALL_START = 'TOOL_CALL_START',
  TOOL_CALL_DELTA = 'TOOL_CALL_DELTA',
  TOOL_CALL_END = 'TOOL_CALL_END',
  TOOL_RESULT_START = 'TOOL_RESULT_START',
  TOOL_RESULT_TEXT_DELTA = 'TOOL_RESULT_TEXT_DELTA',
  TOOL_RESULT_DATA_DELTA = 'TOOL_RESULT_DATA_DELTA',
  TOOL_RESULT_END = 'TOOL_RESULT_END',
  EXCEED_MAX_ITERS = 'EXCEED_MAX_ITERS',
  REQUIRE_USER_CONFIRM = 'REQUIRE_USER_CONFIRM',
  REQUIRE_EXTERNAL_EXECUTION = 'REQUIRE_EXTERNAL_EXECUTION',
  USER_CONFIRM_RESULT = 'USER_CONFIRM_RESULT',
  USER_INTERRUPT = 'USER_INTERRUPT',
  EXTERNAL_EXECUTION_RESULT = 'EXTERNAL_EXECUTION_RESULT',
  CUSTOM = 'CUSTOM',
}

// ─── Event base ──────────────────────────────────────────────

export interface EventBase {
  id: string;
  createdAt: string;
  metadata: Record<string, unknown>;
}

// ─── Reply End Reason ──────────────────────────────────────

export enum ReplyEndReason {
  COMPLETED = 'completed',
  INTERRUPTED = 'interrupted',
  EXCEED_MAX_ITERS = 'exceed_max_iters',
}

// ─── Reply events ─────────────────────────────────────────

export interface ReplyStartEvent extends EventBase {
  type: EventType.REPLY_START;
  sessionId: string;
  replyId: string;
  name: string;
  role: AgentRole;
}

export interface ReplyEndEvent extends EventBase {
  type: EventType.REPLY_END;
  sessionId: string;
  replyId: string;
  finishedReason: ReplyEndReason;
}

// ─── Model call events ────────────────────────────────────

export interface ModelCallStartEvent extends EventBase {
  type: EventType.MODEL_CALL_START;
  replyId: string;
  modelName: string;
}

export interface ModelCallEndEvent extends EventBase {
  type: EventType.MODEL_CALL_END;
  replyId: string;
  inputTokens: number;
  outputTokens: number;
  finishedReason: FinishedReason;
}

// ─── Text block events ────────────────────────────────────

export interface TextBlockStartEvent extends EventBase {
  type: EventType.TEXT_BLOCK_START;
  replyId: string;
  blockId: string;
}

export interface TextBlockDeltaEvent extends EventBase {
  type: EventType.TEXT_BLOCK_DELTA;
  replyId: string;
  blockId: string;
  delta: string;
}

export interface TextBlockEndEvent extends EventBase {
  type: EventType.TEXT_BLOCK_END;
  replyId: string;
  blockId: string;
}

// ─── Data block events ────────────────────────────────────

export interface DataBlockStartEvent extends EventBase {
  type: EventType.DATA_BLOCK_START;
  replyId: string;
  blockId: string;
  mediaType: string;
}

export interface DataBlockDeltaEvent extends EventBase {
  type: EventType.DATA_BLOCK_DELTA;
  replyId: string;
  blockId: string;
  data: string;
  mediaType: string;
}

export interface DataBlockEndEvent extends EventBase {
  type: EventType.DATA_BLOCK_END;
  replyId: string;
  blockId: string;
}

// ─── Thinking block events ─────────────────────────────────

export interface ThinkingBlockStartEvent extends EventBase {
  type: EventType.THINKING_BLOCK_START;
  replyId: string;
  blockId: string;
}

export interface ThinkingBlockDeltaEvent extends EventBase {
  type: EventType.THINKING_BLOCK_DELTA;
  replyId: string;
  blockId: string;
  delta: string;
}

export interface ThinkingBlockEndEvent extends EventBase {
  type: EventType.THINKING_BLOCK_END;
  replyId: string;
  blockId: string;
}

// ─── Hint block event ─────────────────────────────────────

export interface HintBlockEvent extends EventBase {
  type: EventType.HINT_BLOCK;
  replyId: string;
  blockId: string;
  source: string | null;
  hint: string | (TextBlock | DataBlock)[];
}

// ─── Tool call events ─────────────────────────────────────

export interface ToolCallStartEvent extends EventBase {
  type: EventType.TOOL_CALL_START;
  replyId: string;
  toolCallId: string;
  toolCallName: string;
}

export interface ToolCallDeltaEvent extends EventBase {
  type: EventType.TOOL_CALL_DELTA;
  replyId: string;
  toolCallId: string;
  delta: string;
}

export interface ToolCallEndEvent extends EventBase {
  type: EventType.TOOL_CALL_END;
  replyId: string;
  toolCallId: string;
}

// ─── Tool result events ───────────────────────────────────

export interface ToolResultStartEvent extends EventBase {
  type: EventType.TOOL_RESULT_START;
  replyId: string;
  toolCallId: string;
  toolCallName: string;
}

export interface ToolResultTextDeltaEvent extends EventBase {
  type: EventType.TOOL_RESULT_TEXT_DELTA;
  replyId: string;
  toolCallId: string;
  delta: string;
}

export interface ToolResultDataDeltaEvent extends EventBase {
  type: EventType.TOOL_RESULT_DATA_DELTA;
  replyId: string;
  toolCallId: string;
  blockId: string;
  mediaType: string;
  data: string | null;
  url: string | null;
}

export interface ToolResultEndEvent extends EventBase {
  type: EventType.TOOL_RESULT_END;
  replyId: string;
  toolCallId: string;
  state: ToolResultState;
  metadata: Record<string, unknown>;
}

// ─── Exceed max iters event ───────────────────────────────

export interface ExceedMaxItersEvent extends EventBase {
  type: EventType.EXCEED_MAX_ITERS;
  replyId: string;
  name: string;
}

// ─── User confirm events ──────────────────────────────────

export interface RequireUserConfirmEvent extends EventBase {
  type: EventType.REQUIRE_USER_CONFIRM;
  replyId: string;
  toolCalls: ToolCallBlock[];
}

export interface UserConfirmResultEvent extends EventBase {
  type: EventType.USER_CONFIRM_RESULT;
  replyId: string;
  confirmResults: ConfirmResult[];
}

export interface ConfirmResult {
  confirmed: boolean;
  toolCall: ToolCallBlock;
  rules?: unknown[];
}

// ─── External execution events ────────────────────────────

export interface RequireExternalExecutionEvent extends EventBase {
  type: EventType.REQUIRE_EXTERNAL_EXECUTION;
  replyId: string;
  toolCalls: ToolCallBlock[];
}

export interface ExternalExecutionResultEvent extends EventBase {
  type: EventType.EXTERNAL_EXECUTION_RESULT;
  replyId: string;
  executionResults: ToolResultBlock[];
}

// ─── User interrupt event ─────────────────────────────────

export interface UserInterruptEvent extends EventBase {
  type: EventType.USER_INTERRUPT;
  replyId: string;
}

// ─── Custom event ─────────────────────────────────────────

export interface CustomEvent extends EventBase {
  type: EventType.CUSTOM;
  name: string;
  value: Record<string, unknown>;
}

// ─── AgentEvent union type ────────────────────────────────

export type AgentEvent =
  | ReplyStartEvent
  | ReplyEndEvent
  | ExceedMaxItersEvent
  | RequireUserConfirmEvent
  | RequireExternalExecutionEvent
  | ModelCallStartEvent
  | ModelCallEndEvent
  | TextBlockStartEvent
  | TextBlockDeltaEvent
  | TextBlockEndEvent
  | DataBlockStartEvent
  | DataBlockDeltaEvent
  | DataBlockEndEvent
  | ThinkingBlockStartEvent
  | ThinkingBlockDeltaEvent
  | ThinkingBlockEndEvent
  | HintBlockEvent
  | ToolCallStartEvent
  | ToolCallDeltaEvent
  | ToolCallEndEvent
  | ToolResultStartEvent
  | ToolResultTextDeltaEvent
  | ToolResultDataDeltaEvent
  | ToolResultEndEvent
  | UserConfirmResultEvent
  | UserInterruptEvent
  | ExternalExecutionResultEvent
  | CustomEvent;
