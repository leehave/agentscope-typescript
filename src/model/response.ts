/**
 * ChatResponse and StructuredResponse with streaming append methods.
 * Port of agentscope.model._model_response
 */

import {
  type TextBlock,
  type ThinkingBlock,
  type ToolCallBlock,
  type DataBlock,
  type ContentBlock,
  type Base64Source,
} from '../types/content-block.js';
import type { ChatUsage } from '../types/model.js';
import { FinishedReason } from '../types/model.js';
import { generateId } from '../utils/id.js';

// ─── ChatResponse ────────────────────────────────────────────

export class ChatResponse {
  content: (TextBlock | ToolCallBlock | ThinkingBlock | DataBlock)[];
  isLast: boolean;
  id: string;
  createdAt: string;
  usage: ChatUsage | null;
  finishedReason: FinishedReason;
  metadata: Record<string, unknown>;

  constructor(props: {
    content?: (TextBlock | ToolCallBlock | ThinkingBlock | DataBlock)[];
    isLast?: boolean;
    id?: string;
    createdAt?: string;
    usage?: ChatUsage | null;
    finishedReason?: FinishedReason;
    metadata?: Record<string, unknown>;
  }) {
    this.content = props.content ?? [];
    this.isLast = props.isLast ?? false;
    this.id = props.id ?? generateId();
    this.createdAt = props.createdAt ?? new Date().toISOString();
    this.usage = props.usage ?? null;
    this.finishedReason = props.finishedReason ?? FinishedReason.COMPLETED;
    this.metadata = props.metadata ?? {};
  }

  // ─── Streaming append methods ───────────────────────────────

  appendText(text: string, blockId?: string): this {
    for (const block of this.content) {
      if (block.type === 'text' && (blockId === undefined || block.id === blockId)) {
        (block as TextBlock).text += text;
        return this;
      }
    }
    this.content.push({
      type: 'text',
      text,
      id: blockId ?? generateId(),
    });
    return this;
  }

  appendThinking(thinking: string, blockId?: string): this {
    for (const block of this.content) {
      if (block.type === 'thinking' && (blockId === undefined || block.id === blockId)) {
        (block as ThinkingBlock).thinking += thinking;
        return this;
      }
    }
    this.content.push({
      type: 'thinking',
      thinking,
      id: blockId ?? generateId(),
    });
    return this;
  }

  appendToolCall(blockId: string, name: string, input: string): this {
    for (const block of this.content) {
      if (block.type === 'tool_call' && block.id === blockId) {
        (block as ToolCallBlock).input += input;
        return this;
      }
    }
    this.content.push({
      type: 'tool_call',
      id: blockId,
      name,
      input,
      state: 'pending' as any,
      suggestedRules: [],
    });
    return this;
  }

  appendDataBlock(
    blockId: string,
    data: Uint8Array,
    mediaType: string,
    name?: string,
  ): this {
    const encoded = Buffer.from(data).toString('base64');

    for (const block of this.content) {
      if (
        block.type === 'data' &&
        block.id === blockId &&
        (block as DataBlock).source.type === 'base64' &&
        (block as DataBlock).source.mediaType === mediaType
      ) {
        const dataBlock = block as DataBlock;
        const source = dataBlock.source as Base64Source;
        const oldBytes = source.data
          ? Buffer.from(source.data, 'base64')
          : Buffer.alloc(0);
        const incoming = Buffer.from(data);
        source.data = Buffer.concat([oldBytes, incoming]).toString('base64');
        return this;
      }
    }

    this.content.push({
      type: 'data',
      id: blockId,
      source: {
        type: 'base64',
        data: encoded,
        mediaType,
      },
      name: name ?? null,
    });
    return this;
  }

  // ─── Merge another ChatResponse ─────────────────────────────

  appendChatResponse(other: ChatResponse): this {
    const newBlockMap = new Map<string, ContentBlock>();
    for (const block of other.content) {
      newBlockMap.set(block.id, block);
    }

    for (const block of this.content) {
      if (newBlockMap.has(block.id)) {
        const deltaBlock = newBlockMap.get(block.id)!;

        switch (block.type) {
          case 'thinking': {
            const tBlock = block as ThinkingBlock;
            const dBlock = deltaBlock as ThinkingBlock;
            tBlock.thinking += dBlock.thinking;
            break;
          }
          case 'text': {
            const tBlock = block as TextBlock;
            const dBlock = deltaBlock as TextBlock;
            tBlock.text += dBlock.text;
            break;
          }
          case 'tool_call': {
            const tBlock = block as ToolCallBlock;
            const dBlock = deltaBlock as ToolCallBlock;
            tBlock.input += dBlock.input;
            break;
          }
          case 'data': {
            const tBlock = block as DataBlock;
            const dBlock = deltaBlock as DataBlock;
            if (
              tBlock.source.type === 'base64' &&
              dBlock.source.type === 'base64' &&
              tBlock.source.mediaType === dBlock.source.mediaType
            ) {
              if (tBlock.source.mediaType.startsWith('audio/')) {
                const oldBytes = tBlock.source.data
                  ? Buffer.from(tBlock.source.data, 'base64')
                  : Buffer.alloc(0);
                const deltaBytes = dBlock.source.data
                  ? Buffer.from(dBlock.source.data, 'base64')
                  : Buffer.alloc(0);
                tBlock.source.data = Buffer.concat([
                  oldBytes,
                  deltaBytes,
                ]).toString('base64');
              } else {
                tBlock.source.data = dBlock.source.data;
              }
            } else {
              tBlock.source = dBlock.source;
            }
            break;
          }
        }

        newBlockMap.delete(block.id);
      }
    }

    // Add remaining new blocks
    for (const block of newBlockMap.values()) {
      this.content.push(block as any);
    }

    // Override usage
    if (other.usage) {
      this.usage = other.usage;
    }

    return this;
  }

  // ─── Get tool calls ──────────────────────────────────────────

  getToolCalls(): ToolCallBlock[] {
    const calls: ToolCallBlock[] = [];
    for (const block of this.content) {
      if (block.type === 'tool_call') {
        calls.push(block as ToolCallBlock);
      }
    }
    return calls;
  }

  // ─── Serialization ──────────────────────────────────────────

  toJSON(): Record<string, unknown> {
    return {
      id: this.id,
      content: this.content,
      isLast: this.isLast,
      createdAt: this.createdAt,
      usage: this.usage,
      finishedReason: this.finishedReason,
      metadata: this.metadata,
    };
  }
}

// ─── StructuredResponse ──────────────────────────────────────

export class StructuredResponse {
  content: Record<string, unknown>;
  id: string;
  createdAt: string;
  usage: ChatUsage | null;
  metadata: Record<string, unknown>;
  finishedReason: FinishedReason;

  constructor(props: {
    content: Record<string, unknown>;
    id?: string;
    createdAt?: string;
    usage?: ChatUsage | null;
    metadata?: Record<string, unknown>;
    finishedReason?: FinishedReason;
  }) {
    this.content = props.content;
    this.id = props.id ?? generateId();
    this.createdAt = props.createdAt ?? new Date().toISOString();
    this.usage = props.usage ?? null;
    this.metadata = props.metadata ?? {};
    this.finishedReason = props.finishedReason ?? FinishedReason.COMPLETED;
  }

  toJSON(): Record<string, unknown> {
    return {
      id: this.id,
      content: this.content,
      createdAt: this.createdAt,
      usage: this.usage,
      metadata: this.metadata,
      finishedReason: this.finishedReason,
    };
  }
}
