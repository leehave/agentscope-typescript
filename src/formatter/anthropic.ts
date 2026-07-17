/**
 * Anthropic formatters — formats messages for the Anthropic API
 * (Claude models).
 *
 * Port of agentscope.formatter._anthropic_formatter
 *
 * Key differences from OpenAI:
 * - System message at top level of API call, not in messages array
 * - `thinking` blocks require a `signature` field
 * - Images use `type: "image"` with `source` sub-object
 * - Tool calls use `tool_use` type (input is a dict, not JSON string)
 * - Tool results use `tool_result` type (content is an array)
 * - Anthropic rejects empty text blocks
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

/**
 * Try parsing JSON; on failure return {} instead of crashing.
 * Mirrors agentscope._utils._common._json_loads_with_repair.
 */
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

// ─── _AnthropicFormatterBase ─────────────────────────────────────

/**
 * Shared base for Anthropic formatters, providing _format_messages
 * used by both AnthropicChatFormatter and AnthropicMultiAgentFormatter.
 */
export abstract class _AnthropicFormatterBase extends FormatterBase {
  constructor(inputTypes?: string[]) {
    super(inputTypes ?? ['text/plain', 'image/*']);
  }

  /**
   * Format message objects into Anthropic API format.
   *
   * This is the shared method used by both ChatFormatter and
   * MultiAgentFormatter.
   */
  async _formatMessages(msgs: Msg[]): Promise<Record<string, unknown>[]> {
    this.assertListOfMsgs(msgs);

    const messages: Record<string, unknown>[] = [];
    let contentBlocks: Record<string, unknown>[] = [];
    let hasToolResult = false;

    for (const msg of msgs) {
      const rawContent = Array.isArray(msg.content) ? msg.content : [];

      for (const block of rawContent) {
        // If we have a tool_result in progress and hit a non-tool_result block,
        // flush the accumulated content first.
        if (hasToolResult && contentBlocks.length > 0 && !isToolResultBlock(block)) {
          messages.push({ role: 'user', content: contentBlocks });
          contentBlocks = [];
          hasToolResult = false;
        }

        if (isTextBlock(block)) {
          // Anthropic rejects empty text blocks with a 400.
          if (block.text) {
            contentBlocks.push({ type: 'text', text: block.text });
          }

        } else if (isThinkingBlock(block)) {
          // Anthropic requires a valid signature; drop blocks without one
          // (e.g. from OpenAI/DeepSeek which don't produce signatures).
          const signature = (block as Record<string, unknown>).signature as string | undefined;
          if (signature) {
            contentBlocks.push({
              type: 'thinking',
              thinking: block.thinking,
              signature,
            });
          }

        } else if (isHintBlock(block)) {
          // Flush current content
          if (contentBlocks.length > 0) {
            const role = hasToolResult ? 'user' : msg.role;
            messages.push({ role, content: contentBlocks });
            contentBlocks = [];
            hasToolResult = false;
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
                const fmt = this._formatAnthropicDataBlock(sub);
                if (fmt) hintParts.push(fmt);
              }
            }
            if (hintParts.length > 0) {
              messages.push({ role: 'user', content: hintParts });
            }
          }

        } else if (isDataBlock(block)) {
          const formatted = this._formatAnthropicDataBlock(block);
          if (formatted) {
            contentBlocks.push(formatted);
          }

        } else if (isToolCallBlock(block)) {
          contentBlocks.push({
            type: 'tool_use',
            id: block.id,
            name: block.name,
            // Anthropic API expects input as a dict, not a JSON string.
            // Use safeJsonParse so truncated input degrades to {} instead
            // of throwing.
            input: safeJsonParse(block.input || '{}'),
          });

        } else if (isToolResultBlock(block)) {
          // Flush non-tool-result content first (i.e. the preceding
          // assistant turn). Once hasToolResult is true we are accumulating
          // tool_results into the current user message, so do NOT flush
          // on each additional ToolResultBlock — that would split parallel
          // results into separate user messages.
          if (contentBlocks.length > 0 && !hasToolResult) {
            const role = hasToolResult ? 'user' : msg.role;
            messages.push({ role, content: contentBlocks });
            contentBlocks = [];
          }

          const toolResultContent = this._formatToolResultOutput(block.output);

          contentBlocks.push({
            type: 'tool_result',
            tool_use_id: block.id,
            content: toolResultContent,
          });
          hasToolResult = true;
        }
      }

      if (contentBlocks.length > 0) {
        const role = hasToolResult ? 'user' : msg.role;
        messages.push({ role, content: contentBlocks });
        contentBlocks = [];
        hasToolResult = false;
      }
    }

    return messages;
  }

  /**
   * Format a tool result's output into Anthropic content blocks.
   */
  _formatToolResultOutput(
    output: string | (TextBlock | DataBlock)[],
  ): Record<string, unknown>[] {
    const result: Record<string, unknown>[] = [];

    if (typeof output === 'string') {
      if (output) {
        result.push({ type: 'text', text: output });
      }
    } else {
      for (const outBlock of output) {
        if (isTextBlock(outBlock)) {
          if (outBlock.text) {
            result.push({ type: 'text', text: outBlock.text });
          }
        } else if (isDataBlock(outBlock)) {
          const fmt = this._formatAnthropicDataBlock(outBlock);
          if (fmt) {
            result.push(fmt);
          } else {
            const source = outBlock.source;
            const mainType = source.mediaType.split('/')[0];
            let fallback: string;
            if (source.type === 'url') {
              fallback = `[${mainType} file returned, URL: ${source.url}]`;
            } else {
              fallback = `[${mainType} file returned, type: ${source.mediaType}]`;
            }
            result.push({ type: 'text', text: fallback });
          }
        }
      }
    }

    // Anthropic rejects a tool_result whose content list is empty.
    if (result.length === 0) {
      result.push({ type: 'text', text: '(empty tool output)' });
    }

    return result;
  }

  /**
   * Format a DataBlock into Anthropic API format.
   * Anthropic only supports images.
   */
  _formatAnthropicDataBlock(block: DataBlock): Record<string, unknown> | null {
    const mediaType = block.source.mediaType;

    if (!this.supportedInputMediaTypes.some(p => fnmatch(mediaType, p))) {
      return null;
    }

    // Anthropic only supports images
    if (!mediaType.startsWith('image/')) {
      return null;
    }

    return this._formatImageSource(block.source);
  }

  /**
   * Format a URL or base64 image source into Anthropic API format.
   * Anthropic requires images as base64 data (not URLs).
   */
  _formatImageSource(source: Base64Source | URLSource): Record<string, unknown> | null {
    if (source.type === 'base64') {
      return {
        type: 'image',
        source: {
          type: 'base64',
          media_type: source.mediaType,
          data: source.data,
        },
      };
    }

    if (source.type === 'url') {
      // For both local and remote URLs, Anthropic requires base64-encoded
      // images. We return null and let the caller handle actual
      // reading/encoding at call time.
      return null;
    }

    return null;
  }

  /**
   * Read a local image file and return as base64 Anthropic format.
   */
  async _readLocalFileAsAnthropicImage(
    filePath: string,
    mediaType: string,
  ): Promise<Record<string, unknown>> {
    const data = await fsp.readFile(filePath.replace(/^file:\/\//, ''));
    const b64 = data.toString('base64');
    return {
      type: 'image',
      source: {
        type: 'base64',
        media_type: mediaType,
        data: b64,
      },
    };
  }

  /**
   * Download a remote image and return as base64 Anthropic format.
   */
  async _downloadRemoteAsAnthropicImage(
    url: string,
    mediaType: string,
  ): Promise<Record<string, unknown>> {
    const resp = await fetch(url);
    if (!resp.ok) throw new Error(`Failed to download ${url}: ${resp.status}`);
    const buf = Buffer.from(await resp.arrayBuffer());
    const b64 = buf.toString('base64');
    return {
      type: 'image',
      source: {
        type: 'base64',
        media_type: mediaType,
        data: b64,
      },
    };
  }
}

// ─── AnthropicChatFormatter ──────────────────────────────────────

/**
 * Anthropic formatter for chatbot scenario, where only a user
 * and an agent are involved.
 *
 * Uses the `role` field to identify different entities.
 */
export class AnthropicChatFormatter extends _AnthropicFormatterBase {
  constructor() {
    super(['text/plain', 'image/*']);
  }

  async format(msgs: Msg[]): Promise<Record<string, unknown>[]> {
    return this._formatMessages(msgs);
  }
}

// ─── AnthropicMultiAgentFormatter ────────────────────────────────

/**
 * Anthropic formatter for multi-agent conversations, where more than
 * a user and an agent are involved.
 *
 * Agent messages are wrapped in <history> tags to provide conversation
 * context while maintaining the user/assistant structure required by
 * the Anthropic API.
 */
export class AnthropicMultiAgentFormatter extends _AnthropicFormatterBase {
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

    // Extract system message from beginning
    if (msgs.length > 0 && msgs[0].role === 'system') {
      formattedMsgs.push(this._formatSystemMessage(msgs[0]));
      startIndex = 1;
    }

    let isFirstAgentMessage = true;
    for await (const [type, group] of FormatterBase._groupMessages(msgs.slice(startIndex))) {
      if (type === 'tool_sequence') {
        const toolMsgs = await this._formatMessages(group);
        formattedMsgs.push(...toolMsgs);
      } else {
        const agentMsgs = await this._formatAgentMessage(group, isFirstAgentMessage);
        formattedMsgs.push(...agentMsgs);
        isFirstAgentMessage = false;
      }
    }

    return formattedMsgs;
  }

  async _formatAgentMessage(
    msgs: Msg[],
    isFirst: boolean = true,
  ): Promise<Record<string, unknown>[]> {
    const conversationBlocks: Record<string, unknown>[] = [];
    const accumulatedText: string[] = [];

    for (const msg of msgs) {
      const agentName = msg.name || 'Agent';
      const agentTextParts: string[] = [];
      const content = Array.isArray(msg.content) ? msg.content : [];

      for (const block of content) {
        if (isTextBlock(block)) {
          agentTextParts.push(block.text);
        } else if (isDataBlock(block)) {
          const formatted = this._formatAnthropicDataBlock(block);
          if (formatted) {
            if (accumulatedText.length > 0) {
              conversationBlocks.push({
                type: 'text',
                text: accumulatedText.join('\n'),
              });
              accumulatedText.length = 0;
            }
            conversationBlocks.push(formatted);
          }
        }
      }

      if (agentTextParts.length > 0) {
        const agentMessage = `${agentName}: ${agentTextParts.join(' ')}`;
        accumulatedText.push(agentMessage);
      }
    }

    if (accumulatedText.length > 0) {
      conversationBlocks.push({
        type: 'text',
        text: accumulatedText.join('\n'),
      });
    }

    // Wrap conversation in <history> tags for first agent message
    if (conversationBlocks.length > 0 && isFirst) {
      const firstBlock = conversationBlocks[0];
      if (firstBlock.text !== undefined) {
        firstBlock.text = this.conversationHistoryPrompt +
          '<history>\n' +
          (firstBlock.text as string);
      } else {
        conversationBlocks.unshift({
          type: 'text',
          text: this.conversationHistoryPrompt + '<history>\n',
        });
      }

      const lastBlock = conversationBlocks[conversationBlocks.length - 1];
      if (lastBlock.text !== undefined) {
        lastBlock.text = (lastBlock.text as string) + '\n</history>';
      } else {
        conversationBlocks.push({ type: 'text', text: '</history>' });
      }
    }

    if (conversationBlocks.length > 0) {
      return [{ role: 'user', content: conversationBlocks }];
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
      role: 'system',
      content: [
        { type: 'text', text: textParts.join('\n') },
      ],
    };
  }
}
