 /**
  * XAIChatModel — OpenAI-compatible chat model for xAI API.
  *
  * The Python version uses `xai_sdk` (gRPC), but the TypeScript port
  * uses the OpenAI-compatible REST API at https://api.x.ai
  *
  * Uses XAIChatFormatter which outputs OpenAI-compatible message format.
  */
 
 import OpenAI from 'openai';
 import type {
   ChatCompletion,
   ChatCompletionChunk,
 } from 'openai/resources/chat/completions.js';
 
 import { ChatModelBase, type Credential } from './base.js';
 import { ChatResponse } from './response.js';
 import { XAIChatFormatter } from '../formatter/xai.js';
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
 const XAI_DEFAULT_BASE_URL = 'https://api.x.ai';
 
 // ─── Credential ─────────────────────────────────────────────
 
 export interface XAICredential extends Credential {
   /** Default: https://api.x.ai */
   baseUrl?: string;
 }
 
 // ─── Parameters ─────────────────────────────────────────────
 
 export interface XAIModelParameters {
   maxTokens?: number;
   temperature?: number;
   topP?: number;
   /** Whether to enable reasoning (extended thinking). */
   thinkingEnabled?: boolean;
   reasoningEffort?: 'low' | 'medium' | 'high';
 }
 
 // ─── Logger stub ────────────────────────────────────────────
 
 const logger = {
   warn: (msg: string, ...args: unknown[]) => {
     console.warn(`[island-agent] ${msg}`, ...args);
   },
 };
 
 // ─── XAIChatModel ───────────────────────────────────────────
 
 export class XAIChatModel extends ChatModelBase {
   private _client: OpenAI;
   private _formatter: XAIChatFormatter;
   private _parameters: XAIModelParameters;
 
   constructor(props: {
     credential: XAICredential;
     model: string;
     parameters?: XAIModelParameters;
     stream?: boolean;
     maxRetries?: number;
     retryDelay?: number;
     contextSize?: number;
     formatter?: XAIChatFormatter;
   }) {
     super(props);
     this._parameters = props.parameters ?? {};
     this._formatter = props.formatter ?? new XAIChatFormatter();
 
     this._client = new OpenAI({
       apiKey: props.credential.apiKey,
       baseURL: props.credential.baseUrl ?? XAI_DEFAULT_BASE_URL,
       maxRetries: 0,
     });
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
     if (
       this._parameters.thinkingEnabled &&
       this._parameters.reasoningEffort
     ) {
       kwargs.reasoning_effort = this._parameters.reasoningEffort;
     }
 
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
 
     if (this.stream) {
       const stream = await this._client.chat.completions.create(
         kwargs as any,
         { signal },
       );
       return this._parseStreamResponse(stream as any);
     }
 
     const response = await this._client.chat.completions.create(
       { ...kwargs, stream: false } as any,
       { signal },
     );
     return this._parseCompletionResponse(response as any);
   }
 
   // ─── Streaming parser ──────────────────────────────────────
 
   private async _parseStreamResponse(
     stream: AsyncIterable<ChatCompletionChunk>,
   ): Promise<AsyncGenerator<ChatResponse, void, unknown>> {
     async function* generate(): AsyncGenerator<ChatResponse, void, unknown> {
       let usage: ChatUsage | null = null;
       let responseId = generateId();
       const textId = generateId();
       const thinkingId = generateId();
       const toolCallMapping = new Map<number, { id: string; name: string }>();
 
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
 
         if (delta.reasoning_content) {
           deltaRes.appendThinking(delta.reasoning_content, thinkingId);
         }
 
         if (delta.content) {
           deltaRes.appendText(delta.content, textId);
         }
 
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
       for (const tc of choice.message.tool_calls ?? []) {
         contentBlocks.push({
           type: 'tool_call',
           id: tc.id,
           name: tc.function.name,
           input: tc.function.arguments,
         } as ToolCallBlock);
       }
     }
 
     let usage: ChatUsage | null = null;
     if (response.usage) {
       usage = {
         inputTokens: response.usage.prompt_tokens,
         outputTokens: response.usage.completion_tokens,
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
       return [tools, { type: 'function', function: { name: mode } }];
     }
     return [tools, mode];
   }
 }
