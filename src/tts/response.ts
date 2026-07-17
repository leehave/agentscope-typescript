/**
 * TTS response and usage types.
 *
 * Port of agentscope.tts._tts_response
 */

import { DictMixin } from '../_utils/_mixin.js';
import { getTimestamp } from '../utils/id.js';
import type { DataBlock } from '../types/content-block.js';
import type { JSONSerializable } from '../types/json.js';

// ─── TTSUsage ────────────────────────────────────────────────

export interface TTSUsageData {
  inputTokens: number;
  outputTokens: number;
  time: number;
}

export class TTSUsage extends DictMixin {
  inputTokens: number;
  outputTokens: number;
  time: number;
  type: 'tts' = 'tts';

  constructor(data: TTSUsageData) {
    super(data as unknown as Record<string, unknown>);
    this.inputTokens = data.inputTokens;
    this.outputTokens = data.outputTokens;
    this.time = data.time;
  }
}

// ─── TTSResponse ─────────────────────────────────────────────

export interface TTSResponseData {
  content: DataBlock | null;
  id?: string;
  createdAt?: string;
  usage?: TTSUsage | null;
  metadata?: Record<string, JSONSerializable> | null;
  isLast?: boolean;
}

export class TTSResponse extends DictMixin {
  content: DataBlock | null;
  id: string;
  createdAt: string;
  type: 'tts' = 'tts';
  usage: TTSUsage | null;
  metadata: Record<string, JSONSerializable> | null;
  isLast: boolean;

  constructor(data: TTSResponseData) {
    super(data as unknown as Record<string, unknown>);
    this.content = data.content;
    this.id = data.id ?? getTimestamp(true);
    this.createdAt = data.createdAt ?? getTimestamp();
    this.usage = data.usage ?? null;
    this.metadata = data.metadata ?? null;
    this.isLast = data.isLast ?? true;
  }
}

// ─── Factory ─────────────────────────────────────────────────

export function createTTSResponse(
  content: DataBlock | null,
  overrides?: Partial<Omit<TTSResponseData, 'content'>>,
): TTSResponse {
  return new TTSResponse({ content, ...overrides });
}
