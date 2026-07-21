/**
 * Translate pi-agent-core AgentEvent → island-agent fine-grained events.
 *
 * pi-agent-core emits 10 lifecycle events. Island-agent has 28 fine-grained
 * events with start/delta/end patterns for text, thinking, and tool calls.
 *
 * The key is the `message_update` event which carries an `assistantMessageEvent`
 * (pi-ai AssistantMessageEvent) — this provides the granular deltas we need
 * to reconstruct island-agent's block-level events.
 */

import type { AgentEvent as PiAgentEvent } from '@earendil-works/pi-agent-core';
import type { AssistantMessageEvent } from '@earendil-works/pi-ai';
import type { AgentEvent } from '../types/event.js';
import { EventType, ReplyEndReason } from '../types/event.js';
import type { FinishedReason } from '../types/model.js';
import { generateId } from '../utils/id.js';

// ─── Block state machine ────────────────────────────────────

interface BlockState {
  /** Currently open text block (contentIndex → blockId). */
  textBlocks: Map<number, string>;
  /** Currently open thinking block (contentIndex → blockId). */
  thinkingBlocks: Map<number, string>;
  /** Currently open tool calls (contentIndex → blockId). */
  toolCalls: Map<number, string>;
  /** Reply ID for the current turn. */
  replyId: string;
  /** Session ID. */
  sessionId: string;
  /** Agent name. */
  agentName: string;
  /** Model name. */
  modelName: string;
  /** Whether MODEL_CALL_START has been emitted. */
  modelCallStarted: boolean;
  /** Whether we've received any message_update for the current assistant message. */
  hasSeenUpdate: boolean;
}

function createBlockState(replyId: string, sessionId: string, agentName: string, modelName: string): BlockState {
  return {
    textBlocks: new Map(),
    thinkingBlocks: new Map(),
    toolCalls: new Map(),
    replyId,
    sessionId,
    agentName,
    modelName,
    modelCallStarted: false,
    hasSeenUpdate: false,
  };
}

function closeAllBlocks(state: BlockState): AgentEvent[] {
  const events: AgentEvent[] = [];

  for (const [, blockId] of state.textBlocks) {
    events.push(makeEvent({ type: EventType.TEXT_BLOCK_END, replyId: state.replyId, blockId }));
  }
  for (const [, blockId] of state.thinkingBlocks) {
    events.push(makeEvent({ type: EventType.THINKING_BLOCK_END, replyId: state.replyId, blockId }));
  }
  for (const [, toolCallId] of state.toolCalls) {
    events.push(makeEvent({ type: EventType.TOOL_CALL_END, replyId: state.replyId, toolCallId }));
  }

  state.textBlocks.clear();
  state.thinkingBlocks.clear();
  state.toolCalls.clear();

  return events;
}

// ─── Event factory helper ───────────────────────────────────

function makeEvent(fields: Record<string, unknown>): AgentEvent {
  return {
    id: generateId(),
    createdAt: new Date().toISOString(),
    metadata: {},
    ...fields,
  } as AgentEvent;
}

// ─── Synthesize block events from full message ──────────────

/**
 * When pi-agent-core emits a complete assistant message without
 * streaming deltas (non-streaming or done-only), synthesize the
 * island-agent block start/delta/end events from the message content.
 */
function synthesizeBlockEvents(
  state: BlockState,
  message: { role: string; content: any[] },
): AgentEvent[] {
  const events: AgentEvent[] = [];

  // Emit MODEL_CALL_START if not already
  if (!state.modelCallStarted) {
    state.modelCallStarted = true;
    events.push(makeEvent({
      type: EventType.MODEL_CALL_START,
      replyId: state.replyId,
      modelName: (message as any).model ?? state.modelName,
    }));
  }

  for (let i = 0; i < message.content.length; i++) {
    const block = message.content[i];
    const contentIndex = i;

    if (block.type === 'text') {
      const blockId = generateId();
      events.push(makeEvent({ type: EventType.TEXT_BLOCK_START, replyId: state.replyId, blockId }));
      events.push(makeEvent({ type: EventType.TEXT_BLOCK_DELTA, replyId: state.replyId, blockId, delta: block.text }));
      events.push(makeEvent({ type: EventType.TEXT_BLOCK_END, replyId: state.replyId, blockId }));
    } else if (block.type === 'thinking') {
      const blockId = generateId();
      events.push(makeEvent({ type: EventType.THINKING_BLOCK_START, replyId: state.replyId, blockId }));
      events.push(makeEvent({ type: EventType.THINKING_BLOCK_DELTA, replyId: state.replyId, blockId, delta: block.thinking }));
      events.push(makeEvent({ type: EventType.THINKING_BLOCK_END, replyId: state.replyId, blockId }));
    } else if (block.type === 'toolCall') {
      const toolCallId = block.id ?? generateId();
      events.push(makeEvent({
        type: EventType.TOOL_CALL_START,
        replyId: state.replyId,
        toolCallId,
        toolCallName: block.name ?? 'unknown',
      }));
      events.push(makeEvent({
        type: EventType.TOOL_CALL_DELTA,
        replyId: state.replyId,
        toolCallId,
        delta: typeof block.arguments === 'string' ? block.arguments : JSON.stringify(block.arguments ?? {}),
      }));
      events.push(makeEvent({ type: EventType.TOOL_CALL_END, replyId: state.replyId, toolCallId }));
    }
  }

  return events;
}

function synthesizeModelCallEnd(
  state: BlockState,
  message: { usage?: { input?: number; output?: number }; stopReason?: string },
): AgentEvent {
  const inputTokens = message.usage?.input ?? 0;
  const outputTokens = message.usage?.output ?? 0;
  const finishedReason: FinishedReason = 'completed' as FinishedReason;

  return makeEvent({
    type: EventType.MODEL_CALL_END,
    replyId: state.replyId,
    inputTokens,
    outputTokens,
    finishedReason,
  });
}

// ─── AssistantMessageEvent → island-agent events ────────────

function translateAssistantMessageEvent(
  state: BlockState,
  evt: AssistantMessageEvent,
): AgentEvent[] {
  const events: AgentEvent[] = [];

  switch (evt.type) {
    case 'start': {
      if (!state.modelCallStarted) {
        state.modelCallStarted = true;
        const modelName = evt.partial?.model ?? state.modelName;
        events.push(makeEvent({
          type: EventType.MODEL_CALL_START,
          replyId: state.replyId,
          modelName,
        }));
      }
      break;
    }

    case 'text_start': {
      const blockId = generateId();
      state.textBlocks.set(evt.contentIndex, blockId);
      events.push(makeEvent({
        type: EventType.TEXT_BLOCK_START,
        replyId: state.replyId,
        blockId,
      }));
      break;
    }

    case 'text_delta': {
      let blockId = state.textBlocks.get(evt.contentIndex);
      if (!blockId) {
        blockId = generateId();
        state.textBlocks.set(evt.contentIndex, blockId);
        events.push(makeEvent({
          type: EventType.TEXT_BLOCK_START,
          replyId: state.replyId,
          blockId,
        }));
      }
      events.push(makeEvent({
        type: EventType.TEXT_BLOCK_DELTA,
        replyId: state.replyId,
        blockId,
        delta: evt.delta,
      }));
      break;
    }

    case 'text_end': {
      const blockId = state.textBlocks.get(evt.contentIndex);
      if (blockId) {
        state.textBlocks.delete(evt.contentIndex);
        events.push(makeEvent({
          type: EventType.TEXT_BLOCK_END,
          replyId: state.replyId,
          blockId,
        }));
      }
      break;
    }

    case 'thinking_start': {
      const blockId = generateId();
      state.thinkingBlocks.set(evt.contentIndex, blockId);
      events.push(makeEvent({
        type: EventType.THINKING_BLOCK_START,
        replyId: state.replyId,
        blockId,
      }));
      break;
    }

    case 'thinking_delta': {
      let blockId = state.thinkingBlocks.get(evt.contentIndex);
      if (!blockId) {
        blockId = generateId();
        state.thinkingBlocks.set(evt.contentIndex, blockId);
        events.push(makeEvent({
          type: EventType.THINKING_BLOCK_START,
          replyId: state.replyId,
          blockId,
        }));
      }
      events.push(makeEvent({
        type: EventType.THINKING_BLOCK_DELTA,
        replyId: state.replyId,
        blockId,
        delta: evt.delta,
      }));
      break;
    }

    case 'thinking_end': {
      const blockId = state.thinkingBlocks.get(evt.contentIndex);
      if (blockId) {
        state.thinkingBlocks.delete(evt.contentIndex);
        events.push(makeEvent({
          type: EventType.THINKING_BLOCK_END,
          replyId: state.replyId,
          blockId,
        }));
      }
      break;
    }

    case 'toolcall_start': {
      const partial = evt.partial;
      const tc = partial?.content?.[evt.contentIndex];
      const toolCallId = (tc as { id?: string })?.id ?? generateId();
      const toolName = (tc as { name?: string })?.name ?? 'unknown';
      state.toolCalls.set(evt.contentIndex, toolCallId);
      events.push(makeEvent({
        type: EventType.TOOL_CALL_START,
        replyId: state.replyId,
        toolCallId,
        toolCallName: toolName,
      }));
      break;
    }

    case 'toolcall_delta': {
      const toolCallId = state.toolCalls.get(evt.contentIndex);
      if (toolCallId) {
        events.push(makeEvent({
          type: EventType.TOOL_CALL_DELTA,
          replyId: state.replyId,
          toolCallId,
          delta: evt.delta,
        }));
      }
      break;
    }

    case 'toolcall_end': {
      const toolCallId = state.toolCalls.get(evt.contentIndex);
      if (toolCallId) {
        state.toolCalls.delete(evt.contentIndex);
        events.push(makeEvent({
          type: EventType.TOOL_CALL_END,
          replyId: state.replyId,
          toolCallId,
        }));
      }
      break;
    }

    case 'done': {
      events.push(...closeAllBlocks(state));
      state.modelCallStarted = false;

      const msg = evt.message;
      const inputTokens = msg.usage?.input ?? 0;
      const outputTokens = msg.usage?.output ?? 0;
      const finishedReason: FinishedReason = msg.stopReason === 'stop'
        ? 'completed' as FinishedReason
        : msg.stopReason === 'length'
          ? 'completed' as FinishedReason
          : msg.stopReason === 'toolUse'
            ? 'completed' as FinishedReason
            : 'completed' as FinishedReason;

      events.push(makeEvent({
        type: EventType.MODEL_CALL_END,
        replyId: state.replyId,
        inputTokens,
        outputTokens,
        finishedReason,
      }));
      break;
    }

    case 'error': {
      events.push(...closeAllBlocks(state));
      state.modelCallStarted = false;

      events.push(makeEvent({
        type: EventType.MODEL_CALL_END,
        replyId: state.replyId,
        inputTokens: 0,
        outputTokens: 0,
        finishedReason: 'interrupted' as FinishedReason,
      }));
      break;
    }
  }

  return events;
}

// ─── Main event translator ──────────────────────────────────

export interface EventAdapterState {
  blockState: BlockState | null;
  turnCount: number;
  maxIters: number;
}

export function createEventAdapter(
  sessionId: string,
  agentName: string,
  modelName: string,
  maxIters: number = 20,
): EventAdapterState {
  return {
    blockState: null,
    turnCount: 0,
    maxIters,
  };
}

/**
 * Translate a single pi-agent-core AgentEvent to zero or more island-agent AgentEvents.
 */
export function translatePiEvent(
  adapterState: EventAdapterState,
  piEvent: PiAgentEvent,
): AgentEvent[] {
  const events: AgentEvent[] = [];

  switch (piEvent.type) {
    case 'agent_start': {
      const replyId = generateId();
      adapterState.turnCount = 0;
      adapterState.blockState = createBlockState(
        replyId,
        'session', // will be overridden
        'agent',   // will be overridden
        'unknown',
      );
      break;
    }

    case 'agent_end': {
      break;
    }

    case 'turn_start': {
      adapterState.turnCount++;
      const bs = adapterState.blockState;
      if (bs) {
        bs.modelCallStarted = false;
      }
      break;
    }

    case 'turn_end': {
      break;
    }

    case 'message_start': {
      const msg = piEvent.message;
      if (msg.role === 'assistant' && adapterState.blockState) {
        const bs = adapterState.blockState;
        bs.hasSeenUpdate = false;
        bs.modelCallStarted = false;
      }
      break;
    }

    case 'message_update': {
      const bs = adapterState.blockState;
      if (bs && piEvent.assistantMessageEvent) {
        bs.hasSeenUpdate = true;
        const subEvents = translateAssistantMessageEvent(bs, piEvent.assistantMessageEvent);
        events.push(...subEvents);
      }
      break;
    }

    case 'message_end': {
      const bs = adapterState.blockState;
      if (bs) {
        const msg = piEvent.message as any;
        // Only process assistant messages - skip non-assistant message_end events
        if (msg?.role === 'assistant') {
          // If no streaming deltas were seen, synthesize block events from the full message
          if (!bs.hasSeenUpdate && msg.content) {
            events.push(...synthesizeBlockEvents(bs, msg));
          } else {
            events.push(...closeAllBlocks(bs));
          }
          bs.modelCallStarted = false;
          bs.hasSeenUpdate = false;
          events.push(synthesizeModelCallEnd(bs, msg ?? {}));
        }
      }
      break;
    }

    case 'tool_execution_start': {
      const bs = adapterState.blockState;
      events.push(makeEvent({
        type: EventType.TOOL_RESULT_START,
        replyId: bs?.replyId ?? '',
        toolCallId: piEvent.toolCallId,
        toolCallName: piEvent.toolName,
      }));
      break;
    }

    case 'tool_execution_update': {
      const bs = adapterState.blockState;
      if (piEvent.partialResult?.content) {
        for (const c of piEvent.partialResult.content) {
          if (c.type === 'text') {
            events.push(makeEvent({
              type: EventType.TOOL_RESULT_TEXT_DELTA,
              replyId: bs?.replyId ?? '',
              toolCallId: piEvent.toolCallId,
              delta: c.text,
            }));
          } else if (c.type === 'image') {
            events.push(makeEvent({
              type: EventType.TOOL_RESULT_DATA_DELTA,
              replyId: bs?.replyId ?? '',
              toolCallId: piEvent.toolCallId,
              blockId: generateId(),
              mediaType: c.mimeType,
              data: c.data,
              url: null,
            }));
          }
        }
      }
      break;
    }

    case 'tool_execution_end': {
      const bs = adapterState.blockState;
      const state = piEvent.isError ? 'error' : 'success';
      events.push(makeEvent({
        type: EventType.TOOL_RESULT_END,
        replyId: bs?.replyId ?? '',
        toolCallId: piEvent.toolCallId,
        state,
        metadata: {},
      }));
      break;
    }
  }

  return events;
}
