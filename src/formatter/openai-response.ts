/**
 * OpenAI Responses API formatters — formats messages for the newer
 * OpenAI Responses API (`client.responses.create`).
 *
 * Port of agentscope.formatter._openai_response_formatter
 *
 * Key differences from Chat Completions API:
 * - Text: `input_text` (user) / `output_text` (assistant) types
 * - Images: `input_image` type with `image_url` string
 * - Tool calls: `function_call` type items (top-level)
 * - Tool results: `function_call_output` type items
 * - Audio: not supported (skip with warning)
 * - Thinking: `reasoning` type items with `reasoning_item_id`
 * - No `tool_calls` array — function_calls are separate items
 */

import { _OpenAIFormatterBase } from './openai.js';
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
} from '../types/content-block.js';

function isHintBlock(b: ContentBlock): b is HintBlock { return b.type === 'hint'; }
function isThinkingBlock(b: ContentBlock): b is ThinkingBlock { return b.type === 'thinking'; }

// ─── _OpenAIResponseFormatterBase ───────────────────────────────

export abstract class _OpenAIResponseFormatterBase extends _OpenAIFormatterBase {
  constructor(inputTypes?: string[]) {
    super(inputTypes ?? ['text/plain', 'image/*']);
  }

  _formatResponseDataBlock(block: DataBlock): Record<string, unknown> | null {
    // Audio is not supported by the Responses API
    const mainType = block.source.mediaType.split('/')[0];
    if (mainType === 'audio') {
      return null;
    }

    const baseResult = this._formatOpenAIDataBlock(block);
    if (!baseResult) return null;

    if (baseResult.type === 'image_url') {
      return {
        type: 'input_image',
        image_url: (baseResult.image_url as Record<string, unknown>).url,
      };
    }

    return baseResult;
  }
}

// ─── OpenAIResponseFormatter ────────────────────────────────────

export class OpenAIResponseFormatter extends _OpenAIResponseFormatterBase {
  constructor() {
    super(['text/plain', 'image/*']);
  }

  async format(msgs: Msg[]): Promise<Record<string, unknown>[]> {
    this.assertListOfMsgs(msgs);

    const items: Record<string, unknown>[] = [];

    for (const msg of msgs) {
      const contentParts: Record<string, unknown>[] = [];
      const functionCalls: Record<string, unknown>[] = [];
      const content = Array.isArray(msg.content) ? msg.content : [];

      for (const block of content) {
        if (isTextBlock(block)) {
          const textType = msg.role === 'assistant' ? 'output_text' : 'input_text';
          contentParts.push({ type: textType, text: block.text });

        } else if (isDataBlock(block)) {
          const fmt = this._formatResponseDataBlock(block);
          if (fmt) contentParts.push(fmt);

        } else if (isHintBlock(block)) {
          this._flushResponseItems(items, msg, contentParts, functionCalls);

          if (typeof block.hint === 'string') {
            items.push({
              role: 'user',
              content: [{ type: 'input_text', text: block.hint }],
            });
          } else if (Array.isArray(block.hint)) {
            const hintParts: Record<string, unknown>[] = [];
            for (const sub of block.hint) {
              if (isTextBlock(sub)) {
                hintParts.push({ type: 'input_text', text: sub.text });
              } else if (isDataBlock(sub)) {
                const fmt = this._formatResponseDataBlock(sub);
                if (fmt) hintParts.push(fmt);
              }
            }
            if (hintParts.length > 0) {
              items.push({ role: 'user', content: hintParts });
            }
          }

        } else if (isThinkingBlock(block)) {
          // When reasoning_item_id is present, echo it back verbatim
          const reasoningItemId = (block as Record<string, unknown>).reasoning_item_id as string | undefined;
          if (reasoningItemId) {
            if (contentParts.length > 0 && block.thinking) {
              items.push({ role: msg.role, content: contentParts });
              contentParts.length = 0;
            }
            const summary = block.thinking
              ? [{ type: 'summary_text', text: block.thinking }]
              : [];
            items.push({
              type: 'reasoning',
              id: reasoningItemId,
              summary,
              content: [],
            });
          }

        } else if (isToolCallBlock(block)) {
          functionCalls.push({
            type: 'function_call',
            call_id: block.id,
            name: block.name,
            arguments: block.input,
          });

        } else if (isToolResultBlock(block)) {
          this._flushResponseItems(items, msg, contentParts, functionCalls);

          const { text: textualOutput, multimodal: multimodalData } =
            this.convertToolResultToString(block.output as any);

          items.push({
            type: 'function_call_output',
            call_id: block.id,
            output: textualOutput,
          });

          if (multimodalData.length > 0) {
            const promoContent: Record<string, unknown>[] = [];
            for (const item of multimodalData) {
              if (isTextBlock(item)) {
                promoContent.push({ type: 'input_text', text: item.text });
              } else if (isDataBlock(item)) {
                const fmt = this._formatResponseDataBlock(item);
                if (fmt) promoContent.push(fmt);
              }
            }
            if (promoContent.length > 0) {
              items.push({ role: 'user', content: promoContent });
            }
          }
        }
      }

      if (functionCalls.length > 0) {
        if (contentParts.length > 0) {
          items.push({ role: msg.role, content: contentParts });
        }
        items.push(...functionCalls);
      } else if (contentParts.length > 0) {
        items.push({ role: msg.role, content: contentParts });
      }
    }

    return items;
  }

  private _flushResponseItems(
    items: Record<string, unknown>[],
    msg: Msg,
    contentParts: Record<string, unknown>[],
    functionCalls: Record<string, unknown>[],
  ): void {
    if (functionCalls.length > 0) {
      if (contentParts.length > 0) {
        items.push({ role: msg.role, content: contentParts });
        contentParts.length = 0;
      }
      items.push(...functionCalls);
      functionCalls.length = 0;
    } else if (contentParts.length > 0) {
      items.push({ role: msg.role, content: contentParts });
      contentParts.length = 0;
    }
  }
}

// ─── OpenAIResponseMultiAgentFormatter ──────────────────────────

export class OpenAIResponseMultiAgentFormatter extends _OpenAIResponseFormatterBase {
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
    const inner = new OpenAIResponseFormatter();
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
          const fmt = this._formatResponseDataBlock(block);
          if (fmt) mediaBlocks.push(fmt);
        }
      }
    }

    if (accumulatedText.length === 0 && mediaBlocks.length === 0) return [];

    const historyText = accumulatedText.join('\n');
    const wrapped = prefix + '<history>\n' + historyText + '\n</history>';

    const contentList: Record<string, unknown>[] = [
      { type: 'input_text', text: wrapped },
    ];
    contentList.push(...mediaBlocks);

    return [{ role: 'user', content: contentList }];
  }
}
