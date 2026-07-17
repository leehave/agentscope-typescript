/**
 * Shared helpers for DashScope CosyVoice TTS models.
 *
 * Port of agentscope.tts._dashscope._cosyvoice_utils
 */

import { TTSResponse } from '../response.js';
import { createDataBlock } from '../../types/content-block.js';
import { buildStreamingWavHeader } from '../../_utils/_audio.js';
import type { DataBlock } from '../../types/content-block.js';

export const SAMPLE_RATE = 24000;
export const CHANNELS = 1;
export const BITS_PER_SAMPLE = 16;
export const MEDIA_TYPE = 'audio/wav';

/**
 * Build a TTSResponse containing base64-encoded audio data.
 */
export function buildAudioResponse(
  audioData: Buffer,
  mediaType: string,
  isLast = true,
): TTSResponse {
  return new TTSResponse({
    content: createDataBlock(
      {
        type: 'base64',
        data: audioData.toString('base64'),
        mediaType,
      },
    ),
    isLast,
  });
}

/**
 * Internal callback that accumulates PCM audio from the WebSocket.
 *
 * Mirrors the Python _CosyVoiceCallback pattern using EventEmitter
 * style signals instead of threading.Event.
 */
export class CosyVoiceCallback {
  private _pcmBytes = Buffer.alloc(0);
  private _consumed = 0;

  private _onChunk: (() => void) | null = null;
  private _onFinish: (() => void) | null = null;

  private _chunkTriggered = false;
  private _finished = false;

  /** Handle WebSocket open by resetting audio state. */
  onOpen(): void {
    this._pcmBytes = Buffer.alloc(0);
    this._consumed = 0;
    this._finished = false;
    this._chunkTriggered = false;
  }

  /** Handle incoming PCM audio data. */
  onData(data: Buffer): void {
    if (data.length > 0) {
      this._pcmBytes = Buffer.concat([this._pcmBytes, data]);
      if (!this._chunkTriggered) {
        this._chunkTriggered = true;
        this._onChunk?.();
      }
    }
  }

  /** Handle synthesis completion. */
  onComplete(): void {
    this._finished = true;
    this._chunkTriggered = true;
    this._onFinish?.();
    this._onChunk?.();
  }

  /** Handle WebSocket close. */
  onClose(): void {
    this._finished = true;
    this._chunkTriggered = true;
    this._onFinish?.();
    this._onChunk?.();
  }

  /** Handle synthesis error. */
  onError(_message: unknown): void {
    this._finished = true;
    this._chunkTriggered = true;
    this._onFinish?.();
    this._onChunk?.();
  }

  /** Return new PCM bytes since last call, or null if empty. */
  takeDelta(header = false): Buffer | null {
    const newData = this._pcmBytes.subarray(this._consumed);
    if (newData.length === 0) return null;
    this._consumed = this._pcmBytes.length;
    if (header) {
      return Buffer.concat([
        buildStreamingWavHeader(SAMPLE_RATE, CHANNELS, BITS_PER_SAMPLE),
        newData,
      ]);
    }
    return Buffer.from(newData);
  }

  /** Return incremental audio delta (non-blocking or blocking). */
  getAudioResponse(block: boolean): TTSResponse {
    if (block) {
      // Synchronous blocking is not available in JS; caller should await
      // the finish event separately. This handles the non-blocking path.
    }
    const delta = this.takeDelta(this._consumed === 0);
    if (delta) return buildAudioResponse(delta, MEDIA_TYPE, false);
    return new TTSResponse({ content: null });
  }

  /**
   * Yield incremental audio chunks as they arrive.
   *
   * Callers should push text via a synthesizer first, then await this
   * function to receive audio chunks.
   */
  async *getAudioChunks(): AsyncGenerator<TTSResponse, void, unknown> {
    let headerSent = this._consumed > 0;

    while (true) {
      if (this._finished) {
        const delta = this.takeDelta(!headerSent);
        if (delta) {
          yield buildAudioResponse(delta, MEDIA_TYPE, true);
        } else {
          yield new TTSResponse({ content: null, isLast: true });
        }
        this.reset();
        break;
      }

      // Wait for next chunk
      await new Promise<void>((resolve) => {
        this._onChunk = resolve;
      });

      if (this._finished) continue;

      const delta = this.takeDelta(!headerSent);
      if (delta) {
        headerSent = true;
        yield buildAudioResponse(delta, MEDIA_TYPE, false);
      }
    }
  }

  /** Reset internal state for the next utterance. */
  reset(): void {
    this._finished = false;
    this._chunkTriggered = false;
    this._pcmBytes = Buffer.alloc(0);
    this._consumed = 0;
    this._onChunk = null;
    this._onFinish = null;
  }

  /** Return whether any audio data has been received. */
  hasAudioData(): boolean {
    return this._pcmBytes.length > 0;
  }

  /** Wait for finish signal. */
  waitForFinish(timeoutMs = 30_000): Promise<boolean> {
    return new Promise<boolean>((resolve) => {
      if (this._finished) {
        resolve(true);
        return;
      }
      const timer = setTimeout(() => {
        this._onFinish = null;
        resolve(false);
      }, timeoutMs);
      this._onFinish = () => {
        clearTimeout(timer);
        resolve(true);
      };
    });
  }

  /** Wait for next chunk. */
  waitForChunk(timeoutMs = 30_000): Promise<boolean> {
    return new Promise<boolean>((resolve) => {
      if (this._chunkTriggered) {
        this._chunkTriggered = false;
        resolve(true);
        return;
      }
      const timer = setTimeout(() => {
        this._onChunk = null;
        resolve(false);
      }, timeoutMs);
      this._onChunk = () => {
        clearTimeout(timer);
        this._chunkTriggered = false;
        resolve(true);
      };
    });
  }
}
