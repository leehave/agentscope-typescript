/**
 * DashScopeCosyVoiceTTSModel — CosyVoice WebSocket TTS implementation.
 *
 * Port of agentscope.tts._dashscope._cosyvoice_model.DashScopeCosyVoiceTTSModel
 *
 * The DashScope CosyVoice TTS uses a WebSocket-based synthesizer. In place
 * of the Python ``dashscope.audio.tts_v2`` SDK, this TypeScript version
 * wraps the WebSocket protocol directly via the ``ws`` library.
 *
 * TODO: Wire the actual DashScope WebSocket TTS API endpoint.
 *       Protocol: connect → send JSON config → send text → receive PCM audio.
 */

import { TTSModelBase } from '../base.js';
import { TTSResponse } from '../response.js';
import { createDataBlock } from '../../types/content-block.js';
import type { DashScopeCredential } from '../../credential/dashscope.js';
import {
  CosyVoiceCallback,
  SAMPLE_RATE,
  CHANNELS,
  BITS_PER_SAMPLE,
  MEDIA_TYPE,
} from './cosyvoice-utils.js';

// TODO: Determine the exact DashScope WebSocket TTS endpoint.
// Example: wss://dashscope.aliyuncs.com/api-ws/v1/inference/cosyvoice
function _buildWsUrl(_credential: DashScopeCredential, _model: string): string {
  const base = _credential.baseUrl.startsWith('https')
    ? _credential.baseUrl.replace('https', 'wss')
    : _credential.baseUrl;
  return `${base}/api-ws/v1/inference/${_model}`;
}

export class DashScopeCosyVoiceTTSModel extends TTSModelBase {
  type: 'dashscope_cosyvoice_tts' = 'dashscope_cosyvoice_tts';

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
    model = 'cosyvoice-v3-flash',
    parameters?: Record<string, unknown>,
    stream = true,
    coldStartLength?: number | null,
    coldStartWords?: number | null,
    maxRetries = 3,
    retryDelay = 5.0,
  ) {
    super(credential, model, parameters, stream);
    this.realtime = true;
    this.coldStartLength = coldStartLength ?? null;
    this.coldStartWords = coldStartWords ?? null;
    this.maxRetries = maxRetries;
    this.retryDelay = retryDelay;
  }

  async synthesize(
    text?: string,
  ): Promise<TTSResponse | AsyncGenerator<TTSResponse, void, unknown>> {
    if (this.realtime) {
      return this._synthesizeRealtime(text);
    }
    return this._synthesizeOnce(text);
  }

  private _synthesizeOnce(
    text?: string,
  ): TTSResponse | AsyncGenerator<TTSResponse, void, unknown> {
    if (!text) return new TTSResponse({ content: null });
    const callback = new CosyVoiceCallback();

    if (this.stream) {
      // Connect WebSocket and send text, callback gets chunks
      this._connectAndSend(text, callback);
      return callback.getAudioChunks();
    }

    // Non-streaming: connect, send text, wait for all audio, then return
    this._connectAndSend(text, callback);
    // In real usage, this would aggregate chunks
    return callback.getAudioResponse(true);
  }

  private _connectAndSend(
    text: string,
    _callback: CosyVoiceCallback,
  ): void {
    // TODO: Open WebSocket and send text via DashScope TTS protocol.
    // placeholders for structure.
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
      // TODO: Send session config (voice, model, format)
    });

    this._ws.on('message', (data: Buffer) => {
      // TODO: Parse DashScope WebSocket protocol
      //   - JSON responses: { type: "session.created" | "session.finished" }
      //   - Binary frames: PCM audio delta
      this._callback!.onData(data);
    });

    this._ws.on('close', () => {
      this._callback!.onClose();
    });

    this._ws.on('error', (err: Error) => {
      this._callback!.onError(err.message);
    });

    // Wait for connection
    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('WebSocket connect timeout')), 10_000);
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
    } catch {
      // ignore
    }
    this._ws = null;
    this._coldStartBuffer = '';
    this._coldStartDone = false;
  }

  private async _reconnect(): Promise<void> {
    try {
      this._ws?.close();
    } catch { /* ignore */ }
    this._connected = false;
    this._coldStartBuffer = '';
    this._coldStartDone = false;
    await this.connect();
  }

  async push(text: string): Promise<TTSResponse> {
    if (!this.realtime) return super.push(text);
    if (!this._connected) throw new Error('TTS model is not connected. Call connect() first.');
    if (!text) return new TTSResponse({ content: null });

    this._accumulatedText += text;

    let textToSend: string;
    if (this._coldStartDone) {
      textToSend = text;
    } else {
      this._coldStartBuffer += text;
      if (
        (this.coldStartLength != null && this._coldStartBuffer.length < this.coldStartLength) ||
        (this.coldStartWords != null && this._coldStartBuffer.split(/\s+/).length < this.coldStartWords)
      ) {
        return this._callback!.getAudioResponse(false);
      }
      textToSend = this._coldStartBuffer;
      this._coldStartBuffer = '';
      this._coldStartDone = true;
    }

    try {
      // TODO: Send text via DashScope WebSocket streaming API
      this._ws?.send(JSON.stringify({ type: 'text.delta', text: textToSend }));
    } catch {
      return new TTSResponse({ content: null });
    }

    return this._callback!.getAudioResponse(false);
  }

  private async _synthesizeRealtime(
    text?: string,
  ): Promise<TTSResponse | AsyncGenerator<TTSResponse, void, unknown>> {
    if (!this._connected) throw new Error('TTS model is not connected. Call connect() first.');

    if (text != null) this._accumulatedText += text;

    const unsent = this._coldStartBuffer + (text ?? '');
    this._coldStartBuffer = '';
    const fullText = this._accumulatedText;
    let delay = this.retryDelay;

    try {
      if (!fullText && !unsent) {
        if (this.stream) {
          async function* empty(): AsyncGenerator<TTSResponse, void, unknown> {
            yield new TTSResponse({ content: null });
          }
          return empty();
        }
        return new TTSResponse({ content: null });
      }

      for (let attempt = 0; attempt < this.maxRetries; attempt++) {
        try {
          if (unsent) {
            this._ws?.send(JSON.stringify({ type: 'text.delta', text: unsent }));
          }
          // Send finish signal
          this._ws?.send(JSON.stringify({ type: 'text.finish' }));

          const finished = await this._callback!.waitForFinish();
          if (!finished) {
            if (attempt < this.maxRetries - 1) {
              await this._sleep(delay);
              await this._reconnect();
              delay *= 2;
              continue;
            }
            throw new Error('CosyVoice TTS synthesis timed out');
          }

          if (fullText && !this._callback!.hasAudioData()) {
            if (attempt < this.maxRetries - 1) {
              await this._sleep(delay);
              await this._reconnect();
              delay *= 2;
              continue;
            }
            throw new Error(`CosyVoice TTS failed: no audio after ${this.maxRetries} attempts`);
          }
          break;
        } catch (e) {
          if (attempt < this.maxRetries - 1) {
            await this._sleep(delay);
            await this._reconnect();
            delay *= 2;
          } else {
            throw e;
          }
        }
      }

      if (this.stream) return this._callback!.getAudioChunks();
      const resp = this._callback!.getAudioResponse(true);
      this._callback!.reset();
      return resp;
    } finally {
      this._resetState();
    }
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
