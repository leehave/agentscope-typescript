/**
 * OpenAI formatters — formats messages for OpenAI Chat Completions API
 * and OpenAI-compatible services (vLLM, Azure OpenAI, etc.).
 *
 * Port of agentscope.formatter._openai_formatter
 */

import { promises as fsp } from 'node:fs';
import * as path from 'node:path';

import { FormatterBase, getTextContent } from './base.js';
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

// ── fnmatch helper ──────────────────────────────────────────────

function fnmatch(name: string, pattern: string): boolean {
  if (pattern === '*') return true;
  if (!pattern.includes('*')) return name === pattern;
  const parts = pattern.split('*');
  if (parts.length === 2 && parts[0] === '') return name.endsWith(parts[1]);
  if (parts.length === 2 && parts[1] === '') return name.startsWith(parts[0]);
  return name.startsWith(parts[0]) && name.endsWith(parts[parts.length - 1]);
}

function isTextBlock(b: ContentBlock): b is TextBlock { return b.type === 'text'; }
function isDataBlock(b: ContentBlock): b is DataBlock { return b.type === 'data'; }
function isHintBlock(b: ContentBlock): b is HintBlock { return b.type === 'hint'; }
function isToolCallBlock(b: ContentBlock): b is ToolCallBlock { return b.type === 'tool_call'; }
function isToolResultBlock(b: ContentBlock): b is ToolResultBlock { return b.type === 'tool_result'; }
function isThinkingBlock(b: ContentBlock): b is ThinkingBlock { return b.type === 'thinking'; }

// ── _OpenAIFormatterBase ────────────────────────────────────────

export abstract class _OpenAIFormatterBase extends FormatterBase {
  constructor(inputTypes?: string[]) {
    super(inputTypes);
  }

  /**
   * Format a DataBlock into the required format for OpenAI API.
   */
  _formatOpenAIDataBlock(block: DataBlock): Record<string, unknown> | null {
    const supported = this.supportedInputMediaTypes;
    if (!supported.some(p => fnmatch(block.source.mediaType, p))) {
      console.warn(
        `Unsupported media type ${block.source.mediaType} for OpenAI API. ` +
        `Supported types: ${supported.join(', ')}. This block will be skipped.`,
      );
      return null;
    }

    const mainType = block.source.mediaType.split('/')[0];
    if (mainType === 'image') {
      return this._formatImageSource(block.source);
    }
    if (mainType === 'audio') {
      return this._formatAudioSource(block.source);
    }

    console.warn(`Unsupported main media type ${mainType} for OpenAI API. Skipping.`);
    return null;
  }

  /**
   * Convert an image source to OpenAI image_url format.
   */
  _formatImageSource(source: Base64Source | URLSource): Record<string, unknown> {
    let url: string;

    if (source.type === 'base64') {
      url = `data:${source.mediaType};base64,${source.data}`;
    } else if (source.type === 'url') {
      const urlStr = source.url;
      if (urlStr.startsWith('file://')) {
        // Read local file and encode as base64 data URI at call time
        // (we return a placeholder and handle actual encoding in the caller)
        url = urlStr; // Will be handled at call site
      } else {
        url = urlStr;
      }
    } else {
      throw new Error(`Unsupported image source type: ${(source as any).type}`);
    }

    return { type: 'image_url', image_url: { url } };
  }

  /**
   * Convert an audio source to OpenAI input_audio format.
   */
  _formatAudioSource(source: Base64Source | URLSource): Record<string, unknown> {
    const SUPPORTED_AUDIO = ['audio/wav', 'audio/mp3', 'audio/mpeg'];

    if (source.type === 'base64') {
      if (!SUPPORTED_AUDIO.includes(source.mediaType)) {
        throw new TypeError(
          `Unsupported audio media type: ${source.mediaType}, ` +
          'only audio/wav and audio/mp3 are supported.',
        );
      }
      return {
        type: 'input_audio',
        input_audio: {
          data: source.data,
          format: source.mediaType.split('/')[1],
        },
      };
    }

    if (source.type === 'url') {
      const urlStr = source.url;
      const isLocal = urlStr.startsWith('file://');
      const ext = isLocal
        ? path.extname(urlStr).slice(1).toLowerCase()
        : urlStr.split('.').pop()?.toLowerCase() ?? '';

      if (!['wav', 'mp3'].includes(ext)) {
        throw new TypeError(
          `Unsupported audio file extension: ${ext}, wav and mp3 are supported.`,
        );
      }

      return {
        type: 'input_audio',
        input_audio: {
          data: `file://placeholder:${ext}`,
          format: ext,
        },
      };
    }

    throw new TypeError(`Unsupported audio source type: ${(source as any).type}`);
  }

  /**
   * Actually read and base64-encode a local image file.
   */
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

// ── OpenAIChatFormatter ─────────────────────────────────────────

export class OpenAIChatFormatter extends _OpenAIFormatterBase {
  constructor() {
    super(['text/plain', 'image/*', 'audio/*']);
  }

  async format(msgs: Msg[]): Promise<Record<string, unknown>[]> {
    this.assertListOfMsgs(msgs);
    const messages: Record<string, unknown>[] = [];
    let i = 0;

    while (i < msgs.length) {
      const msg = msgs[i];
      const rawContent: unknown[] = [];
      const toolCalls: Record<string, unknown>[] = [];
      const content = Array.isArray(msg.content) ? msg.content : [];

      for (const block of content) {
        if (isTextBlock(block)) {
          rawContent.push({ type: 'text', text: block.text });

        } else if (isDataBlock(block)) {
          const formatted = this._formatOpenAIDataBlock(block);
          if (formatted !== null) {
            // Handle local file:// images that need base64 encoding
            if (
              formatted.type === 'image_url' &&
              typeof formatted.image_url === 'object' &&
              formatted.image_url !== null &&
              typeof (formatted.image_url as Record<string, unknown>).url === 'string' &&
              ((formatted.image_url as Record<string, unknown>).url as string).startsWith('file://')
            ) {
              const urlStr = (formatted.image_url as Record<string, unknown>).url as string;
              const localPath = urlStr.replace(/^file:\/\//, '');
              const b64 = await this._readLocalFileAsBase64(urlStr);
              const mime = block.source.mediaType;
              (formatted.image_url as Record<string, unknown>).url = `data:${mime};base64,${b64}`;
            }
            rawContent.push(formatted);
          }

        } else if (isHintBlock(block)) {
          // Flush accumulated content before hint
          if (rawContent.length > 0 || toolCalls.length > 0) {
            const msgOpenAI: Record<string, unknown> = {
              role: msg.role,
              name: msg.name,
              content: rawContent.length > 0 ? rawContent : null,
            };
            if (toolCalls.length > 0) msgOpenAI.tool_calls = toolCalls;
            messages.push(msgOpenAI);
            rawContent.length = 0;
            toolCalls.length = 0;
          }

          if (typeof block.hint === 'string') {
            messages.push({
              role: 'user',
              content: [{ type: 'text', text: block.hint }],
            });
          } else if (Array.isArray(block.hint)) {
            const hintParts: Record<string, unknown>[] = [];
            for (const sub of block.hint) {
              if (isTextBlock(sub)) {
                hintParts.push({ type: 'text', text: sub.text });
              } else if (isDataBlock(sub)) {
                const fmt = this._formatOpenAIDataBlock(sub);
                if (fmt !== null) hintParts.push(fmt);
              }
            }
            if (hintParts.length > 0) {
              messages.push({ role: 'user', content: hintParts });
            }
          }

        } else if (isToolCallBlock(block)) {
          toolCalls.push({
            id: block.id,
            type: 'function',
            function: { name: block.name, arguments: block.input },
          });

        } else if (isToolResultBlock(block)) {
          // Flush accumulated content before tool result
          if (rawContent.length > 0 || toolCalls.length > 0) {
            const msgOpenAI: Record<string, unknown> = {
              role: msg.role,
              name: msg.name,
              content: rawContent.length > 0 ? rawContent : null,
            };
            if (toolCalls.length > 0) msgOpenAI.tool_calls = toolCalls;
            messages.push(msgOpenAI);
            rawContent.length = 0;
            toolCalls.length = 0;
          }

          const { text: textualOutput, multimodal: multimodalData } =
            this.convertToolResultToString(block.output as any);

          messages.push({
            role: 'tool',
            tool_call_id: block.id,
            content: textualOutput,
            name: block.name,
          });

          if (multimodalData.length > 0) {
            const promoContent: Record<string, unknown>[] = [];
            for (const item of multimodalData) {
              if (isTextBlock(item)) {
                promoContent.push({ type: 'text', text: item.text });
              } else if (isDataBlock(item)) {
                const fmt = this._formatOpenAIDataBlock(item);
                if (fmt !== null) promoContent.push(fmt);
              }
            }
            if (promoContent.length > 0) {
              messages.push({
                role: 'user',
                name: 'system-reminder',
                content: promoContent,
              });
            }
          }

        } else if (isThinkingBlock(block)) {
          // OpenAI API does not accept reasoning/thinking content
          // in conversation history — skip silently.
        } else {
          console.warn(`Unsupported block type ${(block as any).type}, skipped.`);
        }
      }

      const msgOpenAI: Record<string, unknown> = {
        role: msg.role,
        name: msg.name,
        content: rawContent.length > 0 ? rawContent : null,
      };
      if (toolCalls.length > 0) msgOpenAI.tool_calls = toolCalls;

      if (msgOpenAI.content || msgOpenAI.tool_calls) {
        messages.push(msgOpenAI);
      }

      i++;
    }

    return messages;
  }
}

// ── OpenAIMultiAgentFormatter ───────────────────────────────────

export class OpenAIMultiAgentFormatter extends _OpenAIFormatterBase {
  conversationHistoryPrompt: string;

  constructor(conversationHistoryPrompt?: string) {
    super(['text/plain', 'image/*', 'audio/*']);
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
    const inner = new OpenAIChatFormatter();
    inner.inputTypes = this.inputTypes;
    return inner.format(msgs);
  }

  async _formatAgentMessage(
    msgs: Msg[],
    isFirst: boolean = true,
  ): Promise<Record<string, unknown>[]> {
    const prefix = isFirst ? '' : this.conversationHistoryPrompt;

    const accumulatedText: string[] = [];
    const mediaBlocks: Record<string, unknown>[] = [];

    for (const msg of msgs) {
      const content = Array.isArray(msg.content) ? msg.content : [];
      for (const block of content) {
        if (isTextBlock(block)) {
          accumulatedText.push(`${msg.name}: ${block.text}`);
        } else if (isDataBlock(block)) {
          const formatted = this._formatOpenAIDataBlock(block);
          if (formatted !== null) mediaBlocks.push(formatted);
        }
      }
    }

    const conversationText = accumulatedText.join('\n');

    const contentList: Record<string, unknown>[] = [];
    const wrappedText =
      prefix +
      '<history>\n' +
      conversationText +
      '\n</history>';

    if (wrappedText) {
      contentList.push({ type: 'text', text: wrappedText });
    }
    contentList.push(...mediaBlocks);

    if (contentList.length > 0) {
      return [{ role: 'user', content: contentList }];
    }

    return [];
  }

  _formatSystemMessage(msg: Msg): Record<string, unknown> {
    return {
      role: 'system',
      content: getTextContent(msg) ?? '',
    };
  }
}
