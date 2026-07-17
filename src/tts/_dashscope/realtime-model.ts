/**
 * DashScopeRealtimeTTSModel — realtime streaming-input TTS via WebSocket.
 *
 * Port of agentscope.tts._dashscope._realtime_model.DashScopeRealtimeTTSModel
 *
 * This model supports streaming input: text can be pushed incrementally
 * via push(), and synthesize() finalizes the current utterance.
 * Uses the `ws` library as the WebSocket transport.
 *
 * TODO: Wire the actual DashScope Realtime TTS WebSocket API protocol.
 *       Protocol: connect → send session config → send text deltas →
 *       commit → receive audio → finish.
 */

import { TTSModelBase } from '../base.js';
import { TTSResponse, TTSUsage } from '../response.js';
import { createDataBlock } from '../../types/content-block.js';
import type { DashScopeCredential } from '../../credential/dashscope.js';
import {
  CosyVoiceCallback,
  SAMPLE_RATE,
  CHANNELS,
  BITS_PER_SAMPLE,
  MEDIA_TYPE,
} from './cosyvoice-utils.js';

// TODO: Determine the exact DashScope Realtime WebSocket TTS endpoint.
function _buildWsUrl(_credential: DashScopeCredential, _model: string): string {
  const base = _credential.baseUrl.startsWith('https')
    ? _credential.baseUrl.replace('https', 'wss')
    : _credential.baseUrl;
  return `${base}/api-ws/v1/realtime/${_model}`;
}

export class DashScopeRealtimeTTSModel extends TTSModelBase {
  type: 'dashscope_realtime_tts' = 'dashscope_realtime_tts';
  realtime = true;

  coldStartLength: number | null;
  coldStartWords: number | null;
  maxRetries: number;
  retryDelay: number;

  private _callback: CosyVoiceCallback | null = null;
  private _ws: import('ws').WebSocket | null = null;
  private _connected = false;
  private _coldStartBuffer = '';
  private _coldStartDone = false;
  private _accumulatedText = '';

  constructor(
    credential: DashScopeCredential,
    model = 'qwen3-tts-flash-realtime',
    parameters?: Record<string, unknown>,
    stream = true,
    coldStartLength?: number | null,
    coldStartWords?: number | null,
    maxRetries = 3,
    retryDelay = 5.0,
  ) {
    super(credential, model, parameters, stream);
    this.coldStartLength = coldStartLength ?? null;
    this.coldStartWords = coldStartWords ?? null;
    this.maxRetries = maxRetries;
    this.retryDelay = retryDelay;
  }

  async connect(): Promise<void> {
    if (this._connected) return;
    const { WebSocket: WsWebSocket } = await import('ws');
    const url = _buildWsUrl(this.credential as DashScopeCredential, this.model);
    this._callback = new CosyVoiceCallback();

    this._ws = new WsWebSocket(url, {
      headers: {
        Authorization: `Bearer ${(this.credential as DashScopeCredential).apiKey}`,
      },
    });

    this._ws.on('open', () => {
      this._callback!.onOpen();
      // Send session config
      const voice = (this.parameters?.voice as string) ?? 'Cherry';
      this._ws!.send(JSON.stringify({
        type: 'session.update',
        voice,
        mode: 'server_commit',
      }));
    });

    this._ws.on('message', (data: import('ws').RawData) => {
      const raw: Buffer = Buffer.isBuffer(data)
        ? data
        : Array.isArray(data)
          ? Buffer.concat(data)
          : Buffer.from(data);
      try {
        const msg = JSON.parse(raw.toString('utf-8'));
        const eventType = msg.type;

        if (eventType === 'session.created') {
          this._callback!.onOpen();
        } else if (eventType === 'response.audio.delta') {
          const audioB64: string | undefined = msg.delta;
          if (audioB64) {
            this._callback!.onData(Buffer.from(audioB64, 'base64'));
          }
        } else if (eventType === 'session.finished') {
          this._callback!.onComplete();
        }
      } catch {
        // Treat non-JSON binary as PCM audio
        this._callback!.onData(raw);
      }
    });

    this._ws.on('close', () => {
      this._callback!.onClose();
    });

    this._ws.on('error', (err: Error) => {
      this._callback!.onError(err.message);
    });

    // Wait for connection
    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(
        () => reject(new Error('WebSocket connect timeout')),
        10_000,
      );
      this._ws!.on('open', () => {
        clearTimeout(timeout);
        resolve();
      });
      this._ws!.on('error', (err: Error) => {
        clearTimeout(timeout);
        reject(err);
      });
    });

    this._connected = true;
  }

  async close(): Promise<void> {
    if (!this._connected) return;
    this._connected = false;
    try {
      this._ws?.close();
    } catch { /* ignore */ }
    this._ws = null;
    this._coldStartBuffer = '';
    this._coldStartDone = false;
  }

  private async _reconnect(): Promise<void> {
    try { this._ws?.close(); } catch { /* ignore */ }
    this._connected = false;
    this._coldStartBuffer = '';
    this._coldStartDone = false;
    await this.connect();
  }

  async push(text: string): Promise<TTSResponse> {
    if (!this._connected) {
      throw new Error('TTS model is not connected. Call connect() first.');
    }
    if (!text) return new TTSResponse({ content: null });

    this._accumulatedText += text;

    if (!this._coldStartDone) {
      this._coldStartBuffer += text;
      const ready = true;
      if (
        this.coldStartLength != null &&
        this._coldStartBuffer.length < this.coldStartLength
      ) {
        // not ready, skip
        return this._callback!.getAudioResponse(false);
      }
      if (
        ready &&
        this.coldStartWords != null &&
        this._coldStartBuffer.split(/\s+/).length < this.coldStartWords
      ) {
        return this._callback!.getAudioResponse(false);
      }

      try {
        this._ws!.send(
          JSON.stringify({ type: 'text.delta', text: this._coldStartBuffer }),
        );
      } catch {
        return new TTSResponse({ content: null });
      }
      this._coldStartBuffer = '';
      this._coldStartDone = true;
    } else {
      try {
        this._ws!.send(JSON.stringify({ type: 'text.delta', text }));
      } catch {
        return new TTSResponse({ content: null });
      }
    }

    return this._callback!.getAudioResponse(false);
  }

  async synthesize(
    text?: string,
  ): Promise<TTSResponse | AsyncGenerator<TTSResponse, void, unknown>> {
    if (!this._connected) {
      throw new Error('TTS model is not connected. Call connect() first.');
    }

    if (text != null) this._accumulatedText += text;

    const unsent = this._coldStartBuffer + (text ?? '');
    this._coldStartBuffer = '';
    const fullText = this._accumulatedText;
    let delay = this.retryDelay;

    for (let attempt = 0; attempt < this.maxRetries; attempt++) {
      try {
        if (unsent) {
          this._ws!.send(JSON.stringify({ type: 'text.delta', text: unsent }));
        }
        this._ws!.send(JSON.stringify({ type: 'text.commit' }));
        this._ws!.send(JSON.stringify({ type: 'text.finish' }));

        const finished = await this._callback!.waitForFinish(30_000);

        if (fullText && !this._callback!.hasAudioData()) {
          if (attempt < this.maxRetries - 1) {
            await this._sleep(delay * 1000);
            await this._reconnect();
            delay *= 2;
            continue;
          }
          this._resetState();
          throw new Error(
            `TTS synthesis failed: no audio after ${this.maxRetries} attempts`,
          );
        }
        break;
      } catch (e) {
        if (attempt < this.maxRetries - 1) {
          await this._sleep(delay * 1000);
          await this._reconnect();
          delay *= 2;
        } else {
          this._resetState();
          throw e;
        }
      }
    }

    this._resetState();

    if (this.stream) return this._callback!.getAudioChunks();
    const response = this._callback!.getAudioResponse(true);
    this._callback!.reset();
    return response;
  }

  private _resetState(): void {
    this._coldStartBuffer = '';
    this._coldStartDone = false;
    this._accumulatedText = '';
  }

  private _sleep(ms: number): Promise<void> {
    return new Promise((r) => setTimeout(r, ms));
  }
}
