/**
 * FormatterBase — base class for all provider formatters.
 *
 * Each formatter converts the AgentScope internal Msg format into
 * the provider-specific API request format.
 *
 * Port of agentscope.formatter._formatter_base
 */

import type { Msg } from '../types/message.js';
import type {
  ContentBlock,
  TextBlock,
  DataBlock,
  ToolCallBlock,
  ToolResultBlock,
  Base64Source,
  URLSource,
} from '../types/content-block.js';
import { generateId } from '../utils/id.js';

// ── fnmatch-like pattern matching ───────────────────────────────

/** Simple glob pattern matching for media types (e.g. "image/*"). */
function fnmatch(name: string, pattern: string): boolean {
  if (pattern === '*') return true;
  if (!pattern.includes('*')) return name === pattern;
  const parts = pattern.split('*');
  if (parts.length === 2 && parts[0] === '') {
    return name.endsWith(parts[1]);
  }
  if (parts.length === 2 && parts[1] === '') {
    return name.startsWith(parts[0]);
  }
  return name.startsWith(parts[0]) && name.endsWith(parts[parts.length - 1]);
}

// ── Helpers ─────────────────────────────────────────────────────

function isTextBlock(b: ContentBlock): b is TextBlock {
  return b.type === 'text';
}

function isDataBlock(b: ContentBlock): b is DataBlock {
  return b.type === 'data';
}

function isToolCallBlock(b: ContentBlock): b is ToolCallBlock {
  return b.type === 'tool_call';
}

function isToolResultBlock(b: ContentBlock): b is ToolResultBlock {
  return b.type === 'tool_result';
}

export { isTextBlock, isDataBlock, isToolCallBlock, isToolResultBlock };

/** Get content blocks of a specific type from a message. */
export function getContentBlocks(
  msg: Msg,
  type?: ContentBlock['type'],
): ContentBlock[] {
  if (!Array.isArray(msg.content)) return [];
  if (type) return msg.content.filter(b => b.type === type);
  return msg.content;
}

/** Check if a message has content blocks of a specific type. */
export function hasContentBlocks(
  msg: Msg,
  type: ContentBlock['type'],
): boolean {
  return Array.isArray(msg.content) && msg.content.some(b => b.type === type);
}

/** Get the textual content from a message. */
export function getTextContent(
  msg: Msg,
  separator: string = '\n',
): string | null {
  if (!Array.isArray(msg.content)) return null;
  const texts = msg.content
    .filter((b): b is TextBlock => isTextBlock(b))
    .map(b => b.text);
  return texts.length > 0 ? texts.join(separator) : null;
}

// ── FormatterBase ───────────────────────────────────────────────

export abstract class FormatterBase {
  /** The supported input types for this formatter. */
  inputTypes: string[];

  constructor(inputTypes?: string[]) {
    this.inputTypes = inputTypes ?? ['text/plain'];
  }

  /**
   * Derive the accepted media-type patterns by excluding
   * text/plain and application/x-thinking.
   */
  get supportedInputMediaTypes(): string[] {
    return this.inputTypes.filter(
      t => t !== 'text/plain' && t !== 'application/x-thinking',
    );
  }

  /** Format messages into the provider-specific API format. */
  abstract format(msgs: Msg[]): Promise<unknown[]>;

  /**
   * Assert that the input is a list of Msg objects.
   */
  assertListOfMsgs(msgs: unknown[]): asserts msgs is Msg[] {
    if (!Array.isArray(msgs)) {
      throw new TypeError('Input must be a list of Msg objects.');
    }
    for (const msg of msgs) {
      if (!msg || typeof msg !== 'object' || !('name' in msg) || !('content' in msg)) {
        throw new TypeError(
          `Expected Msg object, got ${typeof msg} instead.`,
        );
      }
    }
  }

  /**
   * Turn the tool result list into a textual output to be compatible
   * with LLM APIs that don't support multimodal data in the tool result.
   */
  convertToolResultToString(
    output: string | (TextBlock | DataBlock)[],
  ): { text: string; multimodal: (TextBlock | DataBlock)[] } {
    if (typeof output === 'string') {
      return { text: output, multimodal: [] };
    }

    const textParts: string[] = [];
    const multimodalBlocks: (TextBlock | DataBlock)[] = [];

    for (const block of output) {
      if (isTextBlock(block)) {
        textParts.push(block.text);
      } else if (isDataBlock(block)) {
        const mainType = block.source.mediaType.split('/')[0];
        const isSupported = this.supportedInputMediaTypes.some(
          pattern => fnmatch(block.source.mediaType, pattern),
        );

        if (isSupported) {
          const identifier = generateId();
          textParts.push(
            `<system-reminder>A(n) ${mainType} file is returned ` +
            `and will be presented to you with the identifier ` +
            `[${identifier}].</system-reminder>`,
          );
          multimodalBlocks.push(
            { type: 'text' as const, text: `- ${identifier} (${mainType} file): `, id: generateId() },
            block,
          );
        } else if (block.source.type === 'url') {
          textParts.push(
            `<system-reminder>A(n) ${mainType} file is returned ` +
            `and can be accessed at the URL: ${block.source.url}.</system-reminder>`,
          );
        } else if (block.source.type === 'base64') {
          // Base64 — save locally (we'll just reference it)
          const ext = guessExtension(block.source.mediaType) ?? '.bin';
          textParts.push(
            `<system-reminder>A(n) ${mainType} file is returned ` +
            `and saved locally at: /tmp/${generateId()}${ext}.</system-reminder>`,
          );
        }
      }
    }

    if (multimodalBlocks.length > 0) {
      multimodalBlocks.unshift(
        { type: 'text' as const, text: '<system-reminder>The multimodal data and their identifiers are listed as follows:', id: generateId() },
      );
      multimodalBlocks.push(
        { type: 'text' as const, text: '</system-reminder>', id: generateId() },
      );
    }

    return { text: textParts.join('\n'), multimodal: multimodalBlocks };
  }

  /**
   * Group messages into tool sequences and agent messages.
   * Yields [groupType, groupMessages] pairs.
   */
  static async *_groupMessages(
    msgs: Msg[],
  ): AsyncGenerator<['tool_sequence' | 'agent_message', Msg[]]> {
    let groupType: 'tool_sequence' | 'agent_message' | null = null;
    let group: Msg[] = [];

    for (const msg of msgs) {
      if (groupType === null) {
        if (
          hasContentBlocks(msg, 'tool_call') ||
          hasContentBlocks(msg, 'tool_result')
        ) {
          groupType = 'tool_sequence';
        } else {
          groupType = 'agent_message';
        }
        group.push(msg);
        continue;
      }

      if (groupType === 'tool_sequence') {
        if (
          hasContentBlocks(msg, 'tool_call') ||
          hasContentBlocks(msg, 'tool_result')
        ) {
          group.push(msg);
        } else {
          yield [groupType, group];
          group = [msg];
          groupType = 'agent_message';
        }
      } else {
        // agent_message
        if (
          hasContentBlocks(msg, 'tool_call') ||
          hasContentBlocks(msg, 'tool_result')
        ) {
          yield [groupType, group];
          group = [msg];
          groupType = 'tool_sequence';
        } else {
          group.push(msg);
        }
      }
    }

    if (groupType !== null && group.length > 0) {
      yield [groupType, group];
    }
  }
}

// ── MIME type extension guessing ────────────────────────────────

const MIME_EXT_MAP: Record<string, string> = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/gif': '.gif',
  'image/webp': '.webp',
  'image/svg+xml': '.svg',
  'image/bmp': '.bmp',
  'audio/wav': '.wav',
  'audio/mp3': '.mp3',
  'audio/mpeg': '.mp3',
  'audio/ogg': '.ogg',
  'video/mp4': '.mp4',
  'text/plain': '.txt',
  'text/html': '.html',
  'application/json': '.json',
  'application/pdf': '.pdf',
};

export function guessExtension(mediaType: string): string | null {
  return MIME_EXT_MAP[mediaType] ?? null;
}

export function guessMimeType(ext: string): string | null {
  for (const [mime, e] of Object.entries(MIME_EXT_MAP)) {
    if (e === ext) return mime;
  }
  return null;
}

