/**
 * ChatModelBase abstract class — base for all LLM providers.
 * Port of agentscope.model._base
 */

import { Msg } from '../message/msg.js';
import { ChatResponse, StructuredResponse } from './response.js';
import type { ToolChoice } from '../types/tool.js';
import type { ChatUsage } from '../types/model.js';
import { FinishedReason } from '../types/model.js';

// ─── Logger stub ────────────────────────────────────────────

const logger = {
  warn: (msg: string, ...args: unknown[]) => {
    console.warn(`[island-agent] ${msg}`, ...args);
  },
};

// ─── Tool choice modes ──────────────────────────────────────

const TOOL_CHOICE_LITERAL_MODES = new Set(['auto', 'none', 'required']);

// ─── Credential interface ───────────────────────────────────

export interface Credential {
  apiKey: string;
  baseUrl?: string;
  organization?: string;
}

// ─── ChatModelBase ──────────────────────────────────────────

export abstract class ChatModelBase {
  credential: Credential;
  model: string;
  stream: boolean;
  maxRetries: number;
  retryDelay: number;
  contextSize: number;

  constructor(props: {
    credential: Credential;
    model: string;
    stream?: boolean;
    maxRetries?: number;
    retryDelay?: number;
    contextSize?: number;
  }) {
    this.credential = props.credential;
    this.model = props.model;
    this.stream = props.stream ?? true;
    this.maxRetries = props.maxRetries ?? 3;
    this.retryDelay = props.retryDelay ?? 1.0;
    this.contextSize = props.contextSize ?? 32768;
  }

  // ─── Retryable exceptions (override in subclasses) ─────────

  protected _getRetryableExceptions(): Array<new (...args: unknown[]) => Error> {
    return [];
  }

  // ─── Tool choice validation ───────────────────────────────

  protected _validateToolChoice(
    toolChoice: ToolChoice | undefined,
    tools: Record<string, unknown>[] | undefined,
  ): void {
    if (toolChoice === undefined) return;

    const mode = toolChoice.mode;
    const availableFunctions: string[] = [];
    for (const tool of tools ?? []) {
      const fn = tool['function'] as Record<string, unknown> | undefined;
      if (fn && typeof fn.name === 'string') {
        availableFunctions.push(fn.name);
      }
    }

    const toolNames = toolChoice.tools;
    if (toolNames !== undefined) {
      for (const name of toolNames) {
        if (!availableFunctions.includes(name)) {
          throw new Error(
            `Invalid tool name '${name}' in toolChoice.tools. ` +
            `Available tools: ${availableFunctions.join(', ')}`,
          );
        }
      }
    }

    if (!TOOL_CHOICE_LITERAL_MODES.has(mode)) {
      const validationScope = toolNames ?? availableFunctions;
      if (!validationScope.includes(mode)) {
        throw new Error(
          `Invalid tool name '${mode}' in toolChoice.mode. ` +
          (toolNames !== undefined
            ? `Available tools in toolChoice.tools: ${toolNames.join(', ')}`
            : `Available tools: ${availableFunctions.join(', ')}`),
        );
      }
    }
  }

  // ─── Main call method ─────────────────────────────────────

  /**
   * Call the model with retry logic.
   * Returns a ChatResponse for non-streaming, or an AsyncGenerator for streaming.
   */
  async call(
    messages: Msg[],
    tools?: Record<string, unknown>[],
    toolChoice?: ToolChoice,
    signal?: AbortSignal,
  ): Promise<ChatResponse | AsyncGenerator<ChatResponse, void, unknown>> {
    const retryable = this._getRetryableExceptions();
    let lastError: Error | null = null;

    for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
      try {
        const res = await this._callApi(
          this.model,
          messages,
          tools,
          toolChoice,
          signal,
        );

        // If non-streaming response
        if (res instanceof ChatResponse) {
          return res;
        }

        // If streaming — wrap with accumulator
        const accRes = new ChatResponse({
          isLast: true,
          finishedReason: FinishedReason.COMPLETED,
        });

        const stream = res;

        async function* _stream(): AsyncGenerator<ChatResponse, void, unknown> {
          let yieldAccRes = true;
          try {
            for await (const chunk of stream) {
              if (!chunk.isLast) {
                accRes.appendChatResponse(chunk);
                accRes.id = chunk.id;
                if (chunk.content.length === 0) continue;
              } else {
                yieldAccRes = false;
              }
              yield chunk;
            }
          } catch (err) {
            if (err instanceof Error && err.name === 'AbortError') {
              accRes.finishedReason = FinishedReason.INTERRUPTED;
              yieldAccRes = true;
            } else {
              throw err;
            }
          }

          if (yieldAccRes) {
            yield accRes;
          }
        }

        return _stream();
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') {
          return new ChatResponse({
            content: [],
            isLast: true,
            finishedReason: FinishedReason.INTERRUPTED,
          });
        }

        const isRetryable = retryable.some(
          (E) => err instanceof E,
        );
        if (!isRetryable) throw err;

        lastError = err as Error;
        if (attempt < this.maxRetries) {
          logger.warn(
            'Attempt %d failed for model %s: %s. Retrying in %.1fs...',
            attempt + 1,
            this.model,
            (err as Error).message,
            this.retryDelay,
          );
          await new Promise((r) => setTimeout(r, this.retryDelay * 1000));
        } else {
          logger.warn(
            'All %d attempt(s) failed for model %s.',
            this.maxRetries + 1,
            this.model,
          );
        }
      }
    }

    if (lastError) throw lastError;
    throw new Error(
      `Failed to call model ${this.model} after ${this.maxRetries + 1} retries.`,
    );
  }

  // ─── Abstract API call method ─────────────────────────────

  protected abstract _callApi(
    modelName: string,
    messages: Msg[],
    tools?: Record<string, unknown>[],
    toolChoice?: ToolChoice,
    signal?: AbortSignal,
  ): Promise<ChatResponse | AsyncGenerator<ChatResponse, void, unknown>>;

  // ─── Token counting ───────────────────────────────────────

  async countTokens(
    messages: Msg[],
    tools?: Record<string, unknown>[],
  ): Promise<number> {
    let cnt = 0;
    const accTexts: string[] = [];
    let dataBlocks = 0;

    for (const msg of messages) {
      for (const block of msg.content) {
        switch (block.type) {
          case 'text':
            accTexts.push((block as any).text);
            break;
          case 'thinking':
            accTexts.push((block as any).thinking);
            break;
          case 'hint': {
            const hint = (block as any).hint;
            if (typeof hint === 'string') {
              accTexts.push(hint);
            } else if (Array.isArray(hint)) {
              for (const item of hint) {
                if (item.type === 'text') accTexts.push(item.text);
                else if (item.type === 'data') dataBlocks++;
              }
            }
            break;
          }
          case 'tool_call':
            accTexts.push((block as any).input);
            break;
          case 'tool_result': {
            const output = (block as any).output;
            if (typeof output === 'string') {
              accTexts.push(output);
            } else if (Array.isArray(output)) {
              for (const item of output) {
                if (item.type === 'text') accTexts.push(item.text);
                else if (item.type === 'data') dataBlocks++;
              }
            }
            break;
          }
          case 'data':
            dataBlocks++;
            break;
        }
      }
    }

    if (tools) {
      accTexts.push(JSON.stringify(tools));
    }

    cnt += dataBlocks * 2000;
    const accText = accTexts.join('');
    cnt += Math.ceil(Buffer.byteLength(accText, 'utf-8') / 4);

    return cnt;
  }

  // ─── Structured output generation ─────────────────────────

  async generateStructuredOutput(
    messages: Msg[],
    structuredModel: Record<string, unknown> | object,
    signal?: AbortSignal,
  ): Promise<StructuredResponse> {
    if (messages.length === 0) {
      throw new Error(
        'The input messages cannot be empty for generateStructuredOutput.',
      );
    }

    const retryable = this._getRetryableExceptions();
    let lastError: Error | null = null;

    for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
      try {
        return await this._callApiWithStructuredOutput(
          this.model,
          messages,
          structuredModel,
          signal,
        );
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') throw err;

        const isRetryable = retryable.some(
          (E) => err instanceof E,
        );
        if (!isRetryable) throw err;

        lastError = err as Error;
        if (attempt < this.maxRetries) {
          logger.warn(
            'Attempt %d failed for model %s: %s. Retrying in %.1fs...',
            attempt + 1,
            this.model,
            (err as Error).message,
            this.retryDelay,
          );
          await new Promise((r) => setTimeout(r, this.retryDelay * 1000));
        } else {
          logger.warn(
            'All %d attempt(s) failed for model %s.',
            this.maxRetries + 1,
            this.model,
          );
        }
      }
    }

    if (lastError) throw lastError;
    throw new Error(
      `Failed to generate structured output after ${this.maxRetries + 1} retries.`,
    );
  }

  protected async _callApiWithStructuredOutput(
    modelName: string,
    messages: Msg[],
    structuredModel: Record<string, unknown> | object,
    signal?: AbortSignal,
  ): Promise<StructuredResponse> {
    // Default implementation: use tool_choice to force structured output
    const toolChoice: ToolChoice = { mode: 'required' };
    const result = await this._callApi(
      modelName,
      messages,
      [structuredModel as Record<string, unknown>],
      toolChoice,
      signal,
    );

    if (result instanceof ChatResponse) {
      const toolCalls = result.getToolCalls();
      if (toolCalls.length > 0) {
        try {
          const parsed = JSON.parse(toolCalls[0].input);
          return new StructuredResponse({
            content: parsed as Record<string, unknown>,
            usage: result.usage ?? undefined,
            finishedReason: result.finishedReason,
          });
        } catch {
          // Fall through to error
        }
      }
      throw new Error(
        'Failed to generate structured output: no tool call found in response.',
      );
    }

    // For streaming, consume the stream
    let usage: ChatUsage | null = null;
    let accInput = '';

    for await (const chunk of result) {
      if (chunk.usage) usage = chunk.usage;
      const tcs = chunk.getToolCalls();
      if (tcs.length > 0) accInput += tcs[0].input;
    }

    try {
      const parsed = JSON.parse(accInput);
      return new StructuredResponse({
        content: parsed as Record<string, unknown>,
        usage,
        finishedReason: FinishedReason.COMPLETED,
      });
    } catch {
      throw new Error('Failed to parse structured output from stream.');
    }
  }

  // ─── Format messages helper ──────────────────────────────

  /**
   * Get tool calls from the response. Override in subclasses.
   */
  private _getToolCallsFromResponse(_resp: unknown): any[] {
    return [];
  }
}



