 /**
  * OllamaChatModel — chat model for local Ollama API.
  *
  * Uses fetch() to call the Ollama REST API at /api/chat.
  *
  * Port of agentscope.model._ollama._model
  */
 
 import { ChatModelBase } from './base.js';
 import { ChatResponse } from './response.js';
 import { OllamaChatFormatter } from '../formatter/ollama.js';
 import { FinishedReason } from '../types/model.js';
 import { Msg } from '../message/msg.js';
 import type { ToolChoice } from '../types/tool.js';
 import type { ChatUsage } from '../types/model.js';
 import type { TextBlock, ToolCallBlock, ThinkingBlock } from '../types/content-block.js';
 import { generateId } from '../utils/id.js';
 
 // ─── Credential ─────────────────────────────────────────────
 
 export interface OllamaCredential {
   /** Ollama host URL, default: http://localhost:11434 */
   host?: string;
 }
 
 // ─── Parameters ─────────────────────────────────────────────
 
 export interface OllamaModelParameters {
   maxTokens?: number;
   temperature?: number;
   thinkingEnabled?: boolean;
 }
 
 // ─── Logger ─────────────────────────────────────────────────
 
 const logger = {
   warn: (msg: string, ...args: unknown[]) => {
     console.warn(`[island-agent] ${msg}`, ...args);
   },
 };
 
 // ─── OllamaChatModel ────────────────────────────────────────
 
 export class OllamaChatModel extends ChatModelBase {
   private _formatter: OllamaChatFormatter;
   private _parameters: OllamaModelParameters;
   private _host: string;
 
   constructor(props: {
     credential?: OllamaCredential;
     model: string;
     parameters?: OllamaModelParameters;
     stream?: boolean;
     maxRetries?: number;
     retryDelay?: number;
     contextSize?: number;
     formatter?: OllamaChatFormatter;
   }) {
     super(props as any);
     this._parameters = props.parameters ?? {};
     this._formatter = props.formatter ?? new OllamaChatFormatter();
     this._host = props.credential?.host ?? 'http://localhost:11434';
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
 
     const body: Record<string, unknown> = {
       model: modelName,
       messages: formattedMessages,
       stream: this.stream,
       think: this._parameters.thinkingEnabled ?? false,
     };
 
     const options: Record<string, unknown> = {};
     if (this._parameters.maxTokens !== undefined) {
       options.num_predict = this._parameters.maxTokens;
     }
     if (this._parameters.temperature !== undefined) {
       options.temperature = this._parameters.temperature;
     }
     if (Object.keys(options).length > 0) {
       body.options = options;
     }
 
     const [fmtTools] = this._formatTools(tools, toolChoice);
     if (fmtTools !== undefined) {
       body.tools = fmtTools;
     }
 
     const url = `${this._host}/api/chat`;
     const startTime = Date.now();
 
     if (this.stream) {
       const resp = await fetch(url, {
         method: 'POST',
         headers: { 'Content-Type': 'application/json' },
         body: JSON.stringify(body),
         signal,
       });
       if (!resp.ok) {
         throw new Error(
           `Ollama API error: ${resp.status} ${resp.statusText}`,
         );
       }
       return this._parseStreamResponse(startTime, resp.body!);
     }
 
     const resp = await fetch(url, {
       method: 'POST',
       headers: { 'Content-Type': 'application/json' },
       body: JSON.stringify({ ...body, stream: false }),
       signal,
     });
     if (!resp.ok) {
       throw new Error(
         `Ollama API error: ${resp.status} ${resp.statusText}`,
       );
     }
     const data = await resp.json();
     return this._parseCompletionResponse(startTime, data);
   }
 
   // ─── Ollama streaming parser ───────────────────────────────
 
   private async _parseStreamResponse(
     startTime: number,
     body: ReadableStream<Uint8Array>,
   ): Promise<AsyncGenerator<ChatResponse, void, unknown>> {
     const reader = body.getReader();
     const decoder = new TextDecoder();
     let buffer = '';
 
     const responseId = generateId();
     const textId = generateId();
     const thinkingId = generateId();
 
     async function* generate(): AsyncGenerator<ChatResponse, void, unknown> {
       try {
         while (true) {
           const { done, value } = await reader.read();
           if (done) break;
 
           buffer += decoder.decode(value, { stream: true });
           const lines = buffer.split('\n');
           buffer = lines.pop() ?? '';
 
           for (const line of lines) {
             const trimmed = line.trim();
             if (!trimmed) continue;
 
             let chunk: any;
             try {
               chunk = JSON.parse(trimmed);
             } catch {
               continue;
             }
 
             const deltaRes = new ChatResponse({
               content: [],
               isLast: false,
               id: responseId,
             });
 
             const msg = chunk.message ?? {};
 
             // Thinking
             const thinking = msg.thinking;
             if (thinking) {
               deltaRes.appendThinking(String(thinking), thinkingId);
             }
 
             // Text content
             if (msg.content) {
               deltaRes.appendText(msg.content, textId);
             }
 
             // Tool calls
             if (msg.tool_calls) {
               for (let i = 0; i < msg.tool_calls.length; i++) {
                 const tc = msg.tool_calls[i];
                 if (tc.function) {
                   const args = typeof tc.function.arguments === 'object'
                     ? JSON.stringify(tc.function.arguments)
                     : tc.function.arguments ?? '';
                   deltaRes.appendToolCall(
                     `${i}_${tc.function.name}`,
                     tc.function.name,
                     args,
                   );
                 }
               }
             }
 
             // Usage from final chunk
             if (chunk.done) {
               const elapsed = (Date.now() - startTime) / 1000;
               const usage: ChatUsage = {
                 inputTokens: chunk.prompt_eval_count ?? 0,
                 outputTokens: chunk.eval_count ?? 0,
                 extra: { time: elapsed },
               };
               deltaRes.usage = usage;
               deltaRes.isLast = true;
             }
 
             if (deltaRes.content.length > 0 || chunk.done) {
               yield deltaRes;
             }
           }
         }
       } finally {
         reader.releaseLock();
       }
     }
 
     return generate();
   }
 
   // ─── Non-streaming parser ──────────────────────────────────
 
   private _parseCompletionResponse(
     startTime: number,
     data: any,
   ): ChatResponse {
     const contentBlocks: (TextBlock | ToolCallBlock | ThinkingBlock)[] = [];
     const msg = data.message ?? {};
 
     const thinking = msg.thinking;
     if (thinking) {
       contentBlocks.push({
         type: 'thinking',
         thinking: String(thinking),
         id: generateId(),
       });
     }
 
     if (msg.content) {
       contentBlocks.push({
         type: 'text',
         text: msg.content,
         id: generateId(),
       });
     }
 
     if (msg.tool_calls) {
       for (let i = 0; i < msg.tool_calls.length; i++) {
         const tc = msg.tool_calls[i];
         if (tc.function) {
           const args = typeof tc.function.arguments === 'object'
             ? JSON.stringify(tc.function.arguments)
             : tc.function.arguments ?? '';
           contentBlocks.push({
             type: 'tool_call',
             id: `${i}_${tc.function.name}`,
             name: tc.function.name,
             input: args,
           } as ToolCallBlock);
         }
       }
     }
 
     const elapsed = (Date.now() - startTime) / 1000;
     const usage: ChatUsage | null =
       data.prompt_eval_count != null && data.eval_count != null
         ? {
             inputTokens: data.prompt_eval_count,
             outputTokens: data.eval_count,
             extra: { time: elapsed },
           }
         : null;
 
     return new ChatResponse({
       content: contentBlocks as any,
       isLast: true,
       id: data.id ?? generateId(),
       usage,
       finishedReason: FinishedReason.COMPLETED,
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
 
     if (toolChoice) {
       logger.warn(
         'Ollama tool_choice.mode ignored; tool_choice.tools still filters schemas.',
       );
     }
 
     return [tools, undefined];
   }
 }
