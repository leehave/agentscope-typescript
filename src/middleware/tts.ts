/**
 * TTSMiddleware — synthesize speech for text blocks during reasoning.
 * Port of agentscope.middleware._tts_middleware
 *
 * Intercepts TextBlockDeltaEvent and TextBlockEndEvent in the reply
 * stream and injects DATA_BLOCK_* audio events.
 */

import { EventType } from '../types/event.js';
import type {
  TextBlockDeltaEvent,
  TextBlockEndEvent,
  DataBlockStartEvent,
  DataBlockDeltaEvent,
  DataBlockEndEvent,
  AgentEvent,
} from '../types/event.js';
import type { Msg } from '../message/msg.js';
import { generateId } from '../utils/id.js';
import { MiddlewareBase, type Agent } from './base.js';

// ─── Type stubs ──────────────────────────────────────────────

/** Stub for agentscope.tts._base (Phase 12+). */
export interface TTSResponse {
  content: {
    source: {
      mediaType: string;
      data: string;
    };
  } | null;
}

/** Stub for TTS model interface. */
export interface TTSModelBase {
  realtime: boolean;
  synthesize(text?: string): Promise<TTSResponse | AsyncGenerator<TTSResponse, void, unknown>>;
  push(delta: string): Promise<TTSResponse | null>;
  close(): Promise<void>;
  [Symbol.asyncDispose](): Promise<void>;
}

// ─── TTSMiddleware ───────────────────────────────────────────

export class TTSMiddleware extends MiddlewareBase {
  readonly tts: TTSModelBase;

  constructor(ttsModel: TTSModelBase) {
    super();
    this.tts = ttsModel;
  }

  override async *onReply(
    agent: Agent,
    inputKwargs: Record<string, unknown>,
    nextHandler: (inputKwargs: Record<string, unknown>) => AsyncGenerator<unknown, void, unknown>,
  ): AsyncGenerator<Msg | AgentEvent, void, unknown> {
    let textBuffer = '';
    let audioBlockId: string | null = null;
    let audioMediaType: string | null = null;

    try {
      for await (const evt of nextHandler(inputKwargs)) {
        yield evt as Msg | AgentEvent;

        const eventObj = evt as Record<string, unknown>;
        if (eventObj['type'] === EventType.TEXT_BLOCK_DELTA) {
          const deltaEvt = evt as TextBlockDeltaEvent;
          textBuffer += deltaEvt.delta;
          if (this.tts.realtime && deltaEvt.delta) {
            const ttsRes = await this.tts.push(deltaEvt.delta);
            const _chk: AsyncGenerator<DataBlockStartEvent | DataBlockDeltaEvent, void, unknown> =
              this._emitChunk(ttsRes, audioBlockId, audioMediaType, agent);
            for await (const ae of _chk) {
              if (ae.type === EventType.DATA_BLOCK_START) {
                audioBlockId = (ae as DataBlockStartEvent).blockId;
                audioMediaType = (ae as DataBlockStartEvent).mediaType;
              }
              const _y: Msg | AgentEvent = ae as unknown as Msg | AgentEvent; yield _y;
            }
          }

        } else if (eventObj['type'] === EventType.TEXT_BLOCK_END) {
          const text = textBuffer;
          textBuffer = '';

          if (this.tts.realtime) {
            const res = await this.tts.synthesize();
            const _syn: AsyncGenerator<DataBlockStartEvent | DataBlockDeltaEvent, void, unknown> =
              this._emitSynthResult(res, audioBlockId, audioMediaType, agent);
            for await (const ae of _syn) {
              if (ae.type === EventType.DATA_BLOCK_START) {
                audioBlockId = (ae as DataBlockStartEvent).blockId;
                audioMediaType = (ae as DataBlockStartEvent).mediaType;
              }
              const _y: Msg | AgentEvent = ae as unknown as Msg | AgentEvent; yield _y;
            }
          } else if (text.trim()) {
            const res = await this.tts.synthesize(text);
            const _syn2: AsyncGenerator<DataBlockStartEvent | DataBlockDeltaEvent, void, unknown> =
              this._emitSynthResult(res, audioBlockId, audioMediaType, agent);
            for await (const ae of _syn2) {
              if (ae.type === EventType.DATA_BLOCK_START) {
                audioBlockId = (ae as DataBlockStartEvent).blockId;
                audioMediaType = (ae as DataBlockStartEvent).mediaType;
              }
              const _y: Msg | AgentEvent = ae as unknown as Msg | AgentEvent; yield _y;
            }
          }

          if (audioBlockId != null) {
            yield {
              type: EventType.DATA_BLOCK_END,
              replyId: agent.state.replyId,
              blockId: audioBlockId,
              id: '',
              createdAt: new Date().toISOString(),
              metadata: {},
            } as DataBlockEndEvent as Msg | AgentEvent;
          }
          audioBlockId = null;
          audioMediaType = null;
        }
      }
    } finally {
      await this.tts.close();
    }
  }

  private async *_emitSynthResult(
    res: TTSResponse | AsyncGenerator<TTSResponse, void, unknown>,
    audioBlockId: string | null,
    audioMediaType: string | null,
    agent: Agent,
  ): AsyncGenerator<DataBlockStartEvent | DataBlockDeltaEvent, void, unknown> {
    if (res != null && typeof (res as AsyncGenerator)[Symbol.asyncIterator] === 'function') {
      for await (const chunk of res as AsyncGenerator<TTSResponse, void, unknown>) {
        yield* this._emitChunk(chunk, audioBlockId, audioMediaType, agent);
      }
    } else if (res != null) {
      yield* this._emitChunk(res as TTSResponse, audioBlockId, audioMediaType, agent);
    }
  }

  private async *_emitChunk(
    ttsRes: TTSResponse | null,
    audioBlockId: string | null,
    audioMediaType: string | null,
    agent: Agent,
  ): AsyncGenerator<DataBlockStartEvent | DataBlockDeltaEvent, void, unknown> {
    if (ttsRes == null || ttsRes.content == null) return;
    const mediaType = ttsRes.content.source.mediaType;
    const data = ttsRes.content.source.data;
    if (!data) return;

    let blockId = audioBlockId;
    let mt = audioMediaType;

    if (blockId == null) {
      blockId = generateId();
      mt = mediaType;
      yield {
        type: EventType.DATA_BLOCK_START,
        replyId: agent.state.replyId,
        blockId,
        mediaType,
        id: '',
        createdAt: new Date().toISOString(),
        metadata: {},
      } as DataBlockStartEvent;
    }

    yield {
      type: EventType.DATA_BLOCK_DELTA,
      replyId: agent.state.replyId,
      blockId: blockId!,
      data,
      mediaType: mt!,
      id: '',
      createdAt: new Date().toISOString(),
      metadata: {},
    } as DataBlockDeltaEvent;
  }
}
