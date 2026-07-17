/**
 * Convert ContentBlock to OpenTelemetry GenAI part format.
 * Port of agentscope.middleware._tracing._converter
 */

import type {
  ContentBlock,
  TextBlock,
  ThinkingBlock,
  ToolCallBlock,
  ToolResultBlock,
  DataBlock,
  Base64Source,
  URLSource,
} from '../../types/content-block.js';
import { serializeToStr } from './utils.js';

// Valid OTel GenAI modality values for multimodal content parts.
const VALID_MODALITIES = new Set(['image', 'audio', 'video']);

/**
 * Derive OTel modality from a MIME type string (e.g. 'image/png').
 */
function getModality(mediaType: string): string {
  const prefix = mediaType.split('/')[0] ?? '';
  return VALID_MODALITIES.has(prefix) ? prefix : 'unknown';
}

/**
 * Convert a DataBlock source to OpenTelemetry GenAI part format.
 */
function convertMediaBlock(
  source: Base64Source | URLSource,
): Record<string, unknown> | null {
  const modality = getModality(source.mediaType);

  if ('url' in source && typeof (source as URLSource).url === 'string') {
    return {
      type: 'uri',
      uri: (source as URLSource).url,
      modality,
    };
  }

  if ('data' in source && typeof (source as Base64Source).data === 'string') {
    const bs = source as Base64Source;
    return {
      type: 'blob',
      content: bs.data,
      media_type: bs.mediaType,
      modality,
    };
  }

  return null;
}

/**
 * Convert a ContentBlock to OpenTelemetry GenAI part format.
 *
 * @param block — The content block to convert.
 * @returns Standardized part object or null if unsupported.
 */
export function convertBlockToPart(
  block: ContentBlock,
): Record<string, unknown> | null {
  if (block.type === 'text') {
    const tb = block as TextBlock;
    return { type: 'text', content: tb.text };
  }

  if (block.type === 'thinking') {
    const tb = block as ThinkingBlock;
    return { type: 'reasoning', content: tb.thinking };
  }

  if (block.type === 'tool_call') {
    const tc = block as ToolCallBlock;
    let arguments_: unknown = tc.input;
    try {
      arguments_ = JSON.parse(tc.input);
    } catch {
      // keep raw string
    }
    return {
      type: 'tool_call',
      id: tc.id,
      name: tc.name,
      arguments: arguments_,
    };
  }

  if (block.type === 'tool_result') {
    const tr = block as ToolResultBlock;
    const output = tr.output;
    const result = Array.isArray(output) || typeof output === 'object'
      ? serializeToStr(output)
      : String(output ?? '');
    return {
      type: 'tool_call_response',
      id: tr.id,
      response: result,
    };
  }

  if (block.type === 'data') {
    const db = block as DataBlock;
    return convertMediaBlock(db.source);
  }

  return null;
}
