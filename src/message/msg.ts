/**
 * Msg class and factory functions for AgentScope messages.
 * Port of agentscope.message._base
 */

import {
  type ContentBlock,
  type DataBlock,
  type ToolCallBlock,
  type ToolResultBlock,
  type ThinkingBlock,
  type HintBlock,
  type Base64Source,
  ToolCallState,
  ToolResultState,
  type PermissionRule,
} from '../types/content-block.js';
import { EventType, type AgentEvent } from '../types/event.js';
import { generateId } from '../utils/id.js';

// ─── Logger stub ────────────────────────────────────────────

const logger = {
  warn: (msg: string, ...args: unknown[]) => {
    console.warn(`[island-agent] ${msg}`, ...args);
  },
};

// ─── Helpers ────────────────────────────────────────────────

function assertUserContentBlocks(content: ContentBlock[]): void {
  for (const block of content) {
    if (block.type !== 'text' && block.type !== 'data') {
      throw new Error(
        'User message can only contain text blocks or data blocks.',
      );
    }
  }
}

function assertSystemContentBlocks(content: ContentBlock[]): void {
  for (const block of content) {
    if (block.type !== 'text') {
      throw new Error('System message can only contain text blocks.');
    }
  }
}

function toBlocks(content: string | ContentBlock[]): ContentBlock[] {
  if (typeof content === 'string') {
    return [{ type: 'text', text: content, id: generateId() }];
  }
  return content;
}

// ─── Usage ──────────────────────────────────────────────────

export interface Usage {
  inputTokens: number;
  outputTokens: number;
}

// ─── Msg class ──────────────────────────────────────────────

export class Msg {
  name: string;
  content: ContentBlock[];
  role: 'user' | 'assistant' | 'system';
  id: string;
  metadata: Record<string, unknown>;
  createdAt: string;
  finishedAt: string | null;
  usage: Usage | null;

  constructor(props: {
    name: string;
    content: ContentBlock[];
    role: 'user' | 'assistant' | 'system';
    id?: string;
    metadata?: Record<string, unknown>;
    createdAt?: string;
    finishedAt?: string | null;
    usage?: Usage | null;
  }) {
    this.name = props.name;
    this.content = props.content;
    this.role = props.role;
    this.id = props.id ?? generateId();
    this.metadata = props.metadata ?? {};
    this.createdAt = props.createdAt ?? new Date().toISOString();
    this.finishedAt = props.finishedAt ?? null;
    this.usage = props.usage ?? null;

    // Validate role-based content constraints
    switch (this.role) {
      case 'user':
        assertUserContentBlocks(this.content);
        break;
      case 'system':
        assertSystemContentBlocks(this.content);
        break;
      case 'assistant':
        break;
    }
  }

  // ─── Block query helpers ────────────────────────────────────

  hasContentBlocks(blockType?: string | string[]): boolean {
    if (blockType === undefined) return this.content.length > 0;
    const types = typeof blockType === 'string' ? [blockType] : blockType;
    return this.content.some((b) => types.includes(b.type));
  }

  getTextContent(separator = '\n'): string | null {
    const gathered: string[] = [];
    for (const block of this.content) {
      if (block.type === 'text') {
        gathered.push((block as TextBlock).text);
      }
    }
    return gathered.length > 0 ? gathered.join(separator) : null;
  }

  getContentBlocks(blockType?: string | string[]): ContentBlock[] {
    if (blockType === undefined) return [...this.content];
    const types = typeof blockType === 'string' ? [blockType] : blockType;
    return this.content.filter((b) => types.includes(b.type));
  }

  // ─── Internal helpers ────────────────────────────────────────

  private _findBlock(
    blockType: string,
    blockId: string,
  ): ContentBlock | undefined {
    return this.content.find(
      (b) => b.type === blockType && b.id === blockId,
    );
  }

  private _findToolCall(blockId: string): ToolCallBlock | undefined {
    const b = this.content.find(
      (b) => b.type === 'tool_call' && b.id === blockId,
    );
    return b as ToolCallBlock | undefined;
  }

  private _findToolResult(blockId: string): ToolResultBlock | undefined {
    const b = this.content.find(
      (b) => b.type === 'tool_result' && b.id === blockId,
    );
    return b as ToolResultBlock | undefined;
  }

  // ─── appendEvent — stream reconstruction ────────────────────

  appendEvent(event: AgentEvent): this {
    // CustomEvent doesn't have a replyId, skip it
    if (event.type === EventType.CUSTOM) {
      return this;
    }

    // Skip events whose reply_id doesn't match this message's id
    if (event.replyId !== this.id) {
      logger.warn(
        'Event %s with replyId %s does not match message id %s, skipping.',
        event.type,
        event.replyId,
        this.id,
      );
      return this;
    }

    switch (event.type) {
      case EventType.REPLY_END: {
        this.finishedAt = event.createdAt;
        break;
      }

      case EventType.MODEL_CALL_END: {
        if (this.usage === null) {
          this.usage = {
            inputTokens: event.inputTokens,
            outputTokens: event.outputTokens,
          };
        } else {
          this.usage.inputTokens += event.inputTokens;
          this.usage.outputTokens += event.outputTokens;
        }
        break;
      }

      case EventType.TEXT_BLOCK_START: {
        this.content.push({
          type: 'text',
          text: '',
          id: event.blockId,
        });
        break;
      }

      case EventType.TEXT_BLOCK_DELTA: {
        const block = this._findBlock('text', event.blockId);
        if (block === undefined) {
          logger.warn('TextBlock %s not found, skipping.', event.blockId);
        } else {
          (block as TextBlock).text += event.delta;
        }
        break;
      }

      case EventType.TEXT_BLOCK_END: {
        break;
      }

      case EventType.DATA_BLOCK_START: {
        this.content.push({
          type: 'data',
          id: event.blockId,
          source: { type: 'base64', data: '', mediaType: event.mediaType },
          name: null,
        });
        break;
      }

      case EventType.DATA_BLOCK_DELTA: {
        const block = this._findBlock('data', event.blockId);
        if (block === undefined) {
          logger.warn('DataBlock %s not found, skipping.', event.blockId);
        } else if (event.data !== undefined) {
          const dataBlock = block as DataBlock;
          const source = dataBlock.source;
          if (source.type === 'base64') {
            const existing = source.data
              ? Buffer.from(source.data, 'base64')
              : Buffer.alloc(0);
            const incoming = Buffer.from(event.data, 'base64');
            source.data = Buffer.concat([existing, incoming]).toString(
              'base64',
            );
          }
        }
        break;
      }

      case EventType.DATA_BLOCK_END: {
        break;
      }

      case EventType.THINKING_BLOCK_START: {
        this.content.push({
          type: 'thinking',
          thinking: '',
          id: event.blockId,
        });
        break;
      }

      case EventType.THINKING_BLOCK_DELTA: {
        const block = this._findBlock('thinking', event.blockId);
        if (block === undefined) {
          logger.warn(
            'ThinkingBlock %s not found, skipping.',
            event.blockId,
          );
        } else {
          (block as ThinkingBlock).thinking += event.delta;
        }
        break;
      }

      case EventType.THINKING_BLOCK_END: {
        break;
      }

      case EventType.HINT_BLOCK: {
        this.content.push({
          type: 'hint',
          id: event.blockId,
          hint: event.hint,
          source: event.source,
        });
        break;
      }

      case EventType.TOOL_CALL_START: {
        this.content.push({
          type: 'tool_call',
          id: event.toolCallId,
          name: event.toolCallName,
          input: '',
          state: ToolCallState.PENDING,
          suggestedRules: [],
        });
        break;
      }

      case EventType.TOOL_CALL_DELTA: {
        const block = this._findToolCall(event.toolCallId);
        if (block === undefined) {
          logger.warn(
            'ToolCallBlock %s not found, skipping.',
            event.toolCallId,
          );
        } else {
          block.input += event.delta;
        }
        break;
      }

      case EventType.TOOL_CALL_END: {
        break;
      }

      case EventType.TOOL_RESULT_START: {
        this.content.push({
          type: 'tool_result',
          id: event.toolCallId,
          name: event.toolCallName,
          output: [],
          state: ToolResultState.RUNNING,
          metadata: {},
        });
        break;
      }

      case EventType.TOOL_RESULT_TEXT_DELTA: {
        const block = this._findToolResult(event.toolCallId);
        if (block === undefined) {
          logger.warn(
            'ToolResultBlock %s not found, skipping.',
            event.toolCallId,
          );
        } else {
          if (typeof block.output === 'string') {
            block.output = [{ type: 'text', text: block.output, id: generateId() }];
          }
          const arr = block.output as (TextBlock | DataBlock)[];
          if (
            arr.length === 0 ||
            arr[arr.length - 1].type !== 'text'
          ) {
            arr.push({
              type: 'text',
              text: event.delta,
              id: generateId(),
            });
          } else {
            (arr[arr.length - 1] as TextBlock).text += event.delta;
          }
        }
        break;
      }

      case EventType.TOOL_RESULT_DATA_DELTA: {
        const block = this._findToolResult(event.toolCallId);
        if (block === undefined) {
          logger.warn(
            'ToolResultBlock %s not found, skipping.',
            event.toolCallId,
          );
        } else {
          if (typeof block.output === 'string') {
            block.output = [
              { type: 'text', text: block.output, id: generateId() },
            ];
          }
          const arr = block.output as (TextBlock | DataBlock)[];
          const src =
            event.data !== null
              ? {
                  type: 'base64' as const,
                  data: event.data!,
                  mediaType: event.mediaType,
                }
              : {
                  type: 'url' as const,
                  url: event.url!,
                  mediaType: event.mediaType,
                };
          arr.push({
            type: 'data',
            id: event.blockId,
            source: src,
            name: null,
          });
        }
        break;
      }

      case EventType.TOOL_RESULT_END: {
        const block = this._findToolResult(event.toolCallId);
        if (block === undefined) {
          logger.warn(
            'ToolResultBlock %s not found, skipping.',
            event.toolCallId,
          );
        } else {
          block.state = event.state;
          block.metadata = event.metadata;
        }
        // Mark paired ToolCallBlock as FINISHED
        const callBlock = this._findToolCall(event.toolCallId);
        if (callBlock !== undefined) {
          callBlock.state = ToolCallState.FINISHED;
        }
        break;
      }

      case EventType.REQUIRE_USER_CONFIRM: {
        for (const tc of event.toolCalls) {
          const b = this._findToolCall(tc.id);
          if (b !== undefined) {
            b.state = ToolCallState.ASKING;
            b.suggestedRules = tc.suggestedRules;
          }
        }
        break;
      }

      case EventType.USER_CONFIRM_RESULT: {
        for (const result of event.confirmResults) {
          const b = this._findToolCall(result.toolCall.id);
          if (b !== undefined && b.state === ToolCallState.ASKING) {
            b.state = result.confirmed
              ? ToolCallState.ALLOWED
              : ToolCallState.FINISHED;
          }
        }
        break;
      }

      case EventType.REQUIRE_EXTERNAL_EXECUTION: {
        for (const tc of event.toolCalls) {
          const b = this._findToolCall(tc.id);
          if (b !== undefined) {
            b.state = ToolCallState.SUBMITTED;
          }
        }
        break;
      }

      case EventType.EXTERNAL_EXECUTION_RESULT: {
        const existingIds = new Set<string>();
        for (const b of this.content) {
          if (b.type === 'tool_result') existingIds.add(b.id);
        }
        for (const result of event.executionResults) {
          if (!existingIds.has(result.id)) {
            this.content.push(result);
          }
        }
        break;
      }
    }

    return this;
  }

  // ─── Convert to plain object ────────────────────────────────

  toJSON(): Record<string, unknown> {
    return {
      name: this.name,
      content: this.content,
      role: this.role,
      id: this.id,
      metadata: this.metadata,
      createdAt: this.createdAt,
      finishedAt: this.finishedAt,
      usage: this.usage,
    };
  }
}

// ─── Factory functions ─────────────────────────────────────

export function UserMsg(
  name: string,
  content: string | (TextBlock | DataBlock)[],
  opts?: {
    metadata?: Record<string, unknown>;
    createdAt?: string;
    finishedAt?: string;
    id?: string;
  },
): Msg {
  const createdAt = opts?.createdAt ?? new Date().toISOString();
  const finishedAt = opts?.finishedAt ?? createdAt;
  return new Msg({
    name,
    content: toBlocks(content),
    role: 'user',
    metadata: opts?.metadata ?? {},
    createdAt,
    finishedAt,
    id: opts?.id,
  });
}

export function AssistantMsg(
  name: string,
  content: string | ContentBlock[],
  opts?: {
    metadata?: Record<string, unknown>;
    createdAt?: string;
    finishedAt?: string;
    id?: string;
    usage?: Usage | null;
  },
): Msg {
  return new Msg({
    name,
    content: toBlocks(content),
    role: 'assistant',
    metadata: opts?.metadata ?? {},
    createdAt: opts?.createdAt ?? new Date().toISOString(),
    finishedAt: opts?.finishedAt ?? null,
    id: opts?.id,
    usage: opts?.usage ?? null,
  });
}

export function SystemMsg(
  name: string,
  content: string | TextBlock[],
  opts?: {
    metadata?: Record<string, unknown>;
    createdAt?: string;
    finishedAt?: string;
    id?: string;
  },
): Msg {
  const createdAt = opts?.createdAt ?? new Date().toISOString();
  const finishedAt = opts?.finishedAt ?? createdAt;
  return new Msg({
    name,
    content: toBlocks(content),
    role: 'system',
    metadata: opts?.metadata ?? {},
    createdAt,
    finishedAt,
    id: opts?.id,
  });
}

// ─── Re-exports for built-in tools ───────────────────────────

import { createTextBlock as _ctb } from '../types/content-block.js';
export { createTextBlock } from '../types/content-block.js';
export type { DataBlock } from '../types/content-block.js';
export { ToolResultState, ToolCallState } from '../types/content-block.js';

/**
 * TextBlock class wrapper for `new TextBlock(...)` syntax.
 * Converts to a TextBlock interface via createTextBlock.
 */
export class TextBlock {
  readonly type: 'text' = 'text';
  text: string;
  id: string;
  constructor(text: string, id?: string) {
    const tb = _ctb(text, id);
    this.text = tb.text;
    this.id = tb.id;
  }
}
