/**
 * Event factory functions for all AgentEvent types.
 * Port of agentscope.event._event
 *
 * These factories provide a clean API for creating event objects
 * without manually specifying default fields (id, createdAt, metadata).
 */

import {
  EventType,
  type ReplyStartEvent,
  type ReplyEndEvent,
  type ModelCallStartEvent,
  type ModelCallEndEvent,
  type TextBlockStartEvent,
  type TextBlockDeltaEvent,
  type TextBlockEndEvent,
  type DataBlockStartEvent,
  type DataBlockDeltaEvent,
  type DataBlockEndEvent,
  type ThinkingBlockStartEvent,
  type ThinkingBlockDeltaEvent,
  type ThinkingBlockEndEvent,
  type HintBlockEvent,
  type ToolCallStartEvent,
  type ToolCallDeltaEvent,
  type ToolCallEndEvent,
  type ToolResultStartEvent,
  type ToolResultTextDeltaEvent,
  type ToolResultDataDeltaEvent,
  type ToolResultEndEvent,
  type ExceedMaxItersEvent,
  type RequireUserConfirmEvent,
  type RequireExternalExecutionEvent,
  type UserConfirmResultEvent,
  type UserInterruptEvent,
  type ExternalExecutionResultEvent,
  type CustomEvent,
  type AgentEvent,
  type ConfirmResult,
} from '../types/event.js';
import type { ToolCallBlock, ToolResultBlock, ToolResultState, TextBlock, DataBlock } from '../types/content-block.js';
import type { FinishedReason } from '../types/model.js';
import { generateId } from '../utils/id.js';
import { ReplyEndReason } from '../types/event.js';

// ─── Helpers ────────────────────────────────────────────────

function now(): string {
  return new Date().toISOString();
}

// ─── Reply events ─────────────────────────────────────────

export function replyStartEvent(
  fields: Omit<ReplyStartEvent, 'type' | 'id' | 'createdAt' | 'metadata'> &
    Partial<Pick<ReplyStartEvent, 'id' | 'createdAt' | 'metadata'>>,
): ReplyStartEvent {
  return {
    type: EventType.REPLY_START,
    id: fields.id ?? generateId(),
    createdAt: fields.createdAt ?? now(),
    metadata: fields.metadata ?? {},
    sessionId: fields.sessionId,
    replyId: fields.replyId,
    name: fields.name,
    role: fields.role ?? 'assistant',
  };
}

export function replyEndEvent(
  fields: Omit<ReplyEndEvent, 'type' | 'id' | 'createdAt' | 'metadata' | 'finishedReason'> &
    Partial<Pick<ReplyEndEvent, 'id' | 'createdAt' | 'metadata' | 'finishedReason'>>,
): ReplyEndEvent {
  return {
    type: EventType.REPLY_END,
    id: fields.id ?? generateId(),
    createdAt: fields.createdAt ?? now(),
    metadata: fields.metadata ?? {},
    sessionId: fields.sessionId,
    replyId: fields.replyId,
    finishedReason: fields.finishedReason ?? ReplyEndReason.COMPLETED,
  };
}

// ─── Model call events ────────────────────────────────────

export function modelCallStartEvent(
  fields: Omit<ModelCallStartEvent, 'type' | 'id' | 'createdAt' | 'metadata'> &
    Partial<Pick<ModelCallStartEvent, 'id' | 'createdAt' | 'metadata'>>,
): ModelCallStartEvent {
  return {
    type: EventType.MODEL_CALL_START,
    id: fields.id ?? generateId(),
    createdAt: fields.createdAt ?? now(),
    metadata: fields.metadata ?? {},
    replyId: fields.replyId,
    modelName: fields.modelName,
  };
}

export function modelCallEndEvent(
  fields: Omit<ModelCallEndEvent, 'type' | 'id' | 'createdAt' | 'metadata'> &
    Partial<Pick<ModelCallEndEvent, 'id' | 'createdAt' | 'metadata'>>,
): ModelCallEndEvent {
  return {
    type: EventType.MODEL_CALL_END,
    id: fields.id ?? generateId(),
    createdAt: fields.createdAt ?? now(),
    metadata: fields.metadata ?? {},
    replyId: fields.replyId,
    inputTokens: fields.inputTokens,
    outputTokens: fields.outputTokens,
    finishedReason: fields.finishedReason,
  };
}

// ─── Text block events ────────────────────────────────────

export function textBlockStartEvent(
  fields: Omit<TextBlockStartEvent, 'type' | 'id' | 'createdAt' | 'metadata'> &
    Partial<Pick<TextBlockStartEvent, 'id' | 'createdAt' | 'metadata'>>,
): TextBlockStartEvent {
  return {
    type: EventType.TEXT_BLOCK_START,
    id: fields.id ?? generateId(),
    createdAt: fields.createdAt ?? now(),
    metadata: fields.metadata ?? {},
    replyId: fields.replyId,
    blockId: fields.blockId,
  };
}

export function textBlockDeltaEvent(
  fields: Omit<TextBlockDeltaEvent, 'type' | 'id' | 'createdAt' | 'metadata'> &
    Partial<Pick<TextBlockDeltaEvent, 'id' | 'createdAt' | 'metadata'>>,
): TextBlockDeltaEvent {
  return {
    type: EventType.TEXT_BLOCK_DELTA,
    id: fields.id ?? generateId(),
    createdAt: fields.createdAt ?? now(),
    metadata: fields.metadata ?? {},
    replyId: fields.replyId,
    blockId: fields.blockId,
    delta: fields.delta,
  };
}

export function textBlockEndEvent(
  fields: Omit<TextBlockEndEvent, 'type' | 'id' | 'createdAt' | 'metadata'> &
    Partial<Pick<TextBlockEndEvent, 'id' | 'createdAt' | 'metadata'>>,
): TextBlockEndEvent {
  return {
    type: EventType.TEXT_BLOCK_END,
    id: fields.id ?? generateId(),
    createdAt: fields.createdAt ?? now(),
    metadata: fields.metadata ?? {},
    replyId: fields.replyId,
    blockId: fields.blockId,
  };
}

// ─── Data block events ────────────────────────────────────

export function dataBlockStartEvent(
  fields: Omit<DataBlockStartEvent, 'type' | 'id' | 'createdAt' | 'metadata'> &
    Partial<Pick<DataBlockStartEvent, 'id' | 'createdAt' | 'metadata'>>,
): DataBlockStartEvent {
  return {
    type: EventType.DATA_BLOCK_START,
    id: fields.id ?? generateId(),
    createdAt: fields.createdAt ?? now(),
    metadata: fields.metadata ?? {},
    replyId: fields.replyId,
    blockId: fields.blockId,
    mediaType: fields.mediaType,
  };
}

export function dataBlockDeltaEvent(
  fields: Omit<DataBlockDeltaEvent, 'type' | 'id' | 'createdAt' | 'metadata'> &
    Partial<Pick<DataBlockDeltaEvent, 'id' | 'createdAt' | 'metadata'>>,
): DataBlockDeltaEvent {
  return {
    type: EventType.DATA_BLOCK_DELTA,
    id: fields.id ?? generateId(),
    createdAt: fields.createdAt ?? now(),
    metadata: fields.metadata ?? {},
    replyId: fields.replyId,
    blockId: fields.blockId,
    data: fields.data,
    mediaType: fields.mediaType,
  };
}

export function dataBlockEndEvent(
  fields: Omit<DataBlockEndEvent, 'type' | 'id' | 'createdAt' | 'metadata'> &
    Partial<Pick<DataBlockEndEvent, 'id' | 'createdAt' | 'metadata'>>,
): DataBlockEndEvent {
  return {
    type: EventType.DATA_BLOCK_END,
    id: fields.id ?? generateId(),
    createdAt: fields.createdAt ?? now(),
    metadata: fields.metadata ?? {},
    replyId: fields.replyId,
    blockId: fields.blockId,
  };
}

// ─── Thinking block events ─────────────────────────────────

export function thinkingBlockStartEvent(
  fields: Omit<ThinkingBlockStartEvent, 'type' | 'id' | 'createdAt' | 'metadata'> &
    Partial<Pick<ThinkingBlockStartEvent, 'id' | 'createdAt' | 'metadata'>>,
): ThinkingBlockStartEvent {
  return {
    type: EventType.THINKING_BLOCK_START,
    id: fields.id ?? generateId(),
    createdAt: fields.createdAt ?? now(),
    metadata: fields.metadata ?? {},
    replyId: fields.replyId,
    blockId: fields.blockId,
  };
}

export function thinkingBlockDeltaEvent(
  fields: Omit<ThinkingBlockDeltaEvent, 'type' | 'id' | 'createdAt' | 'metadata'> &
    Partial<Pick<ThinkingBlockDeltaEvent, 'id' | 'createdAt' | 'metadata'>>,
): ThinkingBlockDeltaEvent {
  return {
    type: EventType.THINKING_BLOCK_DELTA,
    id: fields.id ?? generateId(),
    createdAt: fields.createdAt ?? now(),
    metadata: fields.metadata ?? {},
    replyId: fields.replyId,
    blockId: fields.blockId,
    delta: fields.delta,
  };
}

export function thinkingBlockEndEvent(
  fields: Omit<ThinkingBlockEndEvent, 'type' | 'id' | 'createdAt' | 'metadata'> &
    Partial<Pick<ThinkingBlockEndEvent, 'id' | 'createdAt' | 'metadata'>>,
): ThinkingBlockEndEvent {
  return {
    type: EventType.THINKING_BLOCK_END,
    id: fields.id ?? generateId(),
    createdAt: fields.createdAt ?? now(),
    metadata: fields.metadata ?? {},
    replyId: fields.replyId,
    blockId: fields.blockId,
  };
}

// ─── Hint block event ─────────────────────────────────────

export function hintBlockEvent(
  fields: Omit<HintBlockEvent, 'type' | 'id' | 'createdAt' | 'metadata'> &
    Partial<Pick<HintBlockEvent, 'id' | 'createdAt' | 'metadata'>>,
): HintBlockEvent {
  return {
    type: EventType.HINT_BLOCK,
    id: fields.id ?? generateId(),
    createdAt: fields.createdAt ?? now(),
    metadata: fields.metadata ?? {},
    replyId: fields.replyId,
    blockId: fields.blockId,
    source: fields.source ?? null,
    hint: fields.hint,
  };
}

// ─── Tool call events ─────────────────────────────────────

export function toolCallStartEvent(
  fields: Omit<ToolCallStartEvent, 'type' | 'id' | 'createdAt' | 'metadata'> &
    Partial<Pick<ToolCallStartEvent, 'id' | 'createdAt' | 'metadata'>>,
): ToolCallStartEvent {
  return {
    type: EventType.TOOL_CALL_START,
    id: fields.id ?? generateId(),
    createdAt: fields.createdAt ?? now(),
    metadata: fields.metadata ?? {},
    replyId: fields.replyId,
    toolCallId: fields.toolCallId,
    toolCallName: fields.toolCallName,
  };
}

export function toolCallDeltaEvent(
  fields: Omit<ToolCallDeltaEvent, 'type' | 'id' | 'createdAt' | 'metadata'> &
    Partial<Pick<ToolCallDeltaEvent, 'id' | 'createdAt' | 'metadata'>>,
): ToolCallDeltaEvent {
  return {
    type: EventType.TOOL_CALL_DELTA,
    id: fields.id ?? generateId(),
    createdAt: fields.createdAt ?? now(),
    metadata: fields.metadata ?? {},
    replyId: fields.replyId,
    toolCallId: fields.toolCallId,
    delta: fields.delta,
  };
}

export function toolCallEndEvent(
  fields: Omit<ToolCallEndEvent, 'type' | 'id' | 'createdAt' | 'metadata'> &
    Partial<Pick<ToolCallEndEvent, 'id' | 'createdAt' | 'metadata'>>,
): ToolCallEndEvent {
  return {
    type: EventType.TOOL_CALL_END,
    id: fields.id ?? generateId(),
    createdAt: fields.createdAt ?? now(),
    metadata: fields.metadata ?? {},
    replyId: fields.replyId,
    toolCallId: fields.toolCallId,
  };
}

// ─── Tool result events ───────────────────────────────────

export function toolResultStartEvent(
  fields: Omit<ToolResultStartEvent, 'type' | 'id' | 'createdAt' | 'metadata'> &
    Partial<Pick<ToolResultStartEvent, 'id' | 'createdAt' | 'metadata'>>,
): ToolResultStartEvent {
  return {
    type: EventType.TOOL_RESULT_START,
    id: fields.id ?? generateId(),
    createdAt: fields.createdAt ?? now(),
    metadata: fields.metadata ?? {},
    replyId: fields.replyId,
    toolCallId: fields.toolCallId,
    toolCallName: fields.toolCallName,
  };
}

export function toolResultTextDeltaEvent(
  fields: Omit<ToolResultTextDeltaEvent, 'type' | 'id' | 'createdAt' | 'metadata'> &
    Partial<Pick<ToolResultTextDeltaEvent, 'id' | 'createdAt' | 'metadata'>>,
): ToolResultTextDeltaEvent {
  return {
    type: EventType.TOOL_RESULT_TEXT_DELTA,
    id: fields.id ?? generateId(),
    createdAt: fields.createdAt ?? now(),
    metadata: fields.metadata ?? {},
    replyId: fields.replyId,
    toolCallId: fields.toolCallId,
    delta: fields.delta,
  };
}

export function toolResultDataDeltaEvent(
  fields: Omit<ToolResultDataDeltaEvent, 'type' | 'id' | 'createdAt' | 'metadata'> &
    Partial<Pick<ToolResultDataDeltaEvent, 'id' | 'createdAt' | 'metadata'>>,
): ToolResultDataDeltaEvent {
  return {
    type: EventType.TOOL_RESULT_DATA_DELTA,
    id: fields.id ?? generateId(),
    createdAt: fields.createdAt ?? now(),
    metadata: fields.metadata ?? {},
    replyId: fields.replyId,
    toolCallId: fields.toolCallId,
    blockId: fields.blockId ?? generateId(),
    mediaType: fields.mediaType,
    data: fields.data ?? null,
    url: fields.url ?? null,
  };
}

export function toolResultEndEvent(
  fields: Omit<ToolResultEndEvent, 'type' | 'id' | 'createdAt' | 'metadata'> &
    Partial<Pick<ToolResultEndEvent, 'id' | 'createdAt' | 'metadata'>>,
): ToolResultEndEvent {
  return {
    type: EventType.TOOL_RESULT_END,
    id: fields.id ?? generateId(),
    createdAt: fields.createdAt ?? now(),
    metadata: fields.metadata ?? {},
    replyId: fields.replyId,
    toolCallId: fields.toolCallId,
    state: fields.state,
  };
}

// ─── Exceed max iters event ───────────────────────────────

export function exceedMaxItersEvent(
  fields: Omit<ExceedMaxItersEvent, 'type' | 'id' | 'createdAt' | 'metadata'> &
    Partial<Pick<ExceedMaxItersEvent, 'id' | 'createdAt' | 'metadata'>>,
): ExceedMaxItersEvent {
  return {
    type: EventType.EXCEED_MAX_ITERS,
    id: fields.id ?? generateId(),
    createdAt: fields.createdAt ?? now(),
    metadata: fields.metadata ?? {},
    replyId: fields.replyId,
    name: fields.name,
  };
}

// ─── User confirm events ──────────────────────────────────

export function requireUserConfirmEvent(
  fields: Omit<RequireUserConfirmEvent, 'type' | 'id' | 'createdAt' | 'metadata'> &
    Partial<Pick<RequireUserConfirmEvent, 'id' | 'createdAt' | 'metadata'>>,
): RequireUserConfirmEvent {
  return {
    type: EventType.REQUIRE_USER_CONFIRM,
    id: fields.id ?? generateId(),
    createdAt: fields.createdAt ?? now(),
    metadata: fields.metadata ?? {},
    replyId: fields.replyId,
    toolCalls: fields.toolCalls,
  };
}

export function userConfirmResultEvent(
  fields: Omit<UserConfirmResultEvent, 'type' | 'id' | 'createdAt' | 'metadata'> &
    Partial<Pick<UserConfirmResultEvent, 'id' | 'createdAt' | 'metadata'>>,
): UserConfirmResultEvent {
  return {
    type: EventType.USER_CONFIRM_RESULT,
    id: fields.id ?? generateId(),
    createdAt: fields.createdAt ?? now(),
    metadata: fields.metadata ?? {},
    replyId: fields.replyId,
    confirmResults: fields.confirmResults,
  };
}

// ─── User interrupt event ─────────────────────────────────

export function userInterruptEvent(
  fields: Omit<UserInterruptEvent, 'type' | 'id' | 'createdAt' | 'metadata'> &
    Partial<Pick<UserInterruptEvent, 'id' | 'createdAt' | 'metadata'>>,
): UserInterruptEvent {
  return {
    type: EventType.USER_INTERRUPT,
    id: fields.id ?? generateId(),
    createdAt: fields.createdAt ?? now(),
    metadata: fields.metadata ?? {},
    replyId: fields.replyId,
  };
}

// ─── External execution events ────────────────────────────

export function requireExternalExecutionEvent(
  fields: Omit<RequireExternalExecutionEvent, 'type' | 'id' | 'createdAt' | 'metadata'> &
    Partial<Pick<RequireExternalExecutionEvent, 'id' | 'createdAt' | 'metadata'>>,
): RequireExternalExecutionEvent {
  return {
    type: EventType.REQUIRE_EXTERNAL_EXECUTION,
    id: fields.id ?? generateId(),
    createdAt: fields.createdAt ?? now(),
    metadata: fields.metadata ?? {},
    replyId: fields.replyId,
    toolCalls: fields.toolCalls,
  };
}

export function externalExecutionResultEvent(
  fields: Omit<ExternalExecutionResultEvent, 'type' | 'id' | 'createdAt' | 'metadata'> &
    Partial<Pick<ExternalExecutionResultEvent, 'id' | 'createdAt' | 'metadata'>>,
): ExternalExecutionResultEvent {
  return {
    type: EventType.EXTERNAL_EXECUTION_RESULT,
    id: fields.id ?? generateId(),
    createdAt: fields.createdAt ?? now(),
    metadata: fields.metadata ?? {},
    replyId: fields.replyId,
    executionResults: fields.executionResults,
  };
}

// ─── Custom event ─────────────────────────────────────────

export function customEvent(
  fields: Omit<CustomEvent, 'type' | 'id' | 'createdAt' | 'metadata'> &
    Partial<Pick<CustomEvent, 'id' | 'createdAt' | 'metadata'>>,
): CustomEvent {
  return {
    type: EventType.CUSTOM,
    id: fields.id ?? generateId(),
    createdAt: fields.createdAt ?? now(),
    metadata: fields.metadata ?? {},
    name: fields.name,
    value: fields.value ?? {},
  };
}
