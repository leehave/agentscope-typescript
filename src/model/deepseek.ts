 /**
  * DeepSeekChatModel — OpenAI-compatible chat model for DeepSeek API.
  *
  * Port of agentscope.model._deepseek._model
  *
  * Key differences from OpenAI:
  * - Uses DeepSeekChatFormatter (pure text/plain, reasoning_content)
  * - Default baseUrl: https://api.deepseek.com
  * - Supports extra_body.thinking for DeepSeek's thinking mode
  * - cache_input_tokens from prompt_cache_hit_tokens
  */
 
 import OpenAI from 'openai';
 import type {
   ChatCompletion,
   ChatCompletionChunk,
   ChatCompletionTool,
 } from 'openai/resources/chat/completions.js';
 
 import { ChatModelBase, type Credential } from './base.js';
 import { ChatResponse } from './response.js';
 import { DeepSeekChatFormatter } from '../formatter/deepseek.js';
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
 const DEEPSEEK_DEFAULT_BASE_URL = 'https://api.deepseek.com';
 
 // ─── Credential ─────────────────────────────────────────────
 
 export interface DeepSeekCredential extends Credential {
   /** Default: https://api.deepseek.com */
   baseUrl?: string;
 }
 
 // ─── Parameters ─────────────────────────────────────────────
 
 export interface DeepSeekModelParameters {
   maxTokens?: number;
   temperature?: number;
   topP?: number;
   /** Whether to enable thinking mode for reasoning models (deepseek-r1). */
   thinkingEnabled?: boolean;
   reasoningEffort?: 'none' | 'low' | 'medium' | 'high';
 }
 
 // ─── Logger stub ────────────────────────────────────────────
 
 const logger = {
   warn: (msg: string, ...args: unknown[]) => {
     console.warn(`[island-agent] ${msg}`, ...args);
   },
 };
 
 // ─── DeepSeekChatModel ──────────────────────────────────────
 
 export class DeepSeekChatModel extends ChatModelBase {
   private _client: OpenAI;
   private _formatter: DeepSeekChatFormatter;
   private _parameters: DeepSeekModelParameters;
 
   constructor(props: {
     credential: DeepSeekCredential;
     model: string;
     parameters?: DeepSeekModelParameters;
     stream?: boolean;
     maxRetries?: number;
     retryDelay?: number;
     contextSize?: number;
     formatter?: DeepSeekChatFormatter;
   }) {
     super(props);
     this._parameters = props.parameters ?? {};
     this._formatter = props.formatter ?? new DeepSeekChatFormatter();
 
     this._client = new OpenAI({
       apiKey: props.credential.apiKey,
       baseURL: props.credential.baseUrl ?? DEEPSEEK_DEFAULT_BASE_URL,
       maxRetries: 0, // We handle retries ourselves
     });
   }
 
   // ─── Retryable exceptions ──────────────────────────────────
 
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
     if (this._parameters.reasoningEffort !== undefined) {
       kwargs.reasoning_effort = this._parameters.reasoningEffort;
     }
 
     const thinkingType = this._parameters.thinkingEnabled
       ? 'enabled'
       : 'disabled';
     (kwargs as any).extra_body = {
       ...((kwargs as any).extra_body ?? {}),
       thinking: { type: thinkingType },
     };
 
     const [fmtTools, fmtToolChoice] = this._formatTools(tools, toolChoice);
     if (fmtTools !== undefined) {
       kwargs.tools = fmtTools;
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
       // Index-based tool call id mapping for streaming deltas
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
           usage = {
             inputTokens: chunk.usage.prompt_tokens,
             outputTokens: chunk.usage.completion_tokens,
             extra: {
               cache_input_tokens:
                 (chunk.usage as any).prompt_cache_hit_tokens ?? 0,
             },
           };
         }
 
         if (!chunk.choices || chunk.choices.length === 0) {
           // DeepSeek emits a trailing usage-only chunk — forward it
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
       usage = {
         inputTokens: u.prompt_tokens,
         outputTokens: u.completion_tokens,
         extra: {
           cache_input_tokens: (u as any).prompt_cache_hit_tokens ?? 0,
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
 
     return [tools, mode];
   }
 
   // ─── Structured output override ────────────────────────────
 
   /**
    * DeepSeek rejects tool_choice="required" when thinking mode is enabled.
    * Default to "auto" in that case.
    */
   protected async _callApiWithStructuredOutput(
     modelName: string,
     messages: Msg[],
     structuredModel: Record<string, unknown> | object,
     signal?: AbortSignal,
   ): Promise<import('./response.js').StructuredResponse> {
     let toolChoice: ToolChoice | undefined;
     if (this._parameters.thinkingEnabled) {
       toolChoice = { mode: 'auto' };
     }
     return super._callApiWithStructuredOutput(
       modelName,
       messages,
       structuredModel,
       signal,
     );
   }
 }
