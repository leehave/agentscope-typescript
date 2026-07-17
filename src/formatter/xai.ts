/**
 * xAI (Grok) formatters — formats messages for the xAI API.
 *
 * In TypeScript, xAI's REST API is OpenAI-compatible, so this formatter
 * extends the OpenAI ChatFormatter with xAI-specific input types.
 *
 * Port of agentscope.formatter._xai_formatter
 * Note: The Python version uses xai_sdk protobuf objects; in TypeScript
 * we output plain dicts for OpenAI-compatible REST API usage.
 */

import { FormatterBase, isTextBlock } from './base.js';
import { OpenAIChatFormatter } from './openai.js';
import type { Msg } from '../types/message.js';

// ─── XAIChatFormatter ──────────────────────────────────────────

/**
 * xAI Chat Formatter.
 *
 * OpenAI-compatible format with xAI-specific input types.
 * Supports text/plain, image/jpeg, and image/png.
 */
export class XAIChatFormatter extends OpenAIChatFormatter {
  constructor(inputTypes?: string[]) {
    super();
    this.inputTypes = inputTypes ?? ['text/plain', 'image/jpeg', 'image/png'];
  }
}

// ─── XAIMultiAgentFormatter ────────────────────────────────────

export class XAIMultiAgentFormatter extends OpenAIChatFormatter {
  conversationHistoryPrompt: string;

  constructor(conversationHistoryPrompt?: string) {
    super();
    this.inputTypes = ['text/plain', 'image/jpeg', 'image/png'];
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
      const text = Array.isArray(msgs[0].content)
        ? msgs[0].content.filter(b => b.type === 'text').map((b: any) => b.text).join('\n')
        : '';
      formattedMsgs.push({ role: 'system', content: text || '' });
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
    const inner = new XAIChatFormatter();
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

    if (accumulatedText.length === 0) return [];

    const historyText = prefix + '<history>\n' + accumulatedText.join('\n') + '\n</history>';

    return [{ role: 'user', content: historyText }];
  }
}
