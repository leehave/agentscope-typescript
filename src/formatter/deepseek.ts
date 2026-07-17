/**
 * DeepSeek formatters — formats messages for the DeepSeek API.
 *
 * Port of agentscope.formatter._deepseek_formatter
 *
 * Key differences from standard OpenAI:
 * - `content` is a string (not array of content parts)
 * - `reasoning_content` field on ALL assistant messages (even if empty)
 * - No multimodal support (text/plain only)
 * - Multi-agent: simple text-based history with <history> tags
 */

import { FormatterBase, isTextBlock, isToolCallBlock, isToolResultBlock } from './base.js';
import type { Msg } from '../types/message.js';
import type { ContentBlock, TextBlock, DataBlock, ToolCallBlock, ToolResultBlock, HintBlock, ThinkingBlock } from '../types/content-block.js';

function isDataBlock(b: ContentBlock): b is DataBlock { return b.type === 'data'; }
function isHintBlock(b: ContentBlock): b is HintBlock { return b.type === 'hint'; }
function isThinkingBlock(b: ContentBlock): b is ThinkingBlock { return b.type === 'thinking'; }

/** Extract text content from a Msg. */
function extractText(msg: Msg): string {
  if (!Array.isArray(msg.content)) return '';
  return msg.content
    .filter((b): b is TextBlock => b.type === 'text')
    .map(b => b.text)
    .join('\n');
}

// ─── DeepSeekChatFormatter ──────────────────────────────────────

export class DeepSeekChatFormatter extends FormatterBase {
  constructor() {
    super(['text/plain']);
  }

  async format(msgs: Msg[]): Promise<Record<string, unknown>[]> {
    this.assertListOfMsgs(msgs);

    const messages: Record<string, unknown>[] = [];

    for (const msg of msgs) {
      const contentTexts: string[] = [];
      const reasoningContent: string[] = [];
      const toolCalls: Record<string, unknown>[] = [];
      const content = Array.isArray(msg.content) ? msg.content : [];

      for (const block of content) {
        if (isTextBlock(block)) {
          contentTexts.push(block.text);

        } else if (isThinkingBlock(block)) {
          reasoningContent.push(block.thinking);

        } else if (isHintBlock(block)) {
          // Flush accumulated content
          if (contentTexts.length > 0 || toolCalls.length > 0 || reasoningContent.length > 0) {
            this._pushMessage(messages, msg, contentTexts, reasoningContent, toolCalls);
            contentTexts.length = 0;
            reasoningContent.length = 0;
            toolCalls.length = 0;
          }

          if (typeof block.hint === 'string') {
            messages.push({ role: 'user', content: block.hint });
          } else if (Array.isArray(block.hint)) {
            const hintTexts: string[] = [];
            for (const sub of block.hint) {
              if (isTextBlock(sub)) {
                hintTexts.push(sub.text);
              } else if (isDataBlock(sub)) {
                hintTexts.push(`[${sub.source.mediaType} attached, not supported by this provider]`);
              }
            }
            if (hintTexts.length > 0) {
              messages.push({ role: 'user', content: hintTexts.join('\n') });
            }
          }

        } else if (isToolCallBlock(block)) {
          toolCalls.push({
            id: block.id,
            type: 'function',
            function: { name: block.name, arguments: block.input },
          });

        } else if (isToolResultBlock(block)) {
          // Flush accumulated content
          if (contentTexts.length > 0 || toolCalls.length > 0 || reasoningContent.length > 0) {
            this._pushMessage(messages, msg, contentTexts, reasoningContent, toolCalls);
            contentTexts.length = 0;
            reasoningContent.length = 0;
            toolCalls.length = 0;
          }

          const { text: textualOutput } = this.convertToolResultToString(block.output as any);

          messages.push({
            role: 'tool',
            tool_call_id: block.id,
            content: textualOutput,
            name: block.name,
          });
        }
      }

      const contentMsg = contentTexts.join('\n');

      const msgDeepSeek: Record<string, unknown> = {
        role: msg.role,
        content: contentMsg || (toolCalls.length > 0 ? null : ''),
      };

      // DeepSeek requires `reasoning_content` on ALL assistant messages
      if (msg.role === 'assistant') {
        msgDeepSeek.reasoning_content = reasoningContent.length > 0
          ? reasoningContent.join('\n')
          : '';
      }

      if (toolCalls.length > 0) {
        msgDeepSeek.tool_calls = toolCalls;
      }

      if (msgDeepSeek.content || msgDeepSeek.tool_calls || reasoningContent.length > 0) {
        messages.push(msgDeepSeek);
      }
    }

    return messages;
  }

  private _pushMessage(
    messages: Record<string, unknown>[],
    msg: Msg,
    contentTexts: string[],
    reasoningContent: string[],
    toolCalls: Record<string, unknown>[],
  ): void {
    const contentText = contentTexts.join('\n');
    const msgFlush: Record<string, unknown> = {
      role: msg.role,
      content: contentText || (toolCalls.length > 0 ? null : ''),
    };
    if (msg.role === 'assistant') {
      msgFlush.reasoning_content = reasoningContent.length > 0
        ? reasoningContent.join('\n')
        : '';
    }
    if (toolCalls.length > 0) {
      msgFlush.tool_calls = toolCalls;
    }
    messages.push(msgFlush);
  }
}

// ─── DeepSeekMultiAgentFormatter ────────────────────────────────

export class DeepSeekMultiAgentFormatter extends FormatterBase {
  conversationHistoryPrompt: string;

  constructor(conversationHistoryPrompt?: string) {
    super(['text/plain']);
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
      formattedMsgs.push({ role: 'system', content: extractText(msgs[0]) });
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
    const inner = new DeepSeekChatFormatter();
    inner.inputTypes = [...this.inputTypes];
    return inner.format(msgs);
  }

  async _formatAgentMessage(
    msgs: Msg[],
    isFirst: boolean = true,
  ): Promise<Record<string, unknown>[]> {
    const prefix = isFirst ? this.conversationHistoryPrompt : '';
    const accumulatedText: string[] = [];

    for (const msg of msgs) {
      const content = Array.isArray(msg.content) ? msg.content : [];
      for (const block of content) {
        if (isTextBlock(block)) {
          accumulatedText.push(`${msg.name}: ${block.text}`);
        }
      }
    }

    const historyText = accumulatedText.length > 0
      ? prefix + '<history>\n' + accumulatedText.join('\n') + '\n</history>'
      : '';

    if (historyText) {
      return [{ role: 'user', content: historyText }];
    }

    return [];
  }
}
