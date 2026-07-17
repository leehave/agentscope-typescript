/**
 * Ollama formatters — formats messages for the Ollama API.
 *
 * Port of agentscope.formatter._ollama_formatter
 *
 * Key differences from OpenAI:
 * - `content` is a string (not array of content parts)
 * - Images are in a separate `images: string[]` field (base64)
 * - Tool calls have `tool_calls[].function.arguments` as dict (not string)
 * - Tool results use `tool_name` instead of `tool_call_id`
 * - No thinking/hint block support
 * - Only supports images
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

function safeJsonParse(raw: string): Record<string, unknown> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) return parsed;
    return {};
  } catch { return {}; }
}

// ─── _OllamaFormatterBase ───────────────────────────────────────

export abstract class _OllamaFormatterBase extends FormatterBase {
  constructor(inputTypes?: string[]) {
    super(inputTypes ?? ['text/plain', 'image/*']);
  }

  _formatOllamaDataBlock(block: DataBlock): string | null {
    const mediaType = block.source.mediaType;

    if (!this.supportedInputMediaTypes.some(p => fnmatch(mediaType, p))) {
      return null;
    }

    // Ollama only supports images
    if (!mediaType.startsWith('image/')) {
      return null;
    }

    return this._formatImageSource(block.source);
  }

  _formatImageSource(source: Base64Source | URLSource): string | null {
    if (source.type === 'base64') {
      return source.data;
    }

    if (source.type === 'url') {
      // URL images need to be downloaded/converted — return null for now
      return null;
    }

    return null;
  }

  async _readLocalFileAsBase64(filePath: string): Promise<string> {
    const data = await fsp.readFile(filePath.replace(/^file:\/\//, ''));
    return data.toString('base64');
  }

  async _downloadRemoteAsBase64(url: string): Promise<string> {
    const resp = await fetch(url);
    if (!resp.ok) throw new Error(`Failed to download ${url}: ${resp.status}`);
    const buf = Buffer.from(await resp.arrayBuffer());
    return buf.toString('base64');
  }
}

// ─── OllamaChatFormatter ────────────────────────────────────────

export class OllamaChatFormatter extends _OllamaFormatterBase {
  constructor() {
    super(['text/plain', 'image/*']);
  }

  async format(msgs: Msg[]): Promise<Record<string, unknown>[]> {
    this.assertListOfMsgs(msgs);

    const messages: Record<string, unknown>[] = [];

    for (const msg of msgs) {
      const contentParts: string[] = [];
      const images: string[] = [];
      const content = Array.isArray(msg.content) ? msg.content : [];

      for (const block of content) {
        if (isTextBlock(block)) {
          contentParts.push(block.text);

        } else if (isHintBlock(block)) {
          if (contentParts.length > 0 || images.length > 0) {
            messages.push({
              role: msg.role,
              content: contentParts.join('\n'),
              ...(images.length > 0 ? { images } : {}),
            });
            contentParts.length = 0;
            images.length = 0;
          }

          if (typeof block.hint === 'string') {
            messages.push({ role: 'user', content: block.hint });
          } else if (Array.isArray(block.hint)) {
            const hintTexts: string[] = [];
            const hintImages: string[] = [];
            for (const sub of block.hint) {
              if (isTextBlock(sub)) {
                hintTexts.push(sub.text);
              } else if (isDataBlock(sub)) {
                const fmt = this._formatOllamaDataBlock(sub);
                if (fmt) hintImages.push(fmt);
              }
            }
            if (hintTexts.length > 0 || hintImages.length > 0) {
              const hintMsg: Record<string, unknown> = {
                role: 'user',
                content: hintTexts.join('\n'),
              };
              if (hintImages.length > 0) hintMsg.images = hintImages;
              messages.push(hintMsg);
            }
          }

        } else if (isDataBlock(block)) {
          const fmt = this._formatOllamaDataBlock(block);
          if (fmt) images.push(fmt);

        } else if (isThinkingBlock(block)) {
          // Ollama does not use reasoning content — skip
          continue;

        } else if (isToolCallBlock(block)) {
          messages.push({
            role: msg.role,
            content: contentParts.join('\n') || '',
            tool_calls: [
              {
                function: {
                  name: block.name,
                  // Ollama expects arguments as a dict, not JSON string
                  arguments: safeJsonParse(block.input || '{}'),
                },
              },
            ],
          });
          contentParts.length = 0;
          images.length = 0;

        } else if (isToolResultBlock(block)) {
          if (contentParts.length > 0 || images.length > 0) {
            messages.push({
              role: msg.role,
              content: contentParts.join('\n'),
              ...(images.length > 0 ? { images } : {}),
            });
            contentParts.length = 0;
            images.length = 0;
          }

          const { text: textualOutput, multimodal: multimodalData } =
            this.convertToolResultToString(block.output as any);

          // Ollama uses `tool_name` (not `tool_call_id`)
          messages.push({
            role: 'tool',
            tool_name: block.name,
            content: textualOutput,
          });

          // If there's multimodal data, append an extra user message
          if (multimodalData.length > 0) {
            const userImages: string[] = [];
            const userContentParts: string[] = [];
            for (const item of multimodalData) {
              if (isDataBlock(item)) {
                const fmt = this._formatOllamaDataBlock(item);
                if (fmt) userImages.push(fmt);
              } else if (isTextBlock(item)) {
                userContentParts.push(item.text);
              }
            }
            const userMsg: Record<string, unknown> = {
              role: 'user',
              content: userContentParts.join('\n') || textualOutput,
            };
            if (userImages.length > 0) userMsg.images = userImages;
            messages.push(userMsg);
          }
        }
      }

      if (contentParts.length > 0 || images.length > 0) {
        messages.push({
          role: msg.role,
          content: contentParts.join('\n') || '',
          ...(images.length > 0 ? { images } : {}),
        });
      }
    }

    return messages;
  }
}

// ─── OllamaMultiAgentFormatter ──────────────────────────────────

export class OllamaMultiAgentFormatter extends _OllamaFormatterBase {
  conversationHistoryPrompt: string;

  constructor(conversationHistoryPrompt?: string) {
    super(['text/plain', 'image/*']);
    this.conversationHistoryPrompt = conversationHistoryPrompt ??
      '# Conversation History\n' +
      'The content between <history></history> tags contains ' +
      'your conversation history\n';
  }

  async format(msgs: Msg[]): Promise<Record<string, unknown>[]> {
    this.assertListOfMsgs(msgs);

    const formattedMsgs: Record<string, unknown>[] = [];
    let startIndex = 0;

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
    const inner = new OllamaChatFormatter();
    inner.inputTypes = [...this.inputTypes];
    return inner.format(msgs);
  }

  async _formatAgentMessage(
    msgs: Msg[],
    isFirst: boolean = true,
  ): Promise<Record<string, unknown>[]> {
    const conversationBlocks: { text?: string }[] = [];
    const accumulatedText: string[] = [];
    const images: string[] = [];

    for (const msg of msgs) {
      const msgTextParts: string[] = [];
      const content = Array.isArray(msg.content) ? msg.content : [];

      for (const block of content) {
        if (isTextBlock(block)) {
          msgTextParts.push(block.text);
        } else if (isDataBlock(block)) {
          const fmt = this._formatOllamaDataBlock(block);
          if (fmt) images.push(fmt);
        }
      }

      if (msgTextParts.length > 0) {
        accumulatedText.push(`${msg.name}: ${msgTextParts.join('\n')}`);
      }
    }

    if (accumulatedText.length > 0) {
      conversationBlocks.push({ text: accumulatedText.join('\n') });
    }

    if (conversationBlocks.length > 0 && isFirst) {
      const firstBlock = conversationBlocks[0];
      if (firstBlock.text !== undefined) {
        firstBlock.text = this.conversationHistoryPrompt + '<history>\n' + firstBlock.text;
      } else {
        conversationBlocks.unshift({ text: this.conversationHistoryPrompt + '<history>\n' });
      }

      const lastBlock = conversationBlocks[conversationBlocks.length - 1];
      if (lastBlock.text !== undefined) {
        lastBlock.text += '\n</history>';
      } else {
        conversationBlocks.push({ text: '</history>' });
      }
    }

    const conversationText = conversationBlocks.map(b => b.text ?? '').join('\n');

    if (conversationText) {
      const userMsg: Record<string, unknown> = {
        role: 'user',
        content: conversationText,
      };
      if (images.length > 0) userMsg.images = images;
      return [userMsg];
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
    return { role: 'system', content: textParts.join('\n') };
  }
}
