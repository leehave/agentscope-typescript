/**
 * Moonshot AI formatters — formats messages for the Moonshot/Kimi API.
 *
 * Port of agentscope.formatter._moonshot_formatter
 *
 * Moonshot's API is OpenAI-compatible but with:
 * - Custom image handling (downloads remote URLs to base64)
 * - `reasoning_content` on ALL assistant messages (Preserved Thinking)
 */

import { promises as fsp } from 'node:fs';
import { _OpenAIFormatterBase } from './openai.js';
import { FormatterBase } from './base.js';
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

function isTextBlock(b: ContentBlock): b is TextBlock { return b.type === 'text'; }
function isDataBlock(b: ContentBlock): b is DataBlock { return b.type === 'data'; }
function isToolCallBlock(b: ContentBlock): b is ToolCallBlock { return b.type === 'tool_call'; }
function isToolResultBlock(b: ContentBlock): b is ToolResultBlock { return b.type === 'tool_result'; }
function isHintBlock(b: ContentBlock): b is HintBlock { return b.type === 'hint'; }
function isThinkingBlock(b: ContentBlock): b is ThinkingBlock { return b.type === 'thinking'; }

// ─── MoonshotChatFormatter ──────────────────────────────────────

/**
 * Moonshot Chat Formatter.
 *
 * OpenAI-compatible with Preserved Thinking support:
 * - ThinkingBlocks become `reasoning_content` field on assistant messages
 * - Images: downloads remote URLs to base64 data URIs
 */
export class MoonshotChatFormatter extends _OpenAIFormatterBase {
  constructor() {
    super(['text/plain', 'image/*', 'audio/*']);
  }

  /**
   * Override image source handling for Moonshot: remote URLs must be
   * downloaded to base64 data URIs.
   */
  async _formatImageSourceForMoonshot(
    source: Base64Source | URLSource,
  ): Promise<Record<string, unknown>> {
    if (source.type === 'base64') {
      const url = `data:${source.mediaType};base64,${source.data}`;
      return { type: 'image_url', image_url: { url } };
    }

    if (source.type === 'url') {
      const urlStr = source.url;
      if (urlStr.startsWith('file://')) {
        const b64 = await this._readLocalFileAsBase64(urlStr);
        return { type: 'image_url', image_url: { url: `data:${source.mediaType};base64,${b64}` } };
      }
      // Download remote URL to base64
      const b64 = await this._downloadRemoteAsBase64(urlStr);
      return { type: 'image_url', image_url: { url: `data:${source.mediaType};base64,${b64}` } };
    }

    throw new Error(`Unsupported image source type: ${(source as any).type}`);
  }

  async format(msgs: Msg[]): Promise<Record<string, unknown>[]> {
    this.assertListOfMsgs(msgs);

    const messages: Record<string, unknown>[] = [];

    for (const msg of msgs) {
      const contentBlocks: Record<string, unknown>[] = [];
      const reasoningParts: string[] = [];
      const toolCalls: Record<string, unknown>[] = [];
      const content = Array.isArray(msg.content) ? msg.content : [];

      for (const block of content) {
        if (isThinkingBlock(block)) {
          // Preserve reasoning_content for multi-turn Preserved Thinking
          reasoningParts.push(block.thinking);

        } else if (isTextBlock(block)) {
          contentBlocks.push({ type: 'text', text: block.text });

        } else if (isDataBlock(block)) {
          const fmt = this._formatOpenAIDataBlock(block);
          if (fmt) {
            // Handle local file:// or remote URLs — download to base64
            if (
              fmt.type === 'image_url' &&
              typeof fmt.image_url === 'object' &&
              fmt.image_url !== null &&
              typeof (fmt.image_url as Record<string, unknown>).url === 'string'
            ) {
              const urlStr = (fmt.image_url as Record<string, unknown>).url as string;
              if (urlStr.startsWith('file://') || urlStr.startsWith('http://') || urlStr.startsWith('https://')) {
                const moonshotFmt = await this._formatImageSourceForMoonshot(block.source);
                contentBlocks.push(moonshotFmt);
                continue;
              }
            }
            contentBlocks.push(fmt);
          }

        } else if (isHintBlock(block)) {
          this._flushMoonshot(messages, msg, contentBlocks, reasoningParts, toolCalls);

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
                if (fmt) hintParts.push(fmt);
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
          this._flushMoonshot(messages, msg, contentBlocks, reasoningParts, toolCalls);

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
                if (fmt) promoContent.push(fmt);
              }
            }
            if (promoContent.length > 0) {
              messages.push({ role: 'user', name: 'system-reminder', content: promoContent });
            }
          }
        }
      }

      const msgMoonshot: Record<string, unknown> = {
        role: msg.role,
        name: msg.name,
        content: contentBlocks.length > 0 ? contentBlocks : null,
      };

      // Moonshot Preserved Thinking requires reasoning_content on ALL assistant messages
      if (msg.role === 'assistant') {
        msgMoonshot.reasoning_content = reasoningParts.length > 0
          ? reasoningParts.join('\n')
          : '';
      }

      if (toolCalls.length > 0) {
        msgMoonshot.tool_calls = toolCalls;
      }

      if (msgMoonshot.content || msgMoonshot.tool_calls || reasoningParts.length > 0) {
        messages.push(msgMoonshot);
      }
    }

    return messages;
  }

  private _flushMoonshot(
    messages: Record<string, unknown>[],
    msg: Msg,
    contentBlocks: Record<string, unknown>[],
    reasoningParts: string[],
    toolCalls: Record<string, unknown>[],
  ): void {
    if (contentBlocks.length > 0 || toolCalls.length > 0 || reasoningParts.length > 0) {
      const msgFlush: Record<string, unknown> = {
        role: msg.role,
        name: msg.name,
        content: contentBlocks.length > 0 ? contentBlocks : null,
      };
      if (msg.role === 'assistant') {
        msgFlush.reasoning_content = reasoningParts.length > 0
          ? reasoningParts.join('\n')
          : '';
      }
      if (toolCalls.length > 0) {
        msgFlush.tool_calls = toolCalls;
      }
      messages.push(msgFlush);
      contentBlocks.length = 0;
      reasoningParts.length = 0;
      toolCalls.length = 0;
    }
  }
}

// ─── MoonshotMultiAgentFormatter ────────────────────────────────

export class MoonshotMultiAgentFormatter extends _OpenAIFormatterBase {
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
      formattedMsgs.push({ role: 'system', content: (Array.isArray(msgs[0].content) ? msgs[0].content.filter(b => b.type === 'text').map((b: any) => b.text).join('\n') : '') ?? '' });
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
    const inner = new MoonshotChatFormatter();
    inner.inputTypes = [...this.inputTypes];
    return inner.format(msgs);
  }

  async _formatAgentMessage(
    msgs: Msg[],
    isFirst: boolean = true,
  ): Promise<Record<string, unknown>[]> {
    const prefix = isFirst ? this.conversationHistoryPrompt : '';
    const accumulatedText: string[] = [];
    const mediaBlocks: Record<string, unknown>[] = [];

    for (const msg of msgs) {
      const content = Array.isArray(msg.content) ? msg.content : [];
      for (const block of content) {
        if (isTextBlock(block)) {
          accumulatedText.push(`${msg.name}: ${block.text}`);
        } else if (isDataBlock(block)) {
          const fmt = this._formatOpenAIDataBlock(block);
          if (fmt) mediaBlocks.push(fmt);
        }
      }
    }

    if (accumulatedText.length === 0 && mediaBlocks.length === 0) return [];

    const historyText = accumulatedText.join('\n');
    const wrappedText = historyText
      ? prefix + '<history>\n' + historyText + '\n</history>'
      : '';

    const contentList: Record<string, unknown>[] = [];
    if (wrappedText) {
      contentList.push({ type: 'text', text: wrappedText });
    }
    contentList.push(...mediaBlocks);

    return [{ role: 'user', content: contentList }];
  }
}
