/**
 * Bidirectional conversion between island-agent Msg and pi-ai Message types.
 *
 * Also provides the `convertToLlm` hook for pi-agent-core's Agent constructor.
 */

import type { AgentMessage } from '@earendil-works/pi-agent-core';
import type {
  UserMessage,
  AssistantMessage,
  ToolResultMessage,
  Message,
  TextContent,
  ImageContent,
} from '@earendil-works/pi-ai';
import { Msg, UserMsg } from '../message/msg.js';
import type {
  TextBlock,
  DataBlock,
  ToolCallBlock,
  ToolResultBlock,
  ThinkingBlock,
  ContentBlock,
} from '../types/content-block.js';
import { ToolCallState } from '../types/content-block.js';
import { generateId } from '../utils/id.js';

// ─── island-agent → pi-ai ──────────────────────────────────

function blocksToUserContent(blocks: ContentBlock[]): string | (TextContent | ImageContent)[] {
  const texts: string[] = [];
  const images: ImageContent[] = [];

  for (const block of blocks) {
    if (block.type === 'text') {
      texts.push((block as TextBlock).text);
    } else if (block.type === 'data') {
      const db = block as DataBlock;
      if (db.source.type === 'base64' && db.source.mediaType?.startsWith('image/')) {
        images.push({ type: 'image', data: db.source.data, mimeType: db.source.mediaType });
      }
    }
  }

  if (images.length === 0 && texts.length === 1) {
    return texts[0];
  }
  const result: (TextContent | ImageContent)[] = [];
  if (texts.length > 0) {
    result.push({ type: 'text', text: texts.join('\n') });
  }
  result.push(...images);
  return result.length > 0 ? result : '';
}

function blocksToAssistantContent(
  blocks: ContentBlock[],
): { content: AssistantMessage['content']; toolCalls: ToolCallBlock[] } {
  const content: AssistantMessage['content'] = [];
  const toolCalls: ToolCallBlock[] = [];

  for (const block of blocks) {
    if (block.type === 'text') {
      content.push({ type: 'text', text: (block as TextBlock).text });
    } else if (block.type === 'thinking') {
      content.push({ type: 'thinking', thinking: (block as ThinkingBlock).thinking });
    } else if (block.type === 'tool_call') {
      const tc = block as ToolCallBlock;
      toolCalls.push(tc);
      content.push({
        type: 'toolCall',
        id: tc.id,
        name: tc.name,
        arguments: safeJsonParse(tc.input) ?? {},
      });
    }
  }

  return { content, toolCalls };
}

function safeJsonParse(input: string): Record<string, unknown> | null {
  try {
    return JSON.parse(input);
  } catch {
    return null;
  }
}

/**
 * Convert an island-agent Msg to a pi-ai AgentMessage.
 */
export function msgToAgentMessage(msg: Msg): AgentMessage | null {
  const ts = Date.now();

  if (msg.role === 'user') {
    const content = blocksToUserContent(msg.content);
    return {
      role: 'user',
      content,
      timestamp: ts,
    } as UserMessage as AgentMessage;
  }

  if (msg.role === 'assistant') {
    const { content, toolCalls } = blocksToAssistantContent(msg.content);
    return {
      role: 'assistant',
      content,
      api: 'openai-completions',
      provider: 'openai',
      model: msg.name ?? 'unknown',
      usage: {
        input: msg.usage?.inputTokens ?? 0,
        output: msg.usage?.outputTokens ?? 0,
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: (msg.usage?.inputTokens ?? 0) + (msg.usage?.outputTokens ?? 0),
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
      },
      stopReason: 'stop',
      timestamp: ts,
    } as AssistantMessage as AgentMessage;
  }

  // System messages are handled separately (via agent.state.systemPrompt)
  return null;
}

/**
 * Convert island-agent ToolResultBlocks to pi-ai ToolResultMessages.
 * Returns null if the message does not contain any tool results.
 */
export function msgToToolResults(msg: Msg): ToolResultMessage[] {
  const results: ToolResultMessage[] = [];
  const ts = Date.now();

  for (const block of msg.content) {
    if (block.type !== 'tool_result') continue;
    const tr = block as ToolResultBlock;

    let content: (TextContent | ImageContent)[];
    if (typeof tr.output === 'string') {
      content = [{ type: 'text', text: tr.output }];
    } else {
      content = tr.output.map((b: TextBlock | DataBlock) => {
        if (b.type === 'text') return { type: 'text' as const, text: b.text };
        const db = b as DataBlock;
        if (db.source.type === 'base64' && db.source.mediaType?.startsWith('image/')) {
          return { type: 'image' as const, data: db.source.data, mimeType: db.source.mediaType };
        }
        return { type: 'text' as const, text: `[data: ${db.source.type}]` };
      });
    }

    results.push({
      role: 'toolResult',
      toolCallId: tr.id,
      toolName: tr.name,
      content,
      isError: tr.state === 'error' || tr.state === 'denied',
      timestamp: ts,
    });
  }

  return results;
}

// ─── convertToLlm hook ─────────────────────────────────────

/**
 * pi-agent-core `convertToLlm` hook.
 *
 * Transforms the AgentMessage[] transcript to LLM-compatible Message[]
 * before each model call. Filters out non-LLM messages and converts
 * island-agent internal message formats.
 */
export function convertToLlm(messages: AgentMessage[]): Message[] {
  const llmMessages: Message[] = [];

  for (const msg of messages) {
    if (msg.role === 'user') {
      llmMessages.push(msg as unknown as UserMessage);
    } else if (msg.role === 'assistant') {
      llmMessages.push(msg as unknown as AssistantMessage);
    } else if (msg.role === 'toolResult') {
      llmMessages.push(msg as unknown as ToolResultMessage);
    }
    // Skip system messages and custom message types
  }

  return llmMessages;
}

// ─── pi-ai → island-agent ──────────────────────────────────

/**
 * Convert a pi-ai Message back to an island-agent Msg.
 * Used for observe() and downstream consumers.
 */
export function agentMessageToMsg(agentMsg: AgentMessage, name?: string): Msg {
  const msg = agentMsg as unknown as Message;
  const ts = new Date().toISOString();

  if (msg.role === 'user') {
    if (typeof msg.content === 'string') {
      return UserMsg(name ?? 'user', msg.content, { id: generateId(), createdAt: ts });
    }
    const blocks: ContentBlock[] = (msg.content as (TextContent | ImageContent)[]).map((c) => {
      if (c.type === 'text') return { type: 'text', text: c.text, id: generateId() };
      return {
        type: 'data',
        name: null,
        id: generateId(),
        source: { type: 'base64', data: c.data, mediaType: c.mimeType },
      };
    });
    return new Msg({
      name: name ?? 'user',
      content: blocks,
      role: 'user',
      id: generateId(),
    });
  }

  if (msg.role === 'assistant') {
    const blocks: ContentBlock[] = (msg.content as AssistantMessage['content']).map((c) => {
      switch (c.type) {
        case 'text':
          return { type: 'text' as const, text: c.text, id: generateId() } as TextBlock;
        case 'thinking':
          return { type: 'thinking' as const, thinking: c.thinking, id: generateId() } as ThinkingBlock;
        case 'toolCall':
          return {
            type: 'tool_call' as const,
            id: c.id,
            name: c.name,
            input: JSON.stringify(c.arguments),
            state: ToolCallState.PENDING,
          } as ToolCallBlock;
        default:
          return { type: 'text' as const, text: '', id: generateId() } as TextBlock;
      }
    });
    return new Msg({
      name: name ?? 'assistant',
      content: blocks,
      role: 'assistant',
      id: generateId(),
    });
  }

  // ToolResult
  const tr = msg as unknown as ToolResultMessage;
  let output: string | (TextBlock | DataBlock)[];
  if (typeof tr.content === 'string') {
    output = tr.content;
  } else {
    output = (tr.content as (TextContent | ImageContent)[]).map((c) => {
      if (c.type === 'text') return { type: 'text', text: c.text, id: generateId() };
      return {
        type: 'data',
        name: null,
        id: generateId(),
        source: { type: 'base64', data: c.data, mediaType: c.mimeType },
      } as DataBlock;
    });
  }

  return new Msg({
    name: name ?? 'system',
    content: [{
      type: 'tool_result',
      id: tr.toolCallId,
      name: tr.toolName,
      output,
      state: tr.isError ? 'error' : 'success',
      metadata: {},
    } as ToolResultBlock],
    role: 'assistant',
    id: generateId(),
  });
}
