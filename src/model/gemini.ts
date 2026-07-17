 /**
  * GeminiChatModel — chat model for Google Gemini API.
  *
  * Uses @google/genai SDK.
  *
  * Port of agentscope.model._gemini._model
  */
 
 import { GoogleGenAI } from '@google/genai';
 import type { GenerateContentResponse } from '@google/genai';
 
 import { ChatModelBase, type Credential } from './base.js';
 import { ChatResponse } from './response.js';
 import { GeminiChatFormatter } from '../formatter/gemini.js';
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
 
 export interface GeminiCredential extends Credential {
   /** Vertex AI project ID (for Vertex AI usage). */
   project?: string;
   /** Vertex AI location. */
   location?: string;
 }
 
 // ─── Parameters ─────────────────────────────────────────────
 
 export interface GeminiModelParameters {
   maxTokens?: number;
   temperature?: number;
   topP?: number;
   /** Whether to enable thinking for Gemini models. */
   thinkingEnabled?: boolean;
   thinkingBudget?: number;
 }
 
 // ─── Logger ─────────────────────────────────────────────────
 
 const logger = {
   warn: (msg: string, ...args: unknown[]) => {
     console.warn(`[island-agent] ${msg}`, ...args);
   },
 };
 
 // ─── GeminiChatModel ────────────────────────────────────────
 
 export class GeminiChatModel extends ChatModelBase {
   private _client: GoogleGenAI;
   private _formatter: GeminiChatFormatter;
   private _parameters: GeminiModelParameters;
 
   constructor(props: {
     credential: GeminiCredential;
     model: string;
     parameters?: GeminiModelParameters;
     stream?: boolean;
     maxRetries?: number;
     retryDelay?: number;
     contextSize?: number;
     formatter?: GeminiChatFormatter;
   }) {
     super(props);
     this._parameters = props.parameters ?? {};
     this._formatter = props.formatter ?? new GeminiChatFormatter();
 
     this._client = new GoogleGenAI({
       apiKey: props.credential.apiKey,
      vertexai: !!props.credential.project,
     });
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
 
     const config: Record<string, unknown> = {};
 
     if (this._parameters.maxTokens !== undefined) {
       config.maxOutputTokens = this._parameters.maxTokens;
     }
     if (this._parameters.temperature !== undefined) {
       config.temperature = this._parameters.temperature;
     }
     if (this._parameters.topP !== undefined) {
       config.topP = this._parameters.topP;
     }
 
     if (this._parameters.thinkingEnabled) {
       config.thinkingConfig = {
         includeThoughts: true,
         thinkingBudget: this._parameters.thinkingBudget ?? 1024,
       };
     } else {
       config.thinkingConfig = {
         includeThoughts: false,
         thinkingBudget: 0,
       };
     }
 
     const [fmtTools] = this._formatTools(tools, toolChoice);
     if (fmtTools !== undefined) {
       config.tools = fmtTools;
     }
 
     const params: Record<string, unknown> = {
       model: modelName,
       contents: formattedMessages,
       config,
     };
 
     // Extract system instruction if first message is system role
     const formatted = formattedMessages as any[];
     if (formatted.length > 0 && formatted[0].role === 'user') {
       const first = formatted[0];
       if (Array.isArray(first.content) && first.content.length > 0) {
         const firstPart = first.content[0];
         if (typeof firstPart === 'object' && firstPart !== null && firstPart.type === 'text' && firstPart.text && (firstPart as any).is_system) {
           params.systemInstruction = {
             role: 'user',
             parts: [{ text: firstPart.text }],
           };
           formatted[0].content = first.content.slice(1);
           if (formatted[0].content.length === 0) {
             formatted.shift();
           }
         }
       }
     }
 
     const startTime = Date.now();
 
     if (this.stream) {
       const stream = await (this._client.models as any).generateContentStream(
         params,
       );
       return this._parseStreamResponse(startTime, stream, this._client);
     }
 
     const response = await (this._client.models as any).generateContent(
       params,
     );
     return this._parseCompletionResponse(startTime, response);
   }
 
   // ─── Streaming parser ──────────────────────────────────────
 
   private async _parseStreamResponse(
     startTime: number,
     stream: AsyncIterable<GenerateContentResponse>,
     _client: GoogleGenAI,
   ): Promise<AsyncGenerator<ChatResponse, void, unknown>> {
     async function* generate(): AsyncGenerator<ChatResponse, void, unknown> {
       let usage: ChatUsage | null = null;
       let responseId = generateId();
       const textId = generateId();
       const thinkingId = generateId();
       let finishedReason: FinishedReason = FinishedReason.COMPLETED;
 
       for await (const chunk of stream) {
         const deltaRes = new ChatResponse({
           content: [],
           isLast: false,
           id: responseId,
         });
 
         if ((chunk as any)?.response_id) {
           responseId = (chunk as any).response_id;
           deltaRes.id = responseId;
         }
 
         if (chunk.usageMetadata) {
           const um = chunk.usageMetadata;
           usage = {
             inputTokens: um.promptTokenCount ?? 0,
             outputTokens: um.candidatesTokenCount ?? 0,
           };
         }
 
         const candidate = chunk.candidates?.[0];
         if (!candidate) {
           if (usage !== null) {
             deltaRes.usage = usage;
             yield deltaRes;
           }
           continue;
         }
 
         const parts = candidate.content?.parts ?? [];
         for (const part of parts as any[]) {
           if (part.thought) {
             deltaRes.appendThinking(part.text ?? '', thinkingId);
           } else if (part.text) {
             deltaRes.appendText(part.text, textId);
           } else if (part.functionCall) {
             const fc = part.functionCall;
             const args = typeof fc.args === 'object'
               ? JSON.stringify(fc.args)
               : fc.args ?? '';
             deltaRes.appendToolCall(
               `${fc.name}_${responseId}`,
               fc.name,
               args,
             );
           }
         }
 
         if (candidate.finishReason) {
           const fr = String(candidate.finishReason);
           finishedReason = fr === 'STOP' || fr === 'MAX_TOKENS'
             ? FinishedReason.COMPLETED
             : FinishedReason.INTERRUPTED;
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
     response: GenerateContentResponse,
   ): ChatResponse {
     const contentBlocks: (TextBlock | ToolCallBlock | ThinkingBlock)[] = [];
     let finishedReason = FinishedReason.COMPLETED;
 
     const candidate = response.candidates?.[0];
     if (candidate) {
       const parts = candidate.content?.parts ?? [];
       for (const part of parts as any[]) {
         if (part.thought) {
           contentBlocks.push({
             type: 'thinking',
             thinking: part.text ?? '',
             id: generateId(),
           });
         } else if (part.text) {
           contentBlocks.push({
             type: 'text',
             text: part.text,
             id: generateId(),
           });
         } else if (part.functionCall) {
           const fc = part.functionCall;
           const args = typeof fc.args === 'object'
             ? JSON.stringify(fc.args)
             : fc.args ?? '';
           contentBlocks.push({
             type: 'tool_call',
             id: `${fc.name}_${generateId()}`,
             name: fc.name,
             input: args,
             state: 'pending' as any,
             suggestedRules: [],
           });
         }
       }
 
       if (candidate.finishReason) {
         const fr = String(candidate.finishReason);
         finishedReason = fr === 'STOP' || fr === 'MAX_TOKENS'
           ? FinishedReason.COMPLETED
           : FinishedReason.INTERRUPTED;
       }
     }
 
     let usage: ChatUsage | null = null;
     if (response.usageMetadata) {
       const um = response.usageMetadata;
       usage = {
         inputTokens: um.promptTokenCount ?? 0,
         outputTokens: um.candidatesTokenCount ?? 0,
       };
     }
 
     return new ChatResponse({
       content: contentBlocks as any,
       isLast: true,
       id: (response as any).response_id ?? generateId(),
       usage,
       finishedReason,
     });
   }
 
   // ─── Tool formatting ──────────────────────────────────────
 
   private _formatTools(
     tools?: Record<string, unknown>[],
     toolChoice?: ToolChoice,
   ): [Record<string, unknown>[] | undefined, undefined] {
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
 
     if (!tools || tools.length === 0) return [undefined, undefined];
 
     const geminiTools = tools.map((t) => {
       const fn = t.function as Record<string, unknown> | undefined;
       if (!fn) return t;
       return {
         functionDeclarations: [{
           name: fn.name,
           description: fn.description,
           parameters: fn.parameters,
         }],
       };
     });
 
     return [geminiTools, undefined];
   }
 
   // ─── Structured output ──────────────────────────────────────
 
   /**
    * Gemini supports structured output via response_mime_type application/json.
    */
   protected async _callApiWithStructuredOutput(
     modelName: string,
     messages: Msg[],
     structuredModel: Record<string, unknown> | object,
     signal?: AbortSignal,
   ): Promise<import('./response.js').StructuredResponse> {
     // Use the formatter to get Gemini-formatted messages
     const formattedMessages = await this._formatter.format(messages);
 
     const schema = (structuredModel as any).modelJsonSchema?.()
       ?? (structuredModel as any).properties
       ? structuredModel
       : { type: 'object', properties: structuredModel };
 
     const config: Record<string, unknown> = {
       responseMimeType: 'application/json',
       responseSchema: schema,
     };
 
     const params = {
       model: modelName,
       contents: formattedMessages,
       config,
     };
 
     const response = await (this._client.models as any).generateContent(
       params,
     );
 
     const text = response.candidates?.[0]?.content?.parts?.[0]?.text;
     if (text) {
       try {
         const parsed = JSON.parse(text) as Record<string, unknown>;
         let usage: ChatUsage | null = null;
         if (response.usageMetadata) {
           usage = {
             inputTokens: response.usageMetadata.promptTokenCount ?? 0,
             outputTokens: response.usageMetadata.candidatesTokenCount ?? 0,
           };
         }
         const { StructuredResponse } = require('./response.js');
         return new StructuredResponse({
           content: parsed,
           usage,
         });
       } catch {
         // fall through
       }
     }
 
     return super._callApiWithStructuredOutput(
       modelName,
       messages,
       structuredModel,
       signal,
     );
   }
 }
