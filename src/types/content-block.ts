/**
 * Content block types for message content in AgentScope.
 *
 * A message's content is an array of ContentBlock elements, each carrying
 * a discriminated `type` field. This module mirrors
 * `agentscope.message._block` from the Python codebase.
 */

import { z } from 'zod';
import { generateId } from '../utils/id.js';

// ─── ToolCallState ───────────────────────────────────────────

export enum ToolCallState {
  PENDING = 'pending',
  ASKING = 'asking',
  ALLOWED = 'allowed',
  SUBMITTED = 'submitted',
  FINISHED = 'finished',
}

// ─── ToolResultState ─────────────────────────────────────────

export enum ToolResultState {
  SUCCESS = 'success',
  ERROR = 'error',
  INTERRUPTED = 'interrupted',
  DENIED = 'denied',
  RUNNING = 'running',
}

// ─── PermissionRule stub (forward ref) ───────────────────────
// Defined inline here to avoid circular imports. The full
// implementation lives in the permission module.

export interface PermissionRule {
  toolName: string;
  ruleContent: string | null;
  behavior: 'allow' | 'deny' | 'ask';
  source?: string;
}

// ─── Base64Source ────────────────────────────────────────────

export interface Base64Source {
  type: 'base64';
  data: string;
  mediaType: string;
}

export const Base64SourceSchema: z.ZodType<Base64Source> = z.object({
  type: z.literal('base64'),
  data: z.string(),
  mediaType: z.string(),
});

// ─── URLSource ───────────────────────────────────────────────

export interface URLSource {
  type: 'url';
  url: string;
  mediaType: string;
}

export const URLSourceSchema: z.ZodType<URLSource> = z.object({
  type: z.literal('url'),
  url: z.string(),
  mediaType: z.string(),
});

// ─── TextBlock ───────────────────────────────────────────────

export interface TextBlock {
  type: 'text';
  text: string;
  id: string;
}

export const TextBlockSchema: z.ZodType<TextBlock> = z.object({
  type: z.literal('text'),
  text: z.string(),
  id: z.string(),
});

export function createTextBlock(text: string, id?: string): TextBlock {
  return { type: 'text', text, id: id ?? generateId() };
}

// ─── ThinkingBlock ───────────────────────────────────────────

export interface ThinkingBlock {
  type: 'thinking';
  thinking: string;
  id: string;
  /** Provider-specific extra fields (e.g., Anthropic's signature) */
  [key: string]: unknown;
}

export const ThinkingBlockSchema: z.ZodType<ThinkingBlock> = z.object({
  type: z.literal('thinking'),
  thinking: z.string(),
  id: z.string(),
}) as z.ZodType<ThinkingBlock>;

export function createThinkingBlock(thinking: string, id?: string): ThinkingBlock {
  return { type: 'thinking', thinking, id: id ?? generateId() };
}

// ─── HintBlock ───────────────────────────────────────────────

export interface HintBlock {
  type: 'hint';
  hint: string | (TextBlock | DataBlock)[];
  id: string;
  source: string | null;
}

export const HintBlockSchema: z.ZodType<HintBlock> = z.object({
  type: z.literal('hint'),
  hint: z.union([z.string(), z.array(z.unknown())]),
  id: z.string(),
  source: z.string().nullable(),
}) as z.ZodType<HintBlock>;

// ─── ToolCallBlock ───────────────────────────────────────────

export interface ToolCallBlock {
  type: 'tool_call';
  id: string;
  name: string;
  input: string;
  state: ToolCallState;
  suggestedRules?: PermissionRule[];
}

export const ToolCallBlockSchema: z.ZodType<ToolCallBlock> = z.object({
  type: z.literal('tool_call'),
  id: z.string(),
  name: z.string(),
  input: z.string(),
  state: z.nativeEnum(ToolCallState),
  suggestedRules: z.array(z.unknown()).optional(),
}) as z.ZodType<ToolCallBlock>;

// ─── DataBlock ───────────────────────────────────────────────

export interface DataBlock {
  type: 'data';
  id: string;
  source: Base64Source | URLSource;
  name: string | null;
}

export const DataBlockSchema: z.ZodType<DataBlock> = z.object({
  type: z.literal('data'),
  id: z.string(),
  source: z.union([Base64SourceSchema, URLSourceSchema]),
  name: z.string().nullable(),
});

export function createDataBlock(
  source: Base64Source | URLSource,
  name?: string,
  id?: string,
): DataBlock {
  return { type: 'data', id: id ?? generateId(), source, name: name ?? null };
}

// ─── ToolResultBlock ─────────────────────────────────────────

export interface ToolResultBlock {
  type: 'tool_result';
  id: string;
  name: string;
  output: string | (TextBlock | DataBlock)[];
  state: ToolResultState;
  metadata: Record<string, unknown>;
}

export const ToolResultBlockSchema: z.ZodType<ToolResultBlock> = z.object({
  type: z.literal('tool_result'),
  id: z.string(),
  name: z.string(),
  output: z.union([z.string(), z.array(z.unknown())]),
  state: z.nativeEnum(ToolResultState),
  metadata: z.record(z.string(), z.unknown()),
}) as z.ZodType<ToolResultBlock>;

// ─── ContentBlock union type ─────────────────────────────────

export type ContentBlock =
  | TextBlock
  | ThinkingBlock
  | HintBlock
  | ToolCallBlock
  | ToolResultBlock
  | DataBlock;

export type ContentBlockType =
  | 'text'
  | 'thinking'
  | 'hint'
  | 'tool_call'
  | 'tool_result'
  | 'data';
