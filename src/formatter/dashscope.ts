/**
 * DashScope formatters — formats messages for Alibaba Cloud DashScope API
 * (Qwen models) using an OpenAI-compatible format with extensions.
 *
 * Port of agentscope.formatter._dashscope_formatter
 *
 * Key differences from standard OpenAI:
 * - Supports video via `video_url` type
 * - Audio `input_audio` accepts URLs directly (not just base64)
 * - Thinking blocks become `reasoning_content` on the message
 * - `application/x-thinking` in input_types enables thinking input
 */

 import { promises as fsp } from 'node:fs';
 import {
   FormatterBase,
   getTextContent,
   isTextBlock,
   isDataBlock,
   isToolCallBlock,
   isToolResultBlock,
 } from './base.js';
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

// ─── _DashScopeFormatterBase ────────────────────────────────────

export abstract class _DashScopeFormatterBase extends FormatterBase {
  constructor(inputTypes?: string[]) {
    super(inputTypes ?? ['text/plain', 'image/*', 'audio/*', 'video/*']);
  }

  get supportsThinkingInput(): boolean {
    return this.inputTypes.includes('application/x-thinking');
  }

  /**
   * Format a DataBlock into OpenAI-compatible format for DashScope API.
   * Supports images, videos, and audio.
   */
  _formatDashScopeDataBlock(block: DataBlock): Record<string, unknown> | null {
    if (!this.supportedInputMediaTypes.some(p => fnmatch(block.source.mediaType, p))) {
      return null;
    }

    const mainType = block.source.mediaType.split('/')[0];

    if (mainType === 'image') return this._formatImageSource(block.source);
    if (mainType === 'video') return this._formatVideoSource(block.source);
    if (mainType === 'audio') return this._formatAudioSource(block.source);

    return null;
  }

  _formatImageSource(source: Base64Source | URLSource): Record<string, unknown> {
    let url: string;

    if (source.type === 'base64') {
      url = `data:${source.mediaType};base64,${source.data}`;
    } else {
      url = source.url;
    }

    return { type: 'image_url', image_url: { url } };
  }

  _formatVideoSource(source: Base64Source | URLSource): Record<string, unknown> {
    let url: string;

    if (source.type === 'base64') {
      url = `data:${source.mediaType};base64,${source.data}`;
    } else {
      url = source.url;
    }

    return { type: 'video_url', video_url: { url } };
  }

  _formatAudioSource(source: Base64Source | URLSource): Record<string, unknown> {
    if (source.type === 'base64') {
      const fmt = source.mediaType.split('/').pop() ?? 'wav';
      return {
        type: 'input_audio',
        input_audio: { data: source.data, format: fmt },
      };
    }

    if (source.type === 'url') {
      const urlStr = source.url;
      const fmt = source.mediaType.split('/').pop() ?? 'wav';
      return {
        type: 'input_audio',
        input_audio: { data: urlStr, format: fmt },
      };
    }

    throw new Error(`Unsupported audio source type: ${(source as any).type}`);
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

// ─── DashScopeChatFormatter ─────────────────────────────────────

export class DashScopeChatFormatter extends _DashScopeFormatterBase {
  constructor(inputTypes?: string[]) {
    super(inputTypes ?? ['text/plain', 'image/*', 'audio/*', 'video/*']);
  }

  async format(msgs: Msg[]): Promise<Record<string, unknown>[]> {
    this.assertListOfMsgs(msgs);

    const formattedMsgs: Record<string, unknown>[] = [];

    for (const msg of msgs) {
      const contentBlocks: Record<string, unknown>[] = [];
      const toolCalls: Record<string, unknown>[] = [];
      const thinkingParts: string[] = [];
      const content = Array.isArray(msg.content) ? msg.content : [];

      for (const block of content) {
        if (isTextBlock(block)) {
          contentBlocks.push({ type: 'text', text: block.text });

        } else if (isDataBlock(block)) {
          const fmt = this._formatDashScopeDataBlock(block);
          if (fmt) contentBlocks.push(fmt);

        } else if (isHintBlock(block)) {
          // Flush accumulated content
          if (contentBlocks.length > 0 || toolCalls.length > 0 || thinkingParts.length > 0) {
            const msgFlush: Record<string, unknown> = {
              role: msg.role,
              content: contentBlocks.length > 0 ? contentBlocks : null,
            };
            if (toolCalls.length > 0) msgFlush.tool_calls = toolCalls;
            if (thinkingParts.length > 0) msgFlush.reasoning_content = thinkingParts.join('\n');
            formattedMsgs.push(msgFlush);
            contentBlocks.length = 0;
            toolCalls.length = 0;
            thinkingParts.length = 0;
          }

          if (typeof block.hint === 'string') {
            formattedMsgs.push({
              role: 'user',
              content: [{ type: 'text', text: block.hint }],
            });
          } else if (Array.isArray(block.hint)) {
            const hintParts: Record<string, unknown>[] = [];
            for (const sub of block.hint) {
              if (isTextBlock(sub)) {
                hintParts.push({ type: 'text', text: sub.text });
              } else if (isDataBlock(sub)) {
                const fmt = this._formatDashScopeDataBlock(sub);
                if (fmt) hintParts.push(fmt);
              }
            }
            if (hintParts.length > 0) {
              formattedMsgs.push({ role: 'user', content: hintParts });
            }
          }

        } else if (isToolCallBlock(block)) {
          toolCalls.push({
            id: block.id,
            type: 'function',
            function: { name: block.name, arguments: block.input },
          });

        } else if (isThinkingBlock(block)) {
          if (this.supportsThinkingInput) {
            thinkingParts.push(block.thinking);
          }

        } else if (isToolResultBlock(block)) {
          // Flush accumulated content
          if (contentBlocks.length > 0 || toolCalls.length > 0 || thinkingParts.length > 0) {
            const msgFlush: Record<string, unknown> = {
              role: msg.role,
              content: contentBlocks.length > 0 ? contentBlocks : null,
            };
            if (toolCalls.length > 0) msgFlush.tool_calls = toolCalls;
            if (thinkingParts.length > 0) msgFlush.reasoning_content = thinkingParts.join('\n');
            formattedMsgs.push(msgFlush);
            contentBlocks.length = 0;
            toolCalls.length = 0;
            thinkingParts.length = 0;
          }

          const { text: textualOutput, multimodal: multimodalData } =
            this.convertToolResultToString(block.output as any);

          formattedMsgs.push({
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
                const fmt = this._formatDashScopeDataBlock(item);
                if (fmt) promoContent.push(fmt);
              }
            }
            if (promoContent.length > 0) {
              formattedMsgs.push({ role: 'user', content: promoContent });
            }
          }
        }
      }

      const msgDashScope: Record<string, unknown> = {
        role: msg.role,
        content: contentBlocks.length > 0 ? contentBlocks : null,
      };
      if (toolCalls.length > 0) msgDashScope.tool_calls = toolCalls;
      if (thinkingParts.length > 0) msgDashScope.reasoning_content = thinkingParts.join('\n');

      if (msgDashScope.content || msgDashScope.tool_calls || msgDashScope.reasoning_content) {
        formattedMsgs.push(msgDashScope);
      }
    }

    return formattedMsgs;
  }
}

// ─── DashScopeMultiAgentFormatter ──────────────────────────────

export class DashScopeMultiAgentFormatter extends _DashScopeFormatterBase {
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
    const inner = new DashScopeChatFormatter();
    inner.inputTypes = [...this.inputTypes];
    return inner.format(msgs);
  }

  async _formatAgentMessage(
    msgs: Msg[],
    isFirst: boolean = true,
  ): Promise<Record<string, unknown>[]> {
    const prefix = isFirst ? this.conversationHistoryPrompt : '';

    const conversationBlocks: { text?: string }[] = [];
    const accumulatedText: string[] = [];
    const mediaBlocks: Record<string, unknown>[] = [];

    for (const msg of msgs) {
      const content = Array.isArray(msg.content) ? msg.content : [];
      for (const block of content) {
        if (isTextBlock(block)) {
          accumulatedText.push(`${msg.name}: ${block.text}`);
        } else if (isDataBlock(block)) {
          const fmt = this._formatDashScopeDataBlock(block);
          if (fmt) mediaBlocks.push(fmt);
        }
      }
    }

    if (accumulatedText.length > 0) {
      conversationBlocks.push({ text: accumulatedText.join('\n') });
    }

    if (conversationBlocks.length > 0) {
      const firstBlock = conversationBlocks[0];
      if (firstBlock.text !== undefined) {
        firstBlock.text = prefix + '<history>\n' + firstBlock.text;
      } else {
        conversationBlocks.unshift({ text: prefix + '<history>\n' });
      }

      const lastBlock = conversationBlocks[conversationBlocks.length - 1];
      if (lastBlock.text !== undefined) {
        lastBlock.text += '\n</history>';
      } else {
        conversationBlocks.push({ text: '</history>' });
      }
    }

    const conversationBlocksText = conversationBlocks
      .map(b => b.text ?? '')
      .join('\n');

    const contentList: Record<string, unknown>[] = [];
    if (conversationBlocksText) {
      contentList.push({ type: 'text', text: conversationBlocksText });
    }
    contentList.push(...mediaBlocks);

    if (contentList.length > 0) {
      return [{ role: 'user', content: contentList }];
    }

    return [];
  }

  _formatSystemMessage(msg: Msg): Record<string, unknown> {
     return { role: 'system', content: getTextContent(msg) ?? '' };
  }
}
