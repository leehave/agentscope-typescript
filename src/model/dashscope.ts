/**
 * DashScopeChatModel — OpenAI-compatible chat model for Alibaba Cloud DashScope.
 *
 * Port of agentscope.model._dashscope._model
 *
 * Key differences from OpenAI:
 * - Uses DashScopeChatFormatter (supports images/video/audio)
 * - Default baseUrl: https://dashscope.aliyuncs.com/compatible-mode/v1
 * - Supports extra_body (enable_thinking, thinking_budget, top_k)
 * - Supports voice/audio output for omni-style models
 * - tool_choice "required" is downgraded to "auto" (DashScope limitation)
 * - cache_input_tokens from prompt_tokens_details.cached_tokens
 */

import OpenAI from 'openai';
import type {
  ChatCompletion,
  ChatCompletionChunk,
} from 'openai/resources/chat/completions.js';

import { ChatModelBase, type Credential } from './base.js';
import { ChatResponse } from './response.js';
import { DashScopeChatFormatter } from '../formatter/dashscope.js';
import { FinishedReason } from '../types/model.js';
import { Msg } from '../message/msg.js';
import type { ToolChoice } from '../types/tool.js';
import type { ChatUsage } from '../types/model.js';
import type {
  TextBlock,
  ToolCallBlock,
  ThinkingBlock,
} from '../types/content-block.js';
import { generateId } from '../utils/id.js';

// ─── Constants ──────────────────────────────────────────────

const TOOL_CHOICE_LITERAL_MODES = new Set(['auto', 'none', 'required']);
const DASHSCOPE_DEFAULT_BASE_URL =
  'https://dashscope.aliyuncs.com/compatible-mode/v1';

// ─── Credential ─────────────────────────────────────────────

export interface DashScopeCredential extends Credential {
  /** Default: https://dashscope.aliyuncs.com/compatible-mode/v1 */
  baseUrl?: string;
}

// ─── Parameters ─────────────────────────────────────────────

export interface DashScopeModelParameters {
  maxTokens?: number;
  temperature?: number;
  topP?: number;
  topK?: number;
  /** Whether to enable thinking mode (for QwQ reasoning models). */
  thinkingEnabled?: boolean;
  /** Thinking budget (token limit for reasoning). */
  thinkingBudget?: number;
  /** Parallel tool calls, default: true. */
  parallelToolCalls?: boolean;
  /**
   * Voice for audio output on omni-style models (e.g. qwen3.5-omni-plus).
   * Setting this implicitly asks the model to speak its response.
   */
  voice?: string;
}

// ─── Logger stub ────────────────────────────────────────────

const logger = {
  warn: (msg: string, ...args: unknown[]) => {
    console.warn(`[island-agent] ${msg}`, ...args);
  },
};

// ─── DashScopeChatModel ─────────────────────────────────────

export class DashScopeChatModel extends ChatModelBase {
  private _client: OpenAI;
  private _formatter: DashScopeChatFormatter;
  private _parameters: DashScopeModelParameters;
  private _clientKwargs: Record<string, unknown>;

  constructor(props: {
    credential: DashScopeCredential;
    model: string;
    parameters?: DashScopeModelParameters;
    stream?: boolean;
    maxRetries?: number;
    retryDelay?: number;
    contextSize?: number;
    formatter?: DashScopeChatFormatter;
    /** Extra kwargs forwarded to OpenAI client (e.g. timeout, default_headers). */
    clientKwargs?: Record<string, unknown>;
  }) {
    super(props);
    this._parameters = props.parameters ?? {};
    this._formatter = props.formatter ?? new DashScopeChatFormatter();
    this._clientKwargs = props.clientKwargs ?? {};

    this._client = new OpenAI({
      apiKey: props.credential.apiKey,
      baseURL: props.credential.baseUrl ?? DASHSCOPE_DEFAULT_BASE_URL,
      maxRetries: 0,
      ...this._clientKwargs,
    } as any);
  }

  protected _getRetryableExceptions(): Array<new (...args: unknown[]) => Error> {
    return [];
  }

  // ─── _callApi ──────────────────────────────────────────────

  protected async _callApi(
    modelName: string,
    messages: Msg[],
    tools?: Record<string, unknown>[],
    toolChoice?: ToolChoice,
    signal?: AbortSignal,
  ): Promise<ChatResponse | AsyncGenerator<ChatResponse, void, unknown>> {
    const formattedMessages = await this._formatter.format(messages);

    const kwargs: Record<string, unknown> = {
      model: modelName,
      messages: formattedMessages,
      stream: this.stream,
    };

    if (this._parameters.maxTokens !== undefined) {
      kwargs.max_tokens = this._parameters.maxTokens;
    }
    if (this._parameters.temperature !== undefined) {
      kwargs.temperature = this._parameters.temperature;
    }
    if (this._parameters.topP !== undefined) {
      kwargs.top_p = this._parameters.topP;
    }

    // Voice/audio output support
    if (this._parameters.voice) {
      (kwargs as any).audio = {
        voice: this._parameters.voice,
        format: 'pcm16',
      };
      (kwargs as any).modalities = ['text', 'audio'];
    }

    // Extra body for DashScope-specific params
    const extraBody: Record<string, unknown> = {};
    if (this._parameters.thinkingEnabled !== undefined) {
      extraBody.enable_thinking = this._parameters.thinkingEnabled;
    }
    if (this._parameters.thinkingBudget !== undefined) {
      extraBody.thinking_budget = this._parameters.thinkingBudget;
    }
    if (this._parameters.topK !== undefined) {
      extraBody.top_k = this._parameters.topK;
    }
    if (Object.keys(extraBody).length > 0) {
      (kwargs as any).extra_body = {
        ...((kwargs as any).extra_body ?? {}),
        ...extraBody,
      };
    }

    const [fmtTools, fmtToolChoice] = this._formatTools(tools, toolChoice);
    if (fmtTools !== undefined) {
      kwargs.tools = fmtTools;
      if (this._parameters.parallelToolCalls === false) {
        (kwargs as any).parallel_tool_calls = false;
      }
    }
    if (fmtToolChoice !== undefined) {
      kwargs.tool_choice = fmtToolChoice;
    }

    if (this.stream) {
      (kwargs as any).stream_options = { include_usage: true };
    }

    const startTime = Date.now();

    if (this.stream) {
      const stream = await this._client.chat.completions.create(
        kwargs as any,
        { signal },
      );
      return this._parseStreamResponse(startTime, stream as any);
    }

    const response = await this._client.chat.completions.create(
      { ...kwargs, stream: false } as any,
      { signal },
    );
    return this._parseCompletionResponse(startTime, response as any);
  }

  // ─── Streaming parser ──────────────────────────────────────

  private async _parseStreamResponse(
    startTime: number,
    stream: AsyncIterable<ChatCompletionChunk>,
  ): Promise<AsyncGenerator<ChatResponse, void, unknown>> {
    const self = this;

    async function* generate(): AsyncGenerator<ChatResponse, void, unknown> {
      let usage: ChatUsage | null = null;
      let responseId = generateId();
      const textId = generateId();
      const thinkingId = generateId();
      const audioId = generateId();
      let audioHeaderSent = false;
      const toolCallMapping = new Map<
        number,
        { id: string; name: string }
      >();

      for await (const chunk of stream) {
        const deltaRes = new ChatResponse({
          content: [],
          isLast: false,
          id: responseId,
        });

        if (chunk.id) {
          responseId = chunk.id;
          deltaRes.id = responseId;
        }

        if (chunk.usage) {
          const u = chunk.usage;
          const ptd = (u as any).prompt_tokens_details;
          const cacheRead =
            ptd && ptd.cached_tokens != null ? ptd.cached_tokens : 0;
          usage = {
            inputTokens: u.prompt_tokens,
            outputTokens: u.completion_tokens,
            extra: {
              cache_input_tokens: cacheRead,
            },
          };
        }

        if (!chunk.choices || chunk.choices.length === 0) {
          if (usage !== null) {
            deltaRes.usage = usage;
            yield deltaRes;
          }
          continue;
        }

        const choice = chunk.choices[0];
        const delta = choice.delta as any;

        // Thinking / reasoning_content
        if (delta.reasoning_content) {
          deltaRes.appendThinking(delta.reasoning_content, thinkingId);
        }

        // Text
        if (delta.content) {
          deltaRes.appendText(delta.content, textId);
        }

        // Tool calls
        if (delta.tool_calls) {
          for (const tc of delta.tool_calls) {
            const index = tc.index;
            const fn = tc.function;

            if (!toolCallMapping.has(index)) {
              toolCallMapping.set(index, {
                id: tc.id ?? generateId(),
                name: fn?.name ?? 'unknown',
              });
            }

            const mapping = toolCallMapping.get(index)!;
            deltaRes.appendToolCall(
              tc.id ?? mapping.id,
              fn?.name ?? mapping.name,
              fn?.arguments ?? '',
            );
          }
        }

        // Audio data (for omni streaming models)
        if (delta.audio) {
          const audioData: string =
            typeof delta.audio === 'object'
              ? delta.audio.data ?? ''
              : delta.audio ?? '';

          if (audioData) {
            const pcmBytes = Buffer.from(audioData, 'base64');
            if (!audioHeaderSent) {
              // Build WAV header for PCM16 audio
              const wavHeader = self._buildWavHeader(pcmBytes.length);
              const payload = Buffer.concat([wavHeader, pcmBytes]);
              audioHeaderSent = true;
              deltaRes.appendDataBlock(
                audioId,
                payload,
                'audio/wav',
              );
            } else {
              deltaRes.appendDataBlock(
                audioId,
                pcmBytes,
                'audio/wav',
              );
            }
          }
        }

        if (deltaRes.content.length > 0 || usage !== null) {
          deltaRes.usage = usage;
          yield deltaRes;
        }
      }
    }

    return generate();
  }

  // ─── Non-streaming parser ──────────────────────────────────

  private _parseCompletionResponse(
    startTime: number,
    response: ChatCompletion,
  ): ChatResponse {
    const contentBlocks: (
      TextBlock | ToolCallBlock | ThinkingBlock
    )[] = [];

    if (response.choices && response.choices.length > 0) {
      const choice = response.choices[0];
      const reasoning = (choice.message as any).reasoning_content;
      if (typeof reasoning === 'string' && reasoning) {
        contentBlocks.push({
          type: 'thinking',
          thinking: reasoning,
          id: generateId(),
        });
      }

      if (choice.message.content) {
        contentBlocks.push({
          type: 'text',
          text: choice.message.content,
          id: generateId(),
        });
      }

      if (choice.message.tool_calls) {
        for (const tc of choice.message.tool_calls) {
          contentBlocks.push({
            type: 'tool_call',
            id: tc.id,
            name: tc.function.name,
            input: tc.function.arguments,
          } as ToolCallBlock);
        }
      }
    }

    let usage: ChatUsage | null = null;
    if (response.usage) {
      const u = response.usage;
      const ptd = (u as any).prompt_tokens_details;
      const cacheRead =
        ptd && ptd.cached_tokens != null ? ptd.cached_tokens : 0;
      usage = {
        inputTokens: u.prompt_tokens,
        outputTokens: u.completion_tokens,
        extra: {
          cache_input_tokens: cacheRead,
        },
      };
    }

    return new ChatResponse({
      content: contentBlocks as any,
      isLast: true,
      id: response.id,
      usage,
      finishedReason: FinishedReason.COMPLETED,
    });
  }

  // ─── WAV header builder ────────────────────────────────────

  /**
   * Build a streaming WAV header for PCM16 audio data.
   * DashScope omni models deliver raw PCM16 chunks; each chunk needs
   * a WAV header for the browser to play it as streaming audio.
   */
  private _buildWavHeader(dataLength: number): Buffer {
    const sampleRate = 24000;
    const bitsPerSample = 16;
    const numChannels = 1;
    const byteRate = sampleRate * numChannels * (bitsPerSample / 8);
    const blockAlign = numChannels * (bitsPerSample / 8);
    const headerLength = 44;
    const fileSize = headerLength + dataLength - 8;

    const header = Buffer.alloc(44);
    // RIFF header
    header.write('RIFF', 0);
    header.writeUInt32LE(fileSize, 4);
    header.write('WAVE', 8);
    // fmt chunk
    header.write('fmt ', 12);
    header.writeUInt32LE(16, 16); // chunk size
    header.writeUInt16LE(1, 20); // PCM format
    header.writeUInt16LE(numChannels, 22);
    header.writeUInt32LE(sampleRate, 24);
    header.writeUInt32LE(byteRate, 28);
    header.writeUInt16LE(blockAlign, 32);
    header.writeUInt16LE(bitsPerSample, 34);
    // data chunk
    header.write('data', 36);
    header.writeUInt32LE(dataLength, 40);

    return header;
  }

  // ─── Tool formatting ───────────────────────────────────────

  private _formatTools(
    tools?: Record<string, unknown>[],
    toolChoice?: ToolChoice,
  ): [Record<string, unknown>[] | undefined, unknown] {
    if (toolChoice && tools) {
      this._validateToolChoice(toolChoice, tools);
      if (toolChoice.tools) {
        const allowed = new Set(toolChoice.tools);
        tools = tools.filter((t) => {
          const fn = t.function as Record<string, unknown> | undefined;
          return fn && typeof fn.name === 'string' && allowed.has(fn.name);
        });
      }
    }

    if (!toolChoice) return [tools, undefined];

    const mode = toolChoice.mode;

    if (!TOOL_CHOICE_LITERAL_MODES.has(mode)) {
      return [
        tools,
        { type: 'function', function: { name: mode } },
      ];
    }

    // DashScope does not support "required" — downgrade to "auto"
    if (mode === 'required') {
      logger.warn(
        "'required' tool_choice is not fully supported by DashScope API. Downgrading to 'auto'.",
      );
      return [tools, 'auto'];
    }

    return [tools, mode];
  }

  // ─── Structured output override ────────────────────────────

  /**
   * DashScope rejects tool_choice="required" when thinking mode is enabled.
   * Default to "auto" in that case.
   */
  protected async _callApiWithStructuredOutput(
    modelName: string,
    messages: Msg[],
    structuredModel: Record<string, unknown> | object,
    signal?: AbortSignal,
  ): Promise<import('./response.js').StructuredResponse> {
    const toolChoice: ToolChoice | undefined = this._parameters.thinkingEnabled
      ? ({ mode: 'auto' } as ToolChoice)
      : undefined;
    return super._callApiWithStructuredOutput(
      modelName,
      messages,
      structuredModel,
      signal,
    );
  }
}
