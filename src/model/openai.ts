/**
 * OpenAI Chat Completions model implementation.
 * Port of agentscope.model._openai_chat._model
 */

import OpenAI from 'openai';
import type { ChatCompletionMessageParam, ChatCompletionTool } from 'openai/resources/chat/completions';
import { ChatModelBase, type Credential } from './base.js';
import { ChatResponse } from './response.js';
import { Msg } from '../message/msg.js';
import type { ToolChoice } from '../types/tool.js';
import type { TextBlock, ToolCallBlock, ThinkingBlock, DataBlock } from '../types/content-block.js';
import { FinishedReason } from '../types/model.js';
import { generateId } from '../utils/id.js';
import { jsonLoadsWithRepair } from '../utils/json.js';
import { type Usage } from '../message/msg.js';

// ─── OpenAICredential ────────────────────────────────────────

export interface OpenAICredential extends Credential {
  organization?: string;
  project?: string;
}

// ─── OpenAIModelParameters ───────────────────────────────────

export interface OpenAIModelParameters {
  maxTokens?: number;
  thinkingEnabled?: boolean;
  reasoningEffort?: 'none' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh';
  temperature?: number;
  topP?: number;
  parallelToolCalls?: boolean;
  voice?: string;
}

// ─── OpenAIChatModel ─────────────────────────────────────────

export class OpenAIChatModel extends ChatModelBase {
  private _client: OpenAI;
  private _parameters: OpenAIModelParameters;
  private _extraBody: Record<string, unknown> | null;

  constructor(props: {
    credential: OpenAICredential;
    model: string;
    parameters?: OpenAIModelParameters;
    stream?: boolean;
    maxRetries?: number;
    retryDelay?: number;
    contextSize?: number;
    extraBody?: Record<string, unknown>;
  }) {
    super(props);
    this._parameters = props.parameters ?? {};
    this._extraBody = props.extraBody ?? null;

    this._client = new OpenAI({
      apiKey: props.credential.apiKey,
      baseURL: props.credential.baseUrl,
      organization: props.credential.organization,
      project: props.credential.project,
      maxRetries: 0, // We handle retries ourselves
    });
  }

  protected _getRetryableExceptions(): Array<new (...args: unknown[]) => Error> {
    return [
      // We check error status codes instead of class types
    ];
  }

  // ─── _callApi ─────────────────────────────────────────────

  protected async _callApi(
    modelName: string,
    messages: Msg[],
    tools?: Record<string, unknown>[],
    toolChoice?: ToolChoice,
    signal?: AbortSignal,
  ): Promise<ChatResponse | AsyncGenerator<ChatResponse, void, unknown>> {
    const formattedMessages = this._formatMessages(messages);

    const stream = this.stream;

    const apiTools = this._formatTools(tools);

    const body: OpenAI.ChatCompletionCreateParams = {
      model: modelName,
      messages: formattedMessages,
      stream,
    };

    if (this._parameters.maxTokens !== undefined) {
      body.max_tokens = this._parameters.maxTokens;
    }
    if (this._parameters.temperature !== undefined) {
      body.temperature = this._parameters.temperature;
    }
    if (this._parameters.topP !== undefined) {
      body.top_p = this._parameters.topP;
    }
    if (this._parameters.parallelToolCalls !== undefined) {
      body.parallel_tool_calls = this._parameters.parallelToolCalls;
    }
    if (apiTools !== undefined) {
      body.tools = apiTools;
    }
    if (toolChoice !== undefined) {
      body.tool_choice = this._formatToolChoice(toolChoice, apiTools);
    }

    // Reasoning effort (for o-series models)
    if (this._parameters.reasoningEffort) {
      (body as any).reasoning_effort = this._parameters.reasoningEffort;
    }
    if (this._parameters.voice) {
      (body as any).modalities = ['text', 'audio'];
      (body as any).audio = { voice: this._parameters.voice, format: 'wav' };
    }

    // Extra body fields
    if (this._extraBody) {
      Object.assign(body, this._extraBody);
    }

    if (stream) {
      return this._streamResponse(modelName, body, signal);
    }

    return this._nonStreamResponse(modelName, body, signal);
  }

  // ─── Non-streaming response ───────────────────────────────

  private async _nonStreamResponse(
    _modelName: string,
    body: OpenAI.ChatCompletionCreateParams,
    signal?: AbortSignal,
  ): Promise<ChatResponse> {
    const response = await this._client.chat.completions.create(
      { ...body, stream: false },
      { signal },
    );

    const choice = response.choices[0];
    const resp = new ChatResponse({
      isLast: true,
      finishedReason: this._mapFinishReason(choice.finish_reason),
    });

    if (choice.message.content) {
      resp.appendText(choice.message.content);
    }

    if ((choice.message as any).reasoning_content) {
      resp.appendThinking((choice.message as any).reasoning_content);
    }

    if (choice.message.tool_calls) {
      for (const tc of choice.message.tool_calls) {
        resp.appendToolCall(tc.id, tc.function.name, tc.function.arguments);
      }
    }

    if (response.usage) {
      resp.usage = {
        inputTokens: response.usage.prompt_tokens,
        outputTokens: response.usage.completion_tokens,
      };
    }

    return resp;
  }

  // ─── Streaming response ───────────────────────────────────

  private async _streamResponse(
    _modelName: string,
    body: OpenAI.ChatCompletionCreateParams,
    signal?: AbortSignal,
  ): Promise<AsyncGenerator<ChatResponse, void, unknown>> {
    const stream = await this._client.chat.completions.create(
      { ...body, stream: true },
      { signal },
    );

    const self = this;

    async function* generate(): AsyncGenerator<ChatResponse, void, unknown> {
      for await (const chunk of stream) {
        const choice = chunk.choices?.[0];
        if (!choice) {
          // Check for usage in the final chunk
          if (chunk.usage) {
            const resp = new ChatResponse({
              content: [],
              isLast: true,
              usage: {
                inputTokens: chunk.usage.prompt_tokens,
                outputTokens: chunk.usage.completion_tokens,
              },
              finishedReason: FinishedReason.COMPLETED,
            });
            yield resp;
          }
          continue;
        }

        const delta = choice.delta;
        const resp = new ChatResponse({
          isLast: choice.finish_reason !== null,
          finishedReason: self._mapFinishReason(choice.finish_reason),
        });

        if (delta.content) {
          resp.appendText(delta.content);
        }

        if ((delta as any).reasoning_content) {
          resp.appendThinking((delta as any).reasoning_content);
        }

        if (delta.tool_calls) {
          for (const tc of delta.tool_calls) {
            resp.appendToolCall(
              tc.id ?? generateId(),
              tc.function?.name ?? '',
              tc.function?.arguments ?? '',
            );
          }
        }

        if (chunk.usage) {
          resp.usage = {
            inputTokens: chunk.usage.prompt_tokens,
            outputTokens: chunk.usage.completion_tokens,
          };
        }

        yield resp;
      }
    }

    return generate();
  }

  // ─── Helpers ──────────────────────────────────────────────

  private _formatMessages(messages: Msg[]): ChatCompletionMessageParam[] {
    const result: ChatCompletionMessageParam[] = [];

    for (const msg of messages) {
      const role = msg.role as 'user' | 'assistant' | 'system';

      if (role === 'system') {
        const text = msg.getTextContent();
        result.push({ role: 'system', content: text ?? '' });
        continue;
      }

      if (role === 'assistant') {
        const parts: OpenAI.ChatCompletionAssistantMessageParam['content'] = [];
        const toolCalls: OpenAI.ChatCompletionMessageToolCall[] = [];

        for (const block of msg.content) {
          if (block.type === 'text') {
            parts.push({ type: 'text', text: (block as TextBlock).text });
          } else if (block.type === 'tool_call') {
            const tc = block as ToolCallBlock;
            toolCalls.push({
              id: tc.id,
              type: 'function',
              function: {
                name: tc.name,
                arguments: tc.input,
              },
            });
          }
        }

        const assistantMsg: OpenAI.ChatCompletionAssistantMessageParam = {
          role: 'assistant',
          content: parts.length > 0 ? parts : null,
        };
        if (toolCalls.length > 0) {
          assistantMsg.tool_calls = toolCalls;
        }

        result.push(assistantMsg);
        continue;
      }

      if (role === 'user') {
        const parts: OpenAI.ChatCompletionUserMessageParam['content'] = [];

        for (const block of msg.content) {
          if (block.type === 'text') {
            parts.push({ type: 'text', text: (block as TextBlock).text });
          } else if (block.type === 'data') {
            const db = block as DataBlock;
            if (db.source.type === 'base64') {
              parts.push({
                type: 'image_url',
                image_url: {
                  url: `data:${db.source.mediaType};base64,${db.source.data}`,
                },
              });
            } else if (db.source.type === 'url') {
              parts.push({
                type: 'image_url',
                image_url: { url: db.source.url },
              });
            }
          } else if (block.type === 'tool_result') {
            // Tool result blocks in user messages are treated as text
            const tr = block as any;
            const output = typeof tr.output === 'string' ? tr.output : JSON.stringify(tr.output);
            parts.push({ type: 'text', text: `[Tool Result: ${tr.name}]\n${output}` });
          } else if (block.type === 'hint') {
            const hb = block as any;
            const hintText = typeof hb.hint === 'string' ? hb.hint : JSON.stringify(hb.hint);
            parts.push({ type: 'text', text: hintText });
          }
        }

        result.push({ role: 'user', content: parts });
        continue;
      }

      // Fallback: add as text
      result.push({ role, content: msg.getTextContent() ?? '' });
    }

    return result;
  }

  private _formatTools(
    tools?: Record<string, unknown>[],
  ): ChatCompletionTool[] | undefined {
    if (!tools || tools.length === 0) return undefined;

    return tools.map((tool) => {
      // If the tool is already a valid tool definition
      if (tool.function && tool.type === 'function') {
        return tool as unknown as ChatCompletionTool;
      }
      // Otherwise, wrap it as a function tool
      return {
        type: 'function',
        function: tool as any,
      };
    });
  }

  private _formatToolChoice(
    toolChoice: ToolChoice,
    tools?: ChatCompletionTool[],
  ): OpenAI.ChatCompletionToolChoiceOption | undefined {
    const mode = toolChoice.mode;

    if (mode === 'auto') return 'auto';
    if (mode === 'none') return 'none';
    if (mode === 'required') return 'required';

    // Specific tool name
    return {
      type: 'function',
      function: { name: mode },
    };
  }

  private _mapFinishReason(
    reason: string | null | undefined,
  ): FinishedReason {
    if (reason === 'stop' || reason === 'length' || reason === null) {
      return FinishedReason.COMPLETED;
    }
    return FinishedReason.INTERRUPTED;
  }
}
