/**
 * Gemini formatters — formats messages for the Google Gemini API.
 *
 * Port of agentscope.formatter._gemini_formatter
 *
 * Key differences from other providers:
 * - Uses `parts` array with `text`/`inline_data`/`function_call`/`function_response`
 * - Role mapping: `assistant` → `model`, `user` → `user`
 * - Supports: text, image/*, audio/*, video/*
 * - Tool calls → `function_call` with `args` as dict
 * - Tool results → `function_response` with `response.output`
 */

import { promises as fsp } from 'node:fs';
import { FormatterBase, isTextBlock, isDataBlock, isToolCallBlock, isToolResultBlock } from './base.js';
import type { Msg } from '../types/message.js';
import type {
  ContentBlock,
  TextBlock,
  DataBlock,
  ToolCallBlock,
  ToolResultBlock,
  HintBlock,
  ThinkingBlock,
  Base64Source,
  URLSource,
} from '../types/content-block.js';

// ─── fnmatch helper ──────────────────────────────────────────────

function fnmatch(name: string, pattern: string): boolean {
  if (pattern === '*') return true;
  if (!pattern.includes('*')) return name === pattern;
  const parts = pattern.split('*');
  if (parts.length === 2 && parts[0] === '') return name.endsWith(parts[1]);
  if (parts.length === 2 && parts[1] === '') return name.startsWith(parts[0]);
  return name.startsWith(parts[0]) && name.endsWith(parts[parts.length - 1]);
}

function isHintBlock(b: ContentBlock): b is HintBlock { return b.type === 'hint'; }
function isThinkingBlock(b: ContentBlock): b is ThinkingBlock { return b.type === 'thinking'; }

// ─── JSON repair helper ──────────────────────────────────────────

function safeJsonParse(raw: string): Record<string, unknown> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
      return parsed;
    }
    return {};
  } catch {
    return {};
  }
}

// ─── Gemini role mapping ─────────────────────────────────────────

function geminiRole(role: string): string {
  return role === 'assistant' ? 'model' : 'user';
}

// ─── _GeminiFormatterBase ───────────────────────────────────────

export abstract class _GeminiFormatterBase extends FormatterBase {
  constructor(inputTypes?: string[]) {
    super(inputTypes ?? ['text/plain', 'image/*', 'audio/*', 'video/*']);
  }

  /**
   * Format a DataBlock into Gemini API inline_data format.
   */
  _formatGeminiDataBlock(block: DataBlock): Record<string, unknown> | null {
    const mediaType = block.source.mediaType;

    if (!this.supportedInputMediaTypes.some(p => fnmatch(mediaType, p))) {
      return null;
    }

    return this._formatMediaSource(block.source);
  }

  _formatMediaSource(source: Base64Source | URLSource): Record<string, unknown> | null {
    if (source.type === 'base64') {
      return {
        inline_data: {
          data: source.data,
          mime_type: source.mediaType,
        },
      };
    }

    if (source.type === 'url') {
      // Gemini also prefers base64 data; return null for caller to handle
      return null;
    }

    return null;
  }

  /**
   * Read a local file and return as Gemini inline_data format.
   */
  async _readLocalFileAsInlineData(
    filePath: string,
    mediaType: string,
  ): Promise<Record<string, unknown>> {
    const data = await fsp.readFile(filePath.replace(/^file:\/\//, ''));
    const b64 = data.toString('base64');
    return {
      inline_data: {
        data: b64,
        mime_type: mediaType,
      },
    };
  }

  /**
   * Download a remote file and return as Gemini inline_data format.
   */
  async _downloadRemoteAsInlineData(
    url: string,
    mediaType: string,
  ): Promise<Record<string, unknown>> {
    const resp = await fetch(url);
    if (!resp.ok) throw new Error(`Failed to download ${url}: ${resp.status}`);
    const buf = Buffer.from(await resp.arrayBuffer());
    const b64 = buf.toString('base64');
    return {
      inline_data: {
        data: b64,
        mime_type: mediaType,
      },
    };
  }
}

// ─── GeminiChatFormatter ────────────────────────────────────────

/**
 * Gemini formatter for chatbot scenario.
 * Uses `parts` array with role mapping: assistant → model.
 */
export class GeminiChatFormatter extends _GeminiFormatterBase {
  constructor() {
    super(['text/plain', 'image/*', 'audio/*', 'video/*']);
  }

  async format(msgs: Msg[]): Promise<Record<string, unknown>[]> {
    this.assertListOfMsgs(msgs);

    const messages: Record<string, unknown>[] = [];

    for (const msg of msgs) {
      const parts: Record<string, unknown>[] = [];
      const content = Array.isArray(msg.content) ? msg.content : [];

      for (const block of content) {
        if (isTextBlock(block)) {
          parts.push({ text: block.text });

        } else if (isThinkingBlock(block)) {
          // Gemini requires `thought: true` for reasoning blocks.
          // Skip empty thinking as Gemini rejects empty parts.
          if (block.thinking) {
            parts.push({ thought: true, text: block.thinking });
          }

        } else if (isHintBlock(block)) {
          if (parts.length > 0) {
            messages.push({ role: geminiRole(msg.role), parts });
            parts.length = 0;
          }

          if (typeof block.hint === 'string') {
            messages.push({
              role: 'user',
              parts: [{ text: block.hint }],
            });
          } else if (Array.isArray(block.hint)) {
            const hintParts: Record<string, unknown>[] = [];
            for (const sub of block.hint) {
              if (isTextBlock(sub)) {
                hintParts.push({ text: sub.text });
              } else if (isDataBlock(sub)) {
                const fmt = this._formatGeminiDataBlock(sub);
                if (fmt) hintParts.push(fmt);
              }
            }
            if (hintParts.length > 0) {
              messages.push({ role: 'user', parts: hintParts });
            }
          }

        } else if (isDataBlock(block)) {
          const fmt = this._formatGeminiDataBlock(block);
          if (fmt) {
            parts.push(fmt);
          }

        } else if (isToolCallBlock(block)) {
          parts.push({
            function_call: {
              id: block.id,
              name: block.name,
              // Use safeJsonParse so truncated input degrades to {} instead
              // of raising an error.
              args: safeJsonParse(block.input || '{}'),
            },
          });

        } else if (isToolResultBlock(block)) {
          if (parts.length > 0) {
            messages.push({ role: geminiRole(msg.role), parts });
            parts.length = 0;
          }

          const { text: textualOutput, multimodal: multimodalData } =
            this.convertToolResultToString(block.output as any);

          messages.push({
            role: 'user',
            parts: [
              {
                function_response: {
                  id: block.id,
                  name: block.name,
                  response: { output: textualOutput },
                },
              },
            ],
          });

          if (multimodalData.length > 0) {
            const promoParts: Record<string, unknown>[] = [];
            for (const item of multimodalData) {
              if (isTextBlock(item)) {
                promoParts.push({ text: item.text });
              } else if (isDataBlock(item)) {
                const fmt = this._formatGeminiDataBlock(item);
                if (fmt) promoParts.push(fmt);
              }
            }
            if (promoParts.length > 0) {
              messages.push({ role: 'user', parts: promoParts });
            }
          }
        }
      }

      if (parts.length > 0) {
        messages.push({ role: geminiRole(msg.role), parts });
      }
    }

    return messages;
  }
}

// ─── GeminiMultiAgentFormatter ──────────────────────────────────

/**
 * Gemini formatter for multi-agent conversations.
 *
 * Agent messages are wrapped in <history> tags for conversation context.
 * Tool calls/results are kept as separate messages at the end.
 */
export class GeminiMultiAgentFormatter extends _GeminiFormatterBase {
  conversationHistoryPrompt: string;

  constructor(conversationHistoryPrompt?: string) {
    super(['text/plain', 'image/*', 'audio/*', 'video/*']);
    this.conversationHistoryPrompt = conversationHistoryPrompt ??
      '# Conversation History\n' +
      'The content between <history></history> tags contains ' +
      'your conversation history\n';
  }

  async format(msgs: Msg[]): Promise<Record<string, unknown>[]> {
    this.assertListOfMsgs(msgs);

    const formattedMsgs: Record<string, unknown>[] = [];
    let startIndex = 0;

    // Extract system message from beginning
    if (msgs.length > 0 && msgs[0].role === 'system') {
      formattedMsgs.push(this._formatSystemMessage(msgs[0]));
      startIndex = 1;
    }

    let isFirstAgentMessage = true;
    for await (const [type, group] of FormatterBase._groupMessages(msgs.slice(startIndex))) {
      if (type === 'tool_sequence') {
        const toolMsgs = await this._formatToolSequence(group);
        formattedMsgs.push(...toolMsgs);
      } else {
        const agentMsgs = await this._formatAgentMessage(group, isFirstAgentMessage);
        formattedMsgs.push(...agentMsgs);
        isFirstAgentMessage = false;
      }
    }

    return formattedMsgs;
  }

  async _formatToolSequence(msgs: Msg[]): Promise<Record<string, unknown>[]> {
    const inner = new GeminiChatFormatter();
    inner.inputTypes = [...this.inputTypes];
    return inner.format(msgs);
  }

  async _formatAgentMessage(
    msgs: Msg[],
    isFirst: boolean = true,
  ): Promise<Record<string, unknown>[]> {
    const prefix = isFirst ? this.conversationHistoryPrompt : '';

    const conversationParts: Record<string, unknown>[] = [];
    const accumulatedText: string[] = [];

    for (const msg of msgs) {
      const content = Array.isArray(msg.content) ? msg.content : [];
      for (const block of content) {
        if (isTextBlock(block)) {
          accumulatedText.push(`${msg.name}: ${block.text}`);
        } else if (isDataBlock(block)) {
          if (accumulatedText.length > 0) {
            conversationParts.push({
              text: accumulatedText.join('\n'),
            });
            accumulatedText.length = 0;
          }
          const fmt = this._formatGeminiDataBlock(block);
          if (fmt) conversationParts.push(fmt);
        }
      }
    }

    if (accumulatedText.length > 0) {
      conversationParts.push({
        text: accumulatedText.join('\n'),
      });
    }

    // Add prompt and <history> tags around conversation history
    if (conversationParts.length > 0) {
      const firstPart = conversationParts[0];
      if (firstPart.text !== undefined) {
        firstPart.text = prefix +
          '<history>\n' +
          (firstPart.text as string);
      } else {
        conversationParts.unshift({ text: prefix + '<history>\n' });
      }

      const lastPart = conversationParts[conversationParts.length - 1];
      if (lastPart.text !== undefined) {
        lastPart.text = (lastPart.text as string) + '\n</history>';
      } else {
        conversationParts.push({ text: '</history>' });
      }

      return [{ role: 'user', parts: conversationParts }];
    }

    return [];
  }

  _formatSystemMessage(msg: Msg): Record<string, unknown> {
    const textParts: string[] = [];
    const content = Array.isArray(msg.content) ? msg.content : [];
    for (const block of content) {
      if (isTextBlock(block)) {
        textParts.push(block.text);
      }
    }

    return {
      role: 'user',
      parts: [{ text: textParts.join('\n') }],
    };
  }
}
