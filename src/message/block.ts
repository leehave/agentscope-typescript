/**
 * Zod-validated ContentBlock constructors.
 * Port of agentscope.message._block (Pydantic models)
 *
 * These constructors wrap the factory functions from types/content-block.ts
 * with runtime zod validation.
 */

import { z } from 'zod';
import {
  type TextBlock,
  type ThinkingBlock,
  type HintBlock,
  type ToolCallBlock,
  type ToolResultBlock,
  type DataBlock,
  type ContentBlock,
  type Base64Source,
  type URLSource,
  ToolCallState,
  ToolResultState,
} from '../types/content-block.js';
import { generateId } from '../utils/id.js';

// ─── Individual validated constructors ──────────────────────

export function validatedTextBlock(text: string, id?: string): TextBlock {
  return { type: 'text', text, id: id ?? generateId() };
}

export function validatedThinkingBlock(
  thinking: string,
  id?: string,
): ThinkingBlock {
  return { type: 'thinking', thinking, id: id ?? generateId() };
}

export function validatedDataBlock(
  source: Base64Source | URLSource,
  name?: string,
  id?: string,
): DataBlock {
  return { type: 'data', source, name: name ?? null, id: id ?? generateId() };
}

export function validatedToolCallBlock(
  id: string,
  name: string,
  input: string,
  state: ToolCallState = ToolCallState.PENDING,
): ToolCallBlock {
  return { type: 'tool_call', id, name, input, state, suggestedRules: [] };
}

export function validatedToolResultBlock(
  id: string,
  name: string,
  output: string | (TextBlock | DataBlock)[],
  state: ToolResultState = ToolResultState.RUNNING,
  metadata: Record<string, unknown> = {},
): ToolResultBlock {
  return { type: 'tool_result', id, name, output, state, metadata };
}

export function validatedHintBlock(
  id: string,
  hint: string | (TextBlock | DataBlock)[],
  source: string | null,
): HintBlock {
  return { type: 'hint', id, hint, source };
}

// ─── Discriminated union schema for runtime validation ──────

const _textBlockSchema = z.object({
  type: z.literal('text'),
  text: z.string(),
  id: z.string(),
});

const _thinkingBlockSchema = z.object({
  type: z.literal('thinking'),
  thinking: z.string(),
  id: z.string(),
});

const _hintBlockSchema = z.object({
  type: z.literal('hint'),
  hint: z.union([z.string(), z.array(z.unknown())]),
  id: z.string(),
  source: z.string().nullable(),
});

const _toolCallBlockSchema = z.object({
  type: z.literal('tool_call'),
  id: z.string(),
  name: z.string(),
  input: z.string(),
  state: z.nativeEnum(ToolCallState),
  suggestedRules: z.array(z.unknown()).optional(),
});

const _toolResultBlockSchema = z.object({
  type: z.literal('tool_result'),
  id: z.string(),
  name: z.string(),
  output: z.union([z.string(), z.array(z.unknown())]),
  state: z.nativeEnum(ToolResultState),
  metadata: z.record(z.string(), z.unknown()),
});

const _dataBlockSchema = z.object({
  type: z.literal('data'),
  id: z.string(),
  source: z.union([
    z.object({ type: z.literal('base64'), data: z.string(), mediaType: z.string() }),
    z.object({ type: z.literal('url'), url: z.string(), mediaType: z.string() }),
  ]),
  name: z.string().nullable(),
});

export const ContentBlockSchema = z.discriminatedUnion('type', [
  _textBlockSchema,
  _thinkingBlockSchema,
  _hintBlockSchema,
  _toolCallBlockSchema,
  _toolResultBlockSchema,
  _dataBlockSchema,
]);

export function validatedContentBlock(data: unknown): ContentBlock {
  return ContentBlockSchema.parse(data) as ContentBlock;
}

export type {
  TextBlock,
  ThinkingBlock,
  HintBlock,
  ToolCallBlock,
  ToolResultBlock,
  DataBlock,
  ContentBlock,
};
