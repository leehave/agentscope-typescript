 /**
  * AnthropicChatModel — chat model for Anthropic Claude API.
  *
  * Uses @anthropic-ai/sdk.
  *
  * Port of agentscope.model._anthropic._model
  */
 
 import Anthropic from '@anthropic-ai/sdk';
 
 import { ChatModelBase, type Credential } from './base.js';
 import { ChatResponse } from './response.js';
 import { AnthropicChatFormatter } from '../formatter/anthropic.js';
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
 
 // ─── Credential ─────────────────────────────────────────────
 
 export interface AnthropicCredential extends Credential {
   /** Optional custom base URL (e.g. for proxy). */
   baseUrl?: string;
 }
 
 // ─── Parameters ─────────────────────────────────────────────
 
 export interface AnthropicModelParameters {
   maxTokens?: number;
   temperature?: number;
   topP?: number;
   /** Whether to enable extended thinking. */
   thinkingEnabled?: boolean;
   /** Thinking budget in tokens (must be < maxTokens when set). */
   thinkingBudget?: number;
   maxTokensSeqs?: string[];
   stopSeqs?: string[];
 }
 
 // ─── Logger ─────────────────────────────────────────────────
 
 const logger = {
   warn: (msg: string, ...args: unknown[]) => {
     console.warn(`[island-agent] ${msg}`, ...args);
   },
 };
 
 // ─── AnthropicChatModel ─────────────────────────────────────
 
 export class AnthropicChatModel extends ChatModelBase {
   private _client: Anthropic;
   private _formatter: AnthropicChatFormatter;
   private _parameters: AnthropicModelParameters;
 
   constructor(props: {
     credential: AnthropicCredential;
     model: string;
     parameters?: AnthropicModelParameters;
     stream?: boolean;
     maxRetries?: number;
     retryDelay?: number;
     contextSize?: number;
     formatter?: AnthropicChatFormatter;
   }) {
     super(props);
     this._parameters = props.parameters ?? {};
     this._formatter = props.formatter ?? new AnthropicChatFormatter();
 
     this._client = new Anthropic({
       apiKey: props.credential.apiKey,
       baseURL: props.credential.baseUrl,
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
 
     const maxTokens = this._parameters.maxTokens ?? 8192;
 
     const kwargs: Record<string, unknown> = {
       model: modelName,
       max_tokens: maxTokens,
       stream: this.stream,
     };
 
     if (this._parameters.temperature !== undefined) {
       kwargs.temperature = this._parameters.temperature;
     }
     if (this._parameters.topP !== undefined) {
       kwargs.top_p = this._parameters.topP;
     }
     if (this._parameters.stopSeqs !== undefined) {
       kwargs.stop_sequences = this._parameters.stopSeqs;
     }
 
     // Extended thinking
     if (this._parameters.thinkingEnabled) {
       let budget = this._parameters.thinkingBudget ?? Math.floor(maxTokens / 2);
       let actualMaxTokens = maxTokens;
       if (budget >= actualMaxTokens) {
         actualMaxTokens = budget + 1024;
         kwargs.max_tokens = actualMaxTokens;
       }
       kwargs.thinking = {
         type: 'enabled',
         budget_tokens: budget,
       };
     }
 
     const [fmtTools, fmtToolChoice] = this._formatTools(tools, toolChoice);
     if (fmtTools !== undefined) {
       kwargs.tools = fmtTools;
     }
     if (fmtToolChoice !== undefined) {
       kwargs.tool_choice = fmtToolChoice;
     }
 
     // Extract system message (Anthropic places it at top level)
     const formatted = formattedMessages as any[];
     if (formatted.length > 0 && formatted[0].role === 'system') {
       kwargs.system = formatted[0].content;
       kwargs.messages = formatted.slice(1);
     } else {
       kwargs.messages = formatted;
     }
 
     const startTime = Date.now();
 
     if (this.stream) {
       const stream = this._client.messages.stream(
         kwargs as any,
         { signal },
       );
       return this._parseStreamResponse(startTime, stream);
     }
 
     const response = await this._client.messages.create(
       { ...kwargs, stream: false } as any,
       { signal },
     );
     return this._parseCompletionResponse(startTime, response as any);
   }
 
   // ─── Non-streaming parser ──────────────────────────────────
 
   private _parseCompletionResponse(
     startTime: number,
     response: any,
   ): ChatResponse {
     const contentBlocks: (TextBlock | ToolCallBlock | ThinkingBlock)[] = [];
 
     const respContent = response.content ?? [];
     for (const block of respContent) {
       if (block.type === 'thinking') {
         contentBlocks.push({
           type: 'thinking',
           thinking: block.thinking,
           id: generateId(),
           signature: block.signature ?? '',
         } as any);
       } else if (block.type === 'text') {
         contentBlocks.push({
           type: 'text',
           text: block.text,
           id: generateId(),
         });
       } else if (block.type === 'tool_use') {
         contentBlocks.push({
           type: 'tool_call',
           id: block.id,
           name: block.name,
           input: typeof block.input === 'object'
             ? JSON.stringify(block.input)
             : block.input ?? '',
           state: 'pending' as any,
           suggestedRules: [],
         });
       }
     }
 
     const elapsed = (Date.now() - startTime) / 1000;
     let usage: ChatUsage | null = null;
     if (response.usage) {
       const u = response.usage;
       usage = {
         inputTokens: u.input_tokens,
         outputTokens: u.output_tokens,
         extra: {
           time: elapsed,
           cache_creation_input_tokens: (u as any).cache_creation_input_tokens ?? 0,
           cache_input_tokens: (u as any).cache_read_input_tokens ?? 0,
         },
       };
     }
 
     return new ChatResponse({
       content: contentBlocks as any,
       isLast: true,
       id: response.id,
       usage,
       finishedReason: this._mapStopReason(response.stop_reason),
     });
   }
 
   // ─── Streaming parser ──────────────────────────────────────
 
   private async _parseStreamResponse(
     startTime: number,
     stream: any,
   ): Promise<AsyncGenerator<ChatResponse, void, unknown>> {
     async function* generate(): AsyncGenerator<ChatResponse, void, unknown> {
       let usage: ChatUsage | null = null;
       let responseId = generateId();
       const textId = generateId();
       const thinkingId = generateId();
       const toolCallMapping = new Map<number, { id: string; name: string }>();
       let stopReason: string | null = null;
 
       for await (const event of stream) {
         const deltaRes = new ChatResponse({
           content: [],
           isLast: false,
           id: responseId,
         });
 
         if (event.type === 'message_start') {
           const msg = event.message;
           responseId = msg.id ?? responseId;
           deltaRes.id = responseId;
 
           if (msg.usage) {
             const u = msg.usage;
             const elapsed = (Date.now() - startTime) / 1000;
             usage = {
               inputTokens: u.input_tokens,
               outputTokens: u.output_tokens ?? 0,
               extra: {
                 time: elapsed,
                 cache_creation_input_tokens: (u as any).cache_creation_input_tokens ?? 0,
                 cache_input_tokens: (u as any).cache_read_input_tokens ?? 0,
               },
             };
           }
 
         } else if (event.type === 'content_block_start') {
           const cb = event.content_block;
           if (cb.type === 'tool_use') {
             toolCallMapping.set(event.index, {
               id: cb.id,
               name: cb.name,
             });
             deltaRes.appendToolCall(cb.id, cb.name, '');
           }
 
         } else if (event.type === 'content_block_delta') {
           const delta = event.delta;
 
           if (delta.type === 'text_delta') {
             deltaRes.appendText(delta.text, textId);
           } else if (delta.type === 'thinking_delta') {
             deltaRes.appendThinking(delta.thinking, thinkingId);
           } else if (delta.type === 'signature_delta') {
             deltaRes.appendThinking('', thinkingId);
             // Store signature in the last thinking block
             const lastBlock = deltaRes.content[deltaRes.content.length - 1];
             if (lastBlock && lastBlock.type === 'thinking') {
               (lastBlock as any).signature = delta.signature;
             }
           } else if (delta.type === 'input_json_delta') {
             const mapping = toolCallMapping.get(event.index);
             if (mapping) {
               deltaRes.appendToolCall(
                 mapping.id,
                 mapping.name,
                 delta.partial_json ?? '',
               );
             }
           }
 
         } else if (event.type === 'message_delta') {
           if (event.usage && usage) {
             usage.outputTokens = event.usage.output_tokens;
           }
           stopReason = event.delta?.stop_reason ?? null;
         }
 
         if (deltaRes.content.length > 0) {
           deltaRes.usage = usage;
           yield deltaRes;
         }
       }
     }
 
     return generate();
   }
 
   // ─── Tool formatting ──────────────────────────────────────
 
   private _formatTools(
     tools?: Record<string, unknown>[],
     toolChoice?: ToolChoice,
   ): [Record<string, unknown>[] | undefined, Record<string, unknown> | undefined] {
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
 
     let anthropicTools: Record<string, unknown>[] | undefined;
     if (tools && tools.length > 0) {
       anthropicTools = tools.map((t) => {
         const fn = t.function as Record<string, unknown> | undefined;
         return {
           name: fn?.name ?? '',
           description: (fn?.description as string) ?? '',
           input_schema: fn?.parameters ?? { type: 'object', properties: {} },
         };
       });
     }
 
     let anthropicToolChoice: Record<string, unknown> | undefined;
     if (toolChoice) {
       const mode = toolChoice.mode;
       if (mode === 'auto' || mode === 'none') {
         anthropicToolChoice = { type: mode };
       } else if (mode === 'required') {
         anthropicToolChoice = { type: 'any' };
       } else {
         anthropicToolChoice = {
           type: 'tool',
           name: mode,
         };
       }
     }
 
     return [anthropicTools, anthropicToolChoice];
   }
 
   // ─── Helpers ──────────────────────────────────────────────
 
   private _mapStopReason(reason: string | null | undefined): FinishedReason {
     if (reason === 'end_turn' || reason === 'stop_sequence' || reason === 'max_tokens') {
       return FinishedReason.COMPLETED;
     }
     return FinishedReason.INTERRUPTED;
   }
 }
