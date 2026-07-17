/**
 * Agent — the unified agent class in AgentScope.
 * Port of agentscope.agent._agent (2848 lines)
 *
 * Implements a ReAct (Reasoning-Acting) loop with:
 * - Middleware support via the Onion Pattern
 * - Permission engine for safe tool execution
 * - Context compression for long-running sessions
 * - Streaming event emission for real-time UI updates
 */

import { generateId } from '../utils/id.js';
import { jsonLoadsWithRepair } from '../utils/json.js';
import { MiddlewareBase } from '../middleware/base.js';

import { AgentState } from '../state/state.js';
import { ContextConfig, ReActConfig, ModelConfig } from './config.js';
import { ToolCallBatch } from './utils.js';

import {
  AgentEvent,
  EventType,
  ReplyEndReason,
  ReplyStartEvent,
  ReplyEndEvent,
  ModelCallStartEvent,
  ModelCallEndEvent,
  TextBlockStartEvent,
  TextBlockDeltaEvent,
  TextBlockEndEvent,
  ThinkingBlockStartEvent,
  ThinkingBlockDeltaEvent,
  ThinkingBlockEndEvent,
  DataBlockStartEvent,
  DataBlockDeltaEvent,
  DataBlockEndEvent,
  ToolCallStartEvent,
  ToolCallDeltaEvent,
  ToolCallEndEvent,
  ToolResultStartEvent,
  ToolResultTextDeltaEvent,
  ToolResultDataDeltaEvent,
  ToolResultEndEvent,
  ExceedMaxItersEvent,
  RequireUserConfirmEvent,
  RequireExternalExecutionEvent,
  UserConfirmResultEvent,
  UserInterruptEvent,
  ExternalExecutionResultEvent,
  ConfirmResult,
} from '../types/event.js';

import {
  replyStartEvent,
  replyEndEvent,
  modelCallStartEvent,
  modelCallEndEvent,
  textBlockStartEvent,
  textBlockDeltaEvent,
  textBlockEndEvent,
  thinkingBlockStartEvent,
  thinkingBlockDeltaEvent,
  thinkingBlockEndEvent,
  dataBlockStartEvent,
  dataBlockDeltaEvent,
  dataBlockEndEvent,
  toolCallStartEvent,
  toolCallDeltaEvent,
  toolCallEndEvent,
  toolResultStartEvent,
  toolResultTextDeltaEvent,
  toolResultDataDeltaEvent,
  toolResultEndEvent,
  exceedMaxItersEvent,
  requireUserConfirmEvent,
  requireExternalExecutionEvent,
} from '../event/event.js';

import {
  Msg,
  UserMsg,
  AssistantMsg,
  SystemMsg,
} from '../message/msg.js';

import {
  ContentBlock,
  TextBlock,
  ThinkingBlock,
  DataBlock,
  ToolCallBlock,
  ToolResultBlock,
  HintBlock,
  ToolCallState,
  ToolResultState,
} from '../types/content-block.js';

import { ChatResponse } from '../model/response.js';
import { ChatUsage, FinishedReason } from '../types/model.js';
import { ChatModelBase } from '../model/base.js';
import { Usage } from '../message/msg.js';

import { Toolkit, ToolChunk, ToolResponse, ToolChoice } from '../tool/index.js';
import type { ToolBase } from '../tool/base.js';

import { PermissionEngine, PermissionDecision, PermissionBehavior } from '../permission/index.js';
import type { Offloader } from '../workspace/index.js';

import { logger } from '../utils/logging.js';

// ─── ContentBlock type guard helpers ──────────────────────────

function isToolCallBlock(b: ContentBlock): b is ToolCallBlock {
  return b.type === 'tool_call';
}

function isToolResultBlock(b: ContentBlock): b is ToolResultBlock {
  return b.type === 'tool_result';
}

function isTextBlock(b: ContentBlock): b is TextBlock {
  return b.type === 'text';
}

function isThinkingBlock(b: ContentBlock): b is ThinkingBlock {
  return b.type === 'thinking';
}

function isDataBlock(b: ContentBlock): b is DataBlock {
  return b.type === 'data';
}

function isBase64AudioBlock(b: ContentBlock): boolean {
  return b.type === 'data' &&
    ((b as DataBlock).source as { type?: string })?.type === 'base64' &&
    (((b as DataBlock).source as { mediaType?: string })?.mediaType?.startsWith('audio/') ?? false);
}

// ─── Agent class ──────────────────────────────────────────────

/**
 * The unified agent class in AgentScope.
 *
 * Manages a conversation loop with model calls, tool execution,
 * permission checking, context compression, and middleware hooks.
 */
export class Agent {
  /** The agent identifier. */
  name: string;

  /** The system prompt (with potential middleware transformations). */
  private _systemPrompt: string;

  /** The chat model/LLM used for this agent. */
  model: ChatModelBase;

  /** The agent state. */
  state: AgentState;

  /** The model config (fallback, retries). */
  modelConfig: ModelConfig;

  /** The context config (compression thresholds). */
  contextConfig: ContextConfig;

  /** The ReAct config (iteration limits, interruption handling). */
  reactConfig: ReActConfig;

  /** The permission engine. */
  private _engine: PermissionEngine;

  /** The offloader for compressed contexts and tool results. */
  offloader: Offloader | null;

  /** The toolkit for tool registration and execution. */
  toolkit: Toolkit;

  // ── Middleware lists (filtered by hook) ─────────────────────
  private _replyMiddlewares: MiddlewareBase[];
  private _reasoningMiddlewares: MiddlewareBase[];
  private _actingMiddlewares: MiddlewareBase[];
  private _modelCallMiddlewares: MiddlewareBase[];
  private _systemPromptMiddlewares: MiddlewareBase[];
  private _compressContextMiddlewares: MiddlewareBase[];

  constructor(opts: {
    name: string;
    systemPrompt: string;
    model: ChatModelBase;
    toolkit?: Toolkit;
    middlewares?: MiddlewareBase[];
    state?: AgentState;
    offloader?: Offloader | null;
    modelConfig?: ModelConfig;
    contextConfig?: ContextConfig;
    reactConfig?: ReActConfig;
  }) {
    this.name = opts.name;
    this._systemPrompt = opts.systemPrompt;
    this.model = opts.model;
    this.state = opts.state ?? new AgentState();
    this.modelConfig = opts.modelConfig ?? new ModelConfig();
    this.contextConfig = opts.contextConfig
      ? Object.assign(new ContextConfig(), opts.contextConfig)
      : new ContextConfig();
    this.reactConfig = opts.reactConfig ?? new ReActConfig();
    this._engine = new PermissionEngine(this.state.permissionContext);
    this.offloader = opts.offloader ?? null;
    this.toolkit = opts.toolkit ?? new Toolkit();

    // Filter middlewares by implemented hooks
    const mws = opts.middlewares ?? [];
    this._replyMiddlewares = mws.filter(m => m.isImplemented('onReply'));
    this._reasoningMiddlewares = mws.filter(m => m.isImplemented('onReasoning'));
    this._actingMiddlewares = mws.filter(m => m.isImplemented('onActing'));
    this._modelCallMiddlewares = mws.filter(m => m.isImplemented('onModelCall'));
    this._systemPromptMiddlewares = mws.filter(m => m.isImplemented('onSystemPrompt'));
   this._compressContextMiddlewares = mws.filter(m => m.isImplemented('onCompressContext'));
 }

  // ── Public API ─────────────────────────────────────────

  /**
   * Stream the reply as agent events.
   */
  async *replyStream(
    inputs: Msg | Msg[] | UserConfirmResultEvent | UserInterruptEvent | ExternalExecutionResultEvent | null = null,
  ): AsyncGenerator<AgentEvent | Msg, void, undefined> {
    for await (const chunk of this._reply(inputs)) {
      yield chunk as AgentEvent | Msg;
   }
 }

  // ── _reasoning (middleware chain) ──────────────────────

  private async *_reasoning(
    toolChoice: ToolChoice | null = null,
  ): AsyncGenerator<
    ModelCallStartEvent | TextBlockStartEvent | TextBlockDeltaEvent |
    TextBlockEndEvent | ToolCallStartEvent | ToolCallDeltaEvent |
    ToolCallEndEvent | ThinkingBlockStartEvent | ThinkingBlockDeltaEvent |
    ThinkingBlockEndEvent | DataBlockStartEvent | DataBlockDeltaEvent |
    DataBlockEndEvent | ModelCallEndEvent | Msg,
    void, undefined
  > {
    if (this._reasoningMiddlewares.length === 0) {
      yield* this._reasoningImpl(toolChoice);
    } else {
      const self = this;
      async function* executeChain(
        index = 0,
        tc: ToolChoice | null = toolChoice,
      ): AsyncGenerator<any, void, undefined> {
        if (index >= self._reasoningMiddlewares.length) {
          yield* self._reasoningImpl(tc);
        } else {
          const mw = self._reasoningMiddlewares[index];
          const inputKwargs: Record<string, unknown> = { toolChoice: tc };

          async function* nextHandler(...args: unknown[]): AsyncGenerator<any, void, undefined> {
            yield* executeChain(index + 1, args[0] as ToolChoice | null);
          }

          yield* mw.onReasoning(self as unknown as any, inputKwargs, nextHandler as unknown as any) as AsyncGenerator;
        }
      }
      yield* executeChain();
    }
  }

  // ── _reasoningImpl ────────────────────────────────────

  private async *_reasoningImpl(
    toolChoice: ToolChoice | null = null,
  ): AsyncGenerator<
    ModelCallStartEvent | TextBlockStartEvent | TextBlockDeltaEvent |
    TextBlockEndEvent | ToolCallStartEvent | ToolCallDeltaEvent |
    ToolCallEndEvent | ThinkingBlockStartEvent | ThinkingBlockDeltaEvent |
    ThinkingBlockEndEvent | DataBlockStartEvent | DataBlockDeltaEvent |
    DataBlockEndEvent | ModelCallEndEvent | Msg,
    void, undefined
  > {
    yield modelCallStartEvent({
      replyId: this.state.replyId,
      modelName: this.model.model,
    });

    const kwargs = await this._prepareModelInput();
    const res = await this._callModel(kwargs.messages, kwargs.tools, toolChoice);

    const blockIds: Record<string, any> = {
      text: null,
      thinking: null,
      tools: [] as string[],
      data: [] as string[],
    };
    let completedResponse: ChatResponse | null = null;

    // Check if streaming
    if (typeof (res as any)[Symbol.asyncIterator] === 'function') {
      const stream = res as AsyncGenerator<ChatResponse, void, unknown>;
      let accText = '';
      for await (const chunk of stream) {
        yield* this._convertChatResponseToEvent(blockIds, chunk);
        // Accumulate text content across streaming deltas
        for (const block of chunk.content) {
          if (block.type === 'text') {
            accText += (block as TextBlock).text;
          }
        }
        if (chunk.isLast) {
          // Replace text blocks with accumulated text for save/msg
          const accBlocks = chunk.content.filter((b: any) => b.type !== 'text');
          if (accText) {
            accBlocks.unshift({ type: 'text', text: accText, id: generateId() });
          }
          completedResponse = new ChatResponse({
            content: accBlocks,
            finishedReason: chunk.finishedReason,
            usage: chunk.usage,
          });
        }
      }
    } else {
      completedResponse = res as ChatResponse;
      yield* this._convertChatResponseToEvent(blockIds, completedResponse);
    }

    // Close remaining blocks
    if (blockIds.text !== null) {
      yield textBlockEndEvent({ replyId: this.state.replyId, blockId: blockIds.text });
    }
    if (blockIds.thinking !== null) {
      yield thinkingBlockEndEvent({ replyId: this.state.replyId, blockId: blockIds.thinking });
    }
    for (const toolId of blockIds.tools as string[]) {
      yield toolCallEndEvent({ replyId: this.state.replyId, toolCallId: toolId });
    }
    for (const dataId of blockIds.data as string[]) {
      yield dataBlockEndEvent({ replyId: this.state.replyId, blockId: dataId });
    }

    if (completedResponse === null) {
      throw new Error('Model returned an empty streaming response.');
    }

    yield modelCallEndEvent({
      replyId: this.state.replyId,
      inputTokens: completedResponse.usage?.inputTokens ?? 0,
      outputTokens: completedResponse.usage?.outputTokens ?? 0,
      finishedReason: completedResponse.finishedReason,
    });

    this._saveToContext(completedResponse.content, completedResponse.usage);

    // If no tool call, return final message
    if (
      completedResponse.finishedReason !== FinishedReason.INTERRUPTED &&
      !completedResponse.content.some((b: any) => b.type === 'tool_call')
    ) {
      // Only yield final message if there is meaningful content
      if (completedResponse.content.length > 0) {
        const lastCtx = this._getLastMsg();
        const finalUsage = lastCtx?.usage ?? null;
        yield AssistantMsg(this.name, completedResponse.content, {
          usage: finalUsage === null ? undefined : {
            inputTokens: (finalUsage as any).inputTokens,
            outputTokens: (finalUsage as any).outputTokens,
          },
        });
      }
    }
  }

  // ── _checkIncomingEvent ────────────────────────────────

  private async _checkIncomingEvent(
    event: UserConfirmResultEvent | ExternalExecutionResultEvent | null,
  ): Promise<boolean> {
    const awaitingConfirmations: string[] = [];
    const awaitingExternal: string[] = [];

    const lastMsg = this._getLastMsg();
    if (lastMsg) {
      const toolResultIds = new Set(
        lastMsg.content.filter((b: any) => b.type === 'tool_result').map((b: any) => b.id),
      );

      for (const block of lastMsg.content) {
        if (block.type === 'tool_call') {
          const tc = block as ToolCallBlock;
          if (tc.state === ToolCallState.ASKING) {
            awaitingConfirmations.push(tc.id);
          } else if (tc.state === ToolCallState.SUBMITTED && !toolResultIds.has(tc.id)) {
            awaitingExternal.push(tc.id);
          }
        }
      }
    }

    if (event === null && (awaitingConfirmations.length > 0 || awaitingExternal.length > 0)) {
      throw new Error(
        `Agent is waiting for ${awaitingConfirmations.length} confirmations and ` +
        `${awaitingExternal.length} external results, but received no event.`,
      );
    }

    if (event?.type === EventType.USER_CONFIRM_RESULT) {
      if (awaitingConfirmations.length === 0) {
        throw new Error(`Agent is not waiting for confirmation, but received UserConfirmResultEvent.`);
      }
      const eventIds = new Set(event.confirmResults.map((r: any) => r.toolCall.id));
      const extraIds = [...eventIds].filter((id) => !awaitingConfirmations.includes(id));
      if (extraIds.length > 0) {
        throw new Error(`Extra tool call ids in UserConfirmResultEvent: ${extraIds.join(', ')}`);
      }
    }

    if (event?.type === EventType.EXTERNAL_EXECUTION_RESULT) {
      if (awaitingExternal.length === 0) {
        throw new Error(`Agent is not waiting for external execution, but received event.`);
      }
      const eventIds = new Set(event.executionResults.map((r: any) => r.id));
      const extraIds = [...eventIds].filter((id) => !awaitingExternal.includes(id));
      if (extraIds.length > 0) {
        throw new Error(`Extra tool call ids in ExternalExecutionResultEvent: ${extraIds.join(', ')}`);
      }
    }

    return event !== null;
  }

  // ── _handleIncomingEvent ────────────────────────────────

  private async *_handleIncomingEvent(
    event: UserConfirmResultEvent | ExternalExecutionResultEvent | null,
  ): AsyncGenerator<
    ToolResultStartEvent | ToolResultTextDeltaEvent | ToolResultDataDeltaEvent | ToolResultEndEvent,
    void, undefined
  > {
    if (event === null || this.state.context.length === 0) return;

    if (event?.type === EventType.USER_CONFIRM_RESULT) {
      const confirmedCalls = new Map(
        event.confirmResults.map((r: any) => [r.toolCall.id, r]),
      );

      const lastMsg = this.state.context[this.state.context.length - 1];
      for (const block of lastMsg.content) {
        if (block.type !== 'tool_call') continue;
        const tc = block as ToolCallBlock;
        const confirmation = confirmedCalls.get(tc.id);
        if (!confirmation) continue;

        if (confirmation.confirmed) {
          this._updateToolCallState(tc.id, ToolCallState.ALLOWED);
          tc.name = confirmation.toolCall.name;
          tc.input = confirmation.toolCall.input;
          if (confirmation.rules) {
            for (const rule of confirmation.rules) {
              (this as any)._engine.addRule(rule);
            }
          }
        } else {
          yield* this._handleErrorToolCall(
            tc,
            `<system-reminder>The execution of tool "${tc.name}" is denied by user!</system-reminder>`,
            ToolResultState.DENIED,
          );
        }
        confirmedCalls.delete(tc.id);
      }

    } else if (event?.type === EventType.EXTERNAL_EXECUTION_RESULT) {
      for (const toolResult of event.executionResults) {
        yield* this._convertToolChunkToEvent(toolResult.id, (toolResult as ToolResultBlock).output);
        yield toolResultEndEvent({
          replyId: this.state.replyId,
          toolCallId: toolResult.id,
          state: (toolResult as ToolResultBlock).state as unknown as ToolResultState,
        });
        this._saveToContext([toolResult]);
        this._updateToolCallState(toolResult.id, ToolCallState.FINISHED);
      }
    }
  }

  // ── _handleIncomingMessages 
  private async _handleIncomingMessages(
    msgs: Msg | Msg[] | null,
  ): Promise<void> {
    if (!msgs) return;
    const copiedMsgs = Array.isArray(msgs) ? [...msgs] : [msgs];
    for (const msg of copiedMsgs) {
      if (
        !(msg instanceof Msg) ||
        msg.role === 'system' ||
        msg.hasContentBlocks(['tool_call', 'tool_result', 'thinking'])
      ) {
        throw new Error(
          `Invalid message in input: role must be 'user' or 'assistant', ` +
          `no tool_call/tool_result/thinking blocks allowed.`,
        );
      }
      this.state.context.push(msg);
    }
  }

  /**
   * Reply to the given inputs, consuming all streamed events.
   */
  async reply(
    inputs: Msg | Msg[] | UserConfirmResultEvent | UserInterruptEvent | ExternalExecutionResultEvent | null = null,
  ): Promise<Msg> {
    let finalMsg: Msg | null = null;
    for await (const evtOrMsg of this._reply(inputs)) {
      if (evtOrMsg instanceof Msg) {
        finalMsg = evtOrMsg;
      }
    }
    if (finalMsg === null) {
      throw new Error('Agent did not produce a final message.');
    }
    return finalMsg;
  }

  /**
   * Receive external observation message(s) and save them into context.
   */
  async observe(msgs: Msg | Msg[] | null = null): Promise<void> {
    await this._handleIncomingMessages(msgs);
  }

  /**
   * Compress the agent's context if the token count exceeds the threshold.
   */
  async compressContext(
    contextConfig: ContextConfig | null = null,
    instructions: HintBlock | null = null,
  ): Promise<void> {
    if (this._compressContextMiddlewares.length === 0) {
      await this._compressContextImpl(contextConfig, instructions);
    } else {
      const self = this;
      const ctxCfg = contextConfig;
      const instr = instructions;

      async function executeChain(
        index = 0,
        cfg: ContextConfig | null = ctxCfg,
        ins: HintBlock | null = instr,
      ): Promise<void> {
        if (index >= self._compressContextMiddlewares.length) {
          await self._compressContextImpl(cfg, ins);
        } else {
          const mw = self._compressContextMiddlewares[index];

          async function nextHandler(...args: unknown[]): Promise<void> {
            await executeChain(index + 1, args[0] as ContextConfig | null, args[1] as HintBlock | null);
          }

          await mw.onCompressContext(
            self as unknown as any,
            { contextConfig: cfg, instructions: ins },
            nextHandler as unknown as any,
          );
        }
      }

      await executeChain();
    }
  }

  // ── _compressContextImpl ───────────────────────────────

  private async _compressContextImpl(
    contextConfig: ContextConfig | null = null,
    instructions: HintBlock | null = null,
  ): Promise<void> {
    const cfg = contextConfig ?? this.contextConfig;
    const kwargs = await this._prepareModelInput();
    const estimatedTokens = await this.model.countTokens(kwargs.messages, kwargs.tools);
    const threshold = cfg.triggerRatio * this.model.contextSize;
    if (estimatedTokens < threshold) return;

    logger.info(
      `[AGENT ${this.name}]: Current token count ${Math.round(estimatedTokens)} exceeds ` +
      `the threshold ${Math.round(threshold)}, activating compression.`,
    );

    if (this.state.context.length === 0) {
      const suffix = this.state.summary ? 'and the compression summary ' : '';
      throw new Error(
        `The system prompt ${suffix}exceed(s) the compression threshold ` +
        `(${threshold} tokens), cannot be compressed.`,
      );
    }

    const tools = kwargs.tools ?? [];
    let [msgsToCompress, msgsToReserve] = await this._splitContextForCompression(
      cfg.reserveRatio * this.model.contextSize, tools,
    );

    if (msgsToCompress.length === 0) {
      logger.warn(
        `The reserve ratio ${cfg.reserveRatio} is too large. Lowering to 0 as fallback.`,
      );
      [msgsToCompress, msgsToReserve] = await this._splitContextForCompression(0, tools);
    }

    const msgsSystem: Msg[] = [SystemMsg('system', await this._getSystemPrompt())];
    if (this.state.summary) {
      msgsSystem.push(UserMsg('user', this.state.summary));
    }
    const instructionMsgs: Msg[] = instructions !== null
      ? [AssistantMsg(this.name, [instructions])]
      : [];

    const messages = [...msgsSystem, ...msgsToCompress, ...instructionMsgs, UserMsg('user', cfg.compressionPrompt)];
    const compressionToolSchema = [{
      type: 'function',
      function: { name: 'generate_structured_output', description: 'Structured output.', parameters: cfg.summarySchema },
    }];

    let contextOverflow = false;
    if ((await this.model.countTokens(messages, compressionToolSchema)) > this.model.contextSize) {
      logger.warn('Context exceeds model length, compression may fail.');
      contextOverflow = true;
    }

    let res: any;
    try {
      res = await this.model.generateStructuredOutput(messages, cfg.summarySchema);
    } catch (e) {
      if (contextOverflow) {
        logger.warn('Failed to compress, removing oldest context.');
        res = await this.model.generateStructuredOutput(
          [...msgsSystem, ...msgsToCompress.slice(-1), ...instructionMsgs, UserMsg('user', cfg.compressionPrompt)],
          cfg.summarySchema,
        );
      } else {
        throw e;
      }
    }

    if (res.finishedReason === FinishedReason.INTERRUPTED) {
      logger.warn('Compression interrupted, skipping.');
      return;
    }

    let newSummary = cfg.summaryTemplate;
    for (const [key, value] of Object.entries(res.content)) {
      newSummary = newSummary.replace(`{${key}}`, String(value));
    }

    if (this.offloader) {
      const path = await (this.offloader as any).offloadContext(this.state.sessionId, msgsToCompress);
      newSummary += `\n<system-reminder>Offloaded to '${path}'.</system-reminder>`;
    }

    await this._clearUnreservedReadCache(msgsToReserve);
    this.state.summary = newSummary;
    this.state.context = msgsToReserve;
   logger.info(`[AGENT ${this.name}]: Compression finished.`);
 }

  // ── _reply (middleware chain) ──────────────────────────

  private async *_reply(
    inputs: Msg | Msg[] | UserConfirmResultEvent | UserInterruptEvent | ExternalExecutionResultEvent | null = null,
  ): AsyncGenerator<AgentEvent | Msg, void, undefined> {
    if (this._replyMiddlewares.length === 0) {
      yield* this._replyImpl(inputs);
    } else {
      const self = this;
      async function* executeChain(
        index = 0,
        chainInputs: typeof inputs = inputs,
      ): AsyncGenerator<AgentEvent | Msg, void, undefined> {
        if (index >= self._replyMiddlewares.length) {
          yield* self._replyImpl(chainInputs);
        } else {
          const mw = self._replyMiddlewares[index];
          const inputKwargs: Record<string, unknown> = { inputs: chainInputs };

          async function* nextHandler(...args: unknown[]): AsyncGenerator<AgentEvent | Msg, void, undefined> {
            yield* executeChain(index + 1, args[0] as typeof inputs);
          }

          yield* mw.onReply(
            self as unknown as any,
            inputKwargs,
            nextHandler as unknown as any,
          ) as AsyncGenerator<AgentEvent | Msg, void, unknown>;
        }
      }
      yield* executeChain();
    }
  }

  // ── _closeUnfinishedToolCalls ──────────────────────────

  private async *_closeUnfinishedToolCalls(): AsyncGenerator<
    ToolResultStartEvent | ToolResultTextDeltaEvent | ToolResultEndEvent,
    void, undefined
  > {
    if (this.state.context.length === 0) return;
    const lastMsg = this.state.context[this.state.context.length - 1];
    if (lastMsg.role !== 'assistant' || lastMsg.name !== this.name) return;

    const awaitingToolCalls = new Map<string, number>();
    for (let i = 0; i < lastMsg.content.length; i++) {
      const block = lastMsg.content[i];
      if (block.type === 'tool_call') {
        awaitingToolCalls.set(block.id, i);
      } else if (block.type === 'tool_result') {
        awaitingToolCalls.delete((block as any).id);
      }
    }

    const interruptionMsg = '<system-reminder>The tool call has been interrupted by the user.</system-reminder>';

    for (const [callId, index] of awaitingToolCalls) {
      const callBlock = lastMsg.content[index] as ToolCallBlock;
      if (callBlock.state !== ToolCallState.ALLOWED) {
        yield toolResultStartEvent({
          replyId: this.state.replyId,
          toolCallId: callBlock.id,
          toolCallName: callBlock.name,
        });
      }
      callBlock.state = ToolCallState.FINISHED;
      yield toolResultTextDeltaEvent({
        replyId: this.state.replyId,
        toolCallId: callBlock.id,
        delta: interruptionMsg,
      });
      yield toolResultEndEvent({
        replyId: this.state.replyId,
        toolCallId: callBlock.id,
        state: ToolResultState.INTERRUPTED,
      });
      lastMsg.content.push({
        type: 'tool_result',
        id: callBlock.id,
        name: callBlock.name,
        output: interruptionMsg,
        state: ToolResultState.INTERRUPTED,
        metadata: {},
      });
    }
  }

  // ── _replyImpl (core ReAct loop) ───────────────────────

  private async *_replyImpl(
    inputs: Msg | Msg[] | UserConfirmResultEvent | UserInterruptEvent | ExternalExecutionResultEvent | null = null,
  ): AsyncGenerator<AgentEvent | Msg, void, undefined> {
    let endEvent: ReplyEndEvent | null = null;
    try {
      // Dispatch inputs
      let event: UserConfirmResultEvent | ExternalExecutionResultEvent | null = null;
      let msgs: Msg | Msg[] | null = null;

      // Check for event type input (includes UserInterruptEvent)
      if (inputs !== null && inputs !== undefined && 'type' in (inputs as object)) {
        const inputType = (inputs as any).type;

        if (inputType === EventType.USER_INTERRUPT) {
          // Interrupt: generate endEvent if tool calls pending, then return early
          event = inputs as UserConfirmResultEvent | ExternalExecutionResultEvent;
          if (this.state.hasAwaitingToolCalls(this.name)) {
            endEvent = {
              type: EventType.REPLY_END,
              id: generateId(),
              createdAt: new Date().toISOString(),
              metadata: {},
              sessionId: this.state.sessionId,
              replyId: this.state.replyId,
              finishedReason: ReplyEndReason.INTERRUPTED,
            };
          }
          return;
        } else if (inputType === EventType.USER_CONFIRM_RESULT || inputType === EventType.EXTERNAL_EXECUTION_RESULT) {
          // Result events: assign to event and fall through to _checkIncomingEvent
          event = inputs as UserConfirmResultEvent | ExternalExecutionResultEvent;
        } else {
          // Has type field but not a recognized event type → treat as Msg
          msgs = inputs as Msg | Msg[] | null;
        }
      }

      // For pure Msg inputs (no type field), assign directly
      if (inputs !== null && inputs !== undefined && !('type' in (inputs as object))) {
        msgs = inputs as Msg | Msg[];
      }
      
      // Step 1: Check incoming event vs waiting
      const isAwaiting = await this._checkIncomingEvent(event as any);

      // Step 2: Handle event or messages
      if (isAwaiting) {
        yield* this._handleIncomingEvent(event);
      } else {
        await this._handleIncomingMessages(msgs);
        this.state.replyId = generateId();
        this.state.curIter = 0;
        yield replyStartEvent({
          sessionId: this.state.sessionId,
          replyId: this.state.replyId,
         name: this.name,
          role: 'assistant',
        });
      }

      // Step 3: Reasoning-acting loop
      while (this.state.curIter < this.reactConfig.maxIters) {
        const [action, data] = this._checkNextAction();

        if (action === 'exit' && data instanceof Msg) {
          yield data;
          return;
        }

        if (action === 'reasoning') {
          await this.compressContext();
          let interrupted = false;

          for await (const evt of this._reasoning()) {
            if (evt instanceof Msg) {
              endEvent = {
                type: EventType.REPLY_END,
                id: generateId(),
                createdAt: new Date().toISOString(),
                metadata: {},
                sessionId: this.state.sessionId,
                replyId: this.state.replyId,
                finishedReason: ReplyEndReason.COMPLETED,
              };
              yield evt;
              return;
            }
            if (evt.type === EventType.MODEL_CALL_END) {
              interrupted = evt.finishedReason === FinishedReason.INTERRUPTED;
            }
            yield evt;
          }

          if (interrupted) {
            endEvent = {
              type: EventType.REPLY_END,
              id: generateId(),
              createdAt: new Date().toISOString(),
              metadata: {},
              sessionId: this.state.sessionId,
              replyId: this.state.replyId,
              finishedReason: ReplyEndReason.INTERRUPTED,
            };
            return;
          }
        }

        // Step 3.3: Execute tool calls by batch
        for (const batch of await this._batchToolCalls()) {
          const evtGenerator = batch.type === 'sequential'
            ? this._executeSequentialToolCalls(batch.toolCalls)
            : this._executeConcurrentToolCalls(batch.toolCalls);

          let breakForHitl = false;
          let breakForInterruption = false;

          for await (const evt of evtGenerator) {
            yield evt;
            if (evt.type === EventType.REQUIRE_USER_CONFIRM || evt.type === EventType.REQUIRE_EXTERNAL_EXECUTION) {
              breakForHitl = true;
            }
            if (evt.type === EventType.TOOL_RESULT_END && evt.state === ToolResultState.INTERRUPTED) {
              breakForInterruption = true;
            }
          }

          if (breakForInterruption) {
            endEvent = {
              type: EventType.REPLY_END,
              id: generateId(),
              createdAt: new Date().toISOString(),
              metadata: {},
              sessionId: this.state.sessionId,
              replyId: this.state.replyId,
              finishedReason: ReplyEndReason.INTERRUPTED,
            };
            return;
          }

          if (breakForHitl) {
            yield AssistantMsg(this.state.replyId, this.name, { id: this.state.replyId }) as unknown as Msg;
            // rich text message
            break;
          }
        }

        this.state.curIter++;
      }

      // Step 4: Max iterations exceeded
      yield exceedMaxItersEvent({ replyId: this.state.replyId, name: this.name });
      logger.warn(`Agent ${this.name} exceeds max iterations ${this.reactConfig.maxIters}.`);

      endEvent = {
        type: EventType.REPLY_END,
        id: generateId(),
        createdAt: new Date().toISOString(),
        metadata: {},
        sessionId: this.state.sessionId,
        replyId: this.state.replyId,
        finishedReason: ReplyEndReason.EXCEED_MAX_ITERS,
      };

      yield AssistantMsg(this.state.replyId, this.name, { id: this.state.replyId }) as unknown as Msg;

    } catch (e) {
      if (e instanceof Error && e.name === 'CancelledError') {
        endEvent = {
          type: EventType.REPLY_END,
          id: generateId(),
          createdAt: new Date().toISOString(),
          metadata: {},
          sessionId: this.state.sessionId,
          replyId: this.state.replyId,
          finishedReason: ReplyEndReason.INTERRUPTED,
        };
        if (this.reactConfig.interruptionRaiseCancelledError) {
          throw e;
        }
      } else {
        throw e;
      }
    } finally {
      if (endEvent !== null) {
        if (endEvent.finishedReason === ReplyEndReason.INTERRUPTED) {
          yield* this._closeUnfinishedToolCalls();
          yield AssistantMsg(this.name, this.reactConfig.interruptionMessage, { id: this.state.replyId }) as unknown as Msg;
        }
        yield endEvent;
      }
    }
  }
  // ── _batchToolCalls ──        }
// ── _batchToolCalls ─────
  private async _batchToolCalls(): Promise<ToolCallBatch[]> {
    const toolCalls = this._getExecutableToolCalls();
    const batches: ToolCallBatch[] = [];

    for (const tc of toolCalls) {
      const tool = await this.toolkit.getTool(tc.name);
      if (tool === null || tool.isConcurrencySafe) {
        if (batches.length === 0 || batches[batches.length - 1].type !== 'concurrent') {
          batches.push({ type: 'concurrent', toolCalls: [tc] });
        } else {
          batches[batches.length - 1].toolCalls.push(tc);
        }
      } else {
        if (batches.length === 0 || batches[batches.length - 1].type !== 'sequential') {
          batches.push({ type: 'sequential', toolCalls: [tc] });
        } else {
          batches[batches.length - 1].toolCalls.push(tc);
        }
      }
    }
    return batches;
  }

  // ── _executeSequentialToolCalls ─────────────────────

  private async *_executeSequentialToolCalls(
    toolCalls: ToolCallBlock[],
  ): AsyncGenerator<
    RequireUserConfirmEvent | RequireExternalExecutionEvent |
    ToolResultStartEvent | ToolResultTextDeltaEvent |
    ToolResultDataDeltaEvent | ToolResultEndEvent,
    void, undefined
  > {
    for (const tc of toolCalls) {
      let shouldBreak = false;
      for await (const evt of this._executeToolCall(tc)) {
        yield evt;
        if (
          evt.type === EventType.REQUIRE_USER_CONFIRM ||
          evt.type === EventType.REQUIRE_EXTERNAL_EXECUTION ||
          (evt.type === EventType.TOOL_RESULT_END && evt.state === ToolResultState.INTERRUPTED)
        ) {
          shouldBreak = true;
          break;
        }
      }
      if (shouldBreak) break;
    }
  }

  // ── _executeConcurrentToolCalls ─────────────────────

  private async *_executeConcurrentToolCalls(
    toolCalls: ToolCallBlock[],
  ): AsyncGenerator<
    RequireUserConfirmEvent | RequireExternalExecutionEvent |
    ToolResultStartEvent | ToolResultTextDeltaEvent |
    ToolResultDataDeltaEvent | ToolResultEndEvent,
    void, undefined
  > {
    const results: Array<Array<
      RequireUserConfirmEvent | RequireExternalExecutionEvent |
      ToolResultStartEvent | ToolResultTextDeltaEvent |
      ToolResultDataDeltaEvent | ToolResultEndEvent
    >> = [];

    // Run all tool calls concurrently and collect their event arrays
    const promises = toolCalls.map(async (tc) => {
      const events: Array<any> = [];
      for await (const evt of this._executeToolCall(tc)) {
        events.push(evt);
      }
      return events;
    });

    const allEventArrays = await Promise.all(promises);

    // Merge interleaved events from all tool calls
    const maxLen = Math.max(...allEventArrays.map(a => a.length));
    for (let i = 0; i < maxLen; i++) {
      for (const events of allEventArrays) {
        if (i < events.length) {
          yield events[i];
        }
      }
    }
  }

  // ── _executeToolCall ─────────────────────────────────

  private async *_executeToolCall(
    toolCall: ToolCallBlock,
  ): AsyncGenerator<
    RequireUserConfirmEvent | RequireExternalExecutionEvent |
    ToolResultStartEvent | ToolResultTextDeltaEvent |
    ToolResultDataDeltaEvent | ToolResultEndEvent,
    void, undefined
  > {
    // Step 1: Check and parse input
    let tool: ToolBase | null;
    let parsedInput: Record<string, unknown>;
    try {
      tool = await this.toolkit.checkToolAvailable(
        toolCall.name,
        this.state.toolContext.activatedGroups,
      );
      if (tool === null) {
        yield* this._handleErrorToolCall(
          toolCall,
          `ToolNotFoundError: The tool '${toolCall.name}' is not available.`,
          ToolResultState.ERROR,
        );
        return;
      }
      parsedInput = jsonLoadsWithRepair(toolCall.input, tool.inputSchema);
      // jsonschema.validate removed — redundant with jsonLoadsWithRepair
    } catch (e: any) {
      yield* this._handleErrorToolCall(
        toolCall,
        e.message ?? String(e),
        ToolResultState.ERROR,
      );
      return;
    }

    // Step 2: Permission check
    let decision: PermissionDecision;
     if (toolCall.state === ToolCallState.ALLOWED) {
      decision = new PermissionDecision({
        behavior: PermissionBehavior.ALLOW,
        message: 'Already allowed by user confirmation.',
      });
    } else {
      decision = await this._engine.checkPermission(tool, parsedInput);
    }

    // Step 3: Handle permission decision
    if (decision.behavior === PermissionBehavior.ASK ||
        decision.behavior === PermissionBehavior.PASSTHROUGH) {
      this._updateToolCallState(toolCall.id, ToolCallState.ASKING);
      toolCall.suggestedRules = (decision as any).suggestedRules ?? [];
      yield requireUserConfirmEvent({
        replyId: this.state.replyId,
        toolCalls: [toolCall],
      });
      return;
    }

    if (decision.behavior === PermissionBehavior.DENY) {
      yield* this._handleErrorToolCall(toolCall, decision.message, ToolResultState.DENIED);
      return;
    }

    if (decision.behavior === PermissionBehavior.ALLOW) {
      this._updateToolCallState(toolCall.id, ToolCallState.ALLOWED);

      yield toolResultStartEvent({
        replyId: this.state.replyId,
        toolCallId: toolCall.id,
        toolCallName: toolCall.name,
      });

      if ((tool as any).isExternalTool) {
        this._updateToolCallState(toolCall.id, ToolCallState.SUBMITTED);
        yield requireExternalExecutionEvent({
          replyId: this.state.replyId,
          toolCalls: [toolCall],
        });
        return;
      }

      // Step 4: Execute tool via _acting
      for await (const chunk of this._acting(toolCall)) {
        if (chunk instanceof ToolResponse) {
          const output = typeof chunk.content === 'string'
            ? [{ type: 'text' as const, text: chunk.content, id: generateId() }]
            : chunk.content;

          const toolResultBlock: ToolResultBlock = {
            type: 'tool_result',
            id: toolCall.id,
            name: toolCall.name,
            output: output as any,
            state: chunk.state,
            metadata: chunk.metadata,
          };

          // Step 5: Truncate if needed
          const [reserved, offloaded] = await this._splitToolResultForCompression(toolResultBlock);

          if (offloaded !== null) {
            let reminder = '\n<<<TRUNCATED>>>\n<system-reminder>The remaining content has been omitted.';
            if (this.offloader) {
              const path = await (this.offloader as any).offloadToolResult(this.state.sessionId, offloaded);
              reminder += ` Refer to '${path}' for truncated content.`;
            }
            reminder += '</system-reminder>';
            if (typeof reserved.output === 'string') {
              reserved.output += reminder;
            } else if (reserved.output.length > 0 && reserved.output[reserved.output.length - 1].type === 'text') {
              (reserved.output[reserved.output.length - 1] as any).text += reminder;
            } else {
              (reserved.output as any[]).push({ type: 'text', text: reminder, id: generateId() });
            }
          }

          this._saveToContext([reserved]);
          this._updateToolCallState(toolCall.id, ToolCallState.FINISHED);
          yield toolResultEndEvent({
            replyId: this.state.replyId,
            toolCallId: toolCall.id,
            state: chunk.state,
          });
        } else {
          // ToolChunk
          yield* this._convertToolChunkToEvent(toolCall.id, (chunk as ToolChunk).content);
        }
      }
      return;
    }

    throw new Error(`Invalid permission decision: ${decision.behavior}`);
  }

  // ── _acting (middleware chain) ──────────────────────────

  private async *_acting(
    toolCall: ToolCallBlock,
  ): AsyncGenerator<ToolChunk | ToolResponse, void, undefined> {
    if (this._actingMiddlewares.length === 0) {
      yield* this._actingImpl(toolCall);
    } else {
      const self = this;
      async function* executeChain(
        index = 0,
        tc: ToolCallBlock = toolCall,
      ): AsyncGenerator<ToolChunk | ToolResponse, void, undefined> {
        if (index >= self._actingMiddlewares.length) {
          yield* self._actingImpl(tc);
        } else {
          const mw = self._actingMiddlewares[index];
          const inputKwargs: Record<string, unknown> = { toolCall: tc };

          async function* nextHandler(...args: unknown[]): AsyncGenerator<ToolChunk | ToolResponse, void, undefined> {
            yield* executeChain(index + 1, args[0] as ToolCallBlock);
          }

          yield* mw.onActing(self as unknown as any, inputKwargs, nextHandler as unknown as any) as AsyncGenerator<ToolChunk | ToolResponse, void, undefined>;
        }
      }
      yield* executeChain();
    }
  }

  // ── _actingImpl ──────────────────────────────────────────

  private async *_actingImpl(
    toolCall: ToolCallBlock,
  ): AsyncGenerator<ToolChunk | ToolResponse, void, undefined> {
    const stream = await this.toolkit.callTool(toolCall, this.state);
    for await (const chunk of stream) {
      yield chunk;
    }
  }

  // ── _handleErrorToolCall ────────────────────────────────

  private async *_handleErrorToolCall(
    toolCall: ToolCallBlock,
    message: string,
    state: ToolResultState,
  ): AsyncGenerator<
    ToolResultStartEvent | ToolResultTextDeltaEvent |
    ToolResultDataDeltaEvent | ToolResultEndEvent,
    void, undefined
  > {
    yield toolResultStartEvent({
      replyId: this.state.replyId,
      toolCallId: toolCall.id,
      toolCallName: toolCall.name,
    });

    this._saveToContext([{
      type: 'tool_result',
      id: toolCall.id,
      name: toolCall.name,
      output: message,
      state,
      metadata: {},
    }]);

    yield* this._convertToolChunkToEvent(toolCall.id, [{ type: 'text', text: message, id: generateId() }]);

    yield toolResultEndEvent({
      replyId: this.state.replyId,
      toolCallId: toolCall.id,
      state,
    });

    this._updateToolCallState(toolCall.id, ToolCallState.FINISHED);
  }

  // ── _splitContextForCompression ─────────────────────────

  private async _splitContextForCompression(
    toReservedTokens: number,
    tools: Record<string, unknown>[],
  ): Promise<[Msg[], Msg[]]> {
    const systemMsgs: Msg[] = [
      SystemMsg('system', await this._getSystemPrompt()),
    ];
    if (this.state.summary) {
      systemMsgs.push(UserMsg('user', this.state.summary));
    }

    let msgIndex = this.state.context.length - 1;
    while (msgIndex >= 0) {
      const reservedTokens = await this.model.countTokens(
        [...systemMsgs, ...this.state.context.slice(msgIndex)],
        tools,
      );
      if (reservedTokens >= toReservedTokens) break;
      msgIndex--;
    }

    if (msgIndex < 0) {
      return [[], [...this.state.context]];
    }

    const msgsToCompress = this.state.context.slice(0, msgIndex);
    let msgsToReserve = this.state.context.slice(msgIndex + 1);
    const boundaryMsg = this.state.context[msgIndex];

    // Deep clone boundary msg
    const boundaryMsgContent = [...boundaryMsg.content];

    let blockIndex = boundaryMsgContent.length - 1;
    while (blockIndex >= 0) {
      const attemptContent = boundaryMsgContent.slice(blockIndex);
      const tryMsg = new Msg({
        name: boundaryMsg.name,
        content: [...attemptContent],
        role: boundaryMsg.role,
        id: boundaryMsg.id,
      });
      const reservedTkns = await this.model.countTokens(
        [...systemMsgs, tryMsg, ...msgsToReserve],
        tools,
      );
      if (reservedTkns > toReservedTokens) break;
      blockIndex--;
    }

    // Stabilize tool call/result pair splitting
    while (true) {
      const remainResultIds = new Map<string, number>();
      for (let i = boundaryMsgContent.length - 1; i > blockIndex; i--) {
        const b = boundaryMsgContent[i];
        if (b.type === 'tool_result') remainResultIds.set(b.id, i);
        else if (b.type === 'tool_call') remainResultIds.delete(b.id);
      }
      if (remainResultIds.size === 0) break;
      blockIndex = Math.max(...remainResultIds.values());
    }

    const compressContent = boundaryMsgContent.slice(0, blockIndex + 1);
    const reserveContent = boundaryMsgContent.slice(blockIndex + 1);
    const resultCompress = compressContent.length > 0
      ? [...msgsToCompress, new Msg({ name: boundaryMsg.name, content: compressContent, role: boundaryMsg.role, id: boundaryMsg.id })]
      : msgsToCompress;
    const resultReserve = reserveContent.length > 0
      ? [new Msg({ name: boundaryMsg.name, content: reserveContent, role: boundaryMsg.role, id: boundaryMsg.id }), ...msgsToReserve]
      : msgsToReserve;

    return [resultCompress, resultReserve];
  }

  // ── _clearUnreservedReadCache ──────────────────────────

  private async _clearUnreservedReadCache(msgsToReserve: Msg[]): Promise<void> {
    const reservedPaths = new Set<string>();
    for (const msg of msgsToReserve) {
      for (const block of msg.content) {
        if (block.type === 'tool_call' && (block as ToolCallBlock).name === 'Read') {
          try {
            const parsed = jsonLoadsWithRepair((block as ToolCallBlock).input);
            const filePath = parsed['file_path'];
            if (typeof filePath === 'string') {
              reservedPaths.add(filePath);
            }
          } catch {
            continue;
          }
        }
      }
    }
    await this.state.toolContext.cleanFileCache(reservedPaths);
  }

  // ── _splitToolResultForCompression ──────────────────────

  private async _splitToolResultForCompression(
    toolResult: ToolResultBlock,
  ): Promise<[ToolResultBlock, ToolResultBlock | null]> {
   const nTokens = await this.model.countTokens(
      [AssistantMsg(this.name, [], { id: '' })],
      undefined,
    );
    // approx: count just the tool result content
    const outputStr = typeof toolResult.output === 'string'
      ? toolResult.output
      : toolResult.output.map((b: any) => b.text ?? '').join('');
    const estimatedTokens = Math.ceil(Buffer.byteLength(outputStr, 'utf-8') / 4);

    if (estimatedTokens <= this.contextConfig.toolResultLimit) {
      return [toolResult, null];
    }

    const outputBlocks = typeof toolResult.output === 'string'
      ? [{ type: 'text' as const, text: toolResult.output, id: generateId() }]
      : [...toolResult.output];

    const limit = this.contextConfig.toolResultLimit;
    let boundaryIdx = 0;
    for (let i = outputBlocks.length - 1; i > 0; i--) {
      const partialText = outputBlocks.slice(0, i).map((b: any) => b.text ?? '').join('');
      const partialTokens = Math.ceil(Buffer.byteLength(partialText, 'utf-8') / 4);
      if (partialTokens < limit) {
        boundaryIdx = i;
        break;
      }
    }

    const reservedBlocks = outputBlocks.slice(0, boundaryIdx).map((b: any) => ({ ...b }));
    let offloadBlocks = outputBlocks.slice(boundaryIdx + 1).map((b: any) => ({ ...b }));

    const boundaryBlock = outputBlocks[boundaryIdx];
    if (boundaryBlock.type === 'text') {
      const fullText = (boundaryBlock as any).text;
      const fullTokens = Math.ceil(Buffer.byteLength(fullText, 'utf-8') / 4);
      const curTokens = Math.ceil(Buffer.byteLength(reservedBlocks.map((b: any) => b.text ?? '').join(''), 'utf-8') / 4);
      const remaining = Math.max(0, limit - curTokens);
      const ratio = fullTokens > 0 ? remaining / fullTokens : 0;
      const splitPos = Math.max(0, Math.min(fullText.length, Math.floor(fullText.length * ratio)));

      const reservedText = fullText.slice(0, splitPos);
      const offloadText = fullText.slice(splitPos);

      if (reservedText) {
        if (reservedBlocks.length > 0 && reservedBlocks[reservedBlocks.length - 1].type === 'text') {
          (reservedBlocks[reservedBlocks.length - 1] as any).text += reservedText;
        } else {
          reservedBlocks.push({ type: 'text', text: reservedText, id: boundaryBlock.id });
        }
      }
      if (offloadText) {
        if (offloadBlocks.length > 0 && offloadBlocks[0].type === 'text') {
          (offloadBlocks[0] as any).text = offloadText + (offloadBlocks[0] as any).text;
        } else {
          offloadBlocks = [{ type: 'text', text: offloadText, id: boundaryBlock.id }, ...offloadBlocks];
        }
      }
    } else {
      offloadBlocks = [boundaryBlock, ...offloadBlocks];
    }

    if (offloadBlocks.length === 0) return [toolResult, null];

    return [
      { type: 'tool_result', id: toolResult.id, name: toolResult.name, output: reservedBlocks as any, state: toolResult.state, metadata: toolResult.metadata },
      { type: 'tool_result', id: toolResult.id, name: toolResult.name, output: offloadBlocks as any, state: toolResult.state, metadata: toolResult.metadata },
    ];
  }

  // ── _getSystemPrompt ──────────────────────────────────

  private async _getSystemPrompt(): Promise<string> {
    const promptParts: string[] = [this._systemPrompt];

    const skillInstructions = await this.toolkit.getSkillInstructions(
      this.state.toolContext.activatedGroups,
    );
    if (skillInstructions) {
      promptParts.push(skillInstructions);
    }

    if (this.offloader && typeof (this.offloader as any).getInstructions === 'function') {
      const offloadInstructions = await (this.offloader as any).getInstructions();
      if (offloadInstructions) {
        promptParts.push(offloadInstructions);
      }
    }

    let result = promptParts.join('\n');
    for (const mw of this._systemPromptMiddlewares) {
      result = await mw.onSystemPrompt(this as unknown as any, result);
    }
    return result;
  }

  // ── _prepareModelInput ────────────────────────────────

  private async _prepareModelInput(): Promise<{ messages: Msg[]; tools: Record<string, unknown>[] }> {
    const messages: Msg[] = [
      SystemMsg('system', await this._getSystemPrompt()),
    ];
    if (this.state.summary) {
      messages.push(UserMsg('user', this.state.summary));
    }
    messages.push(...this.state.context);

    const tools = await this.toolkit.getToolSchemas(
      this.state.toolContext.activatedGroups,
    );
    return { messages, tools };
  }

  // ── _callModel ──────────────────────────────────────────

  private async _callModel(
    messages: Msg[],
    tools: Record<string, unknown>[],
    toolChoice: ToolChoice | null = null,
  ): Promise<ChatResponse | AsyncGenerator<ChatResponse, void, unknown>> {
    const models = [this.model];
    if (this.modelConfig.fallbackModel) {
      const fallback = this.modelConfig.fallbackModel;
      // For now just use the same model as fallback if string matches
      // In production this would resolve a model name to a ChatModelBase instance
      if (typeof fallback === 'string' && fallback !== this.model.model) {
        logger.info(`Fallback model: ${fallback} (not yet resolved)`);
      }
    }

    let lastException: Error | null = null;

    for (let modelIdx = 0; modelIdx < models.length; modelIdx++) {
      const model = models[modelIdx];
      if (modelIdx > 0) {
        logger.info(`Fallback to model '${model.model}'`);
      }

      for (let attempt = 0; attempt <= this.modelConfig.maxRetries; attempt++) {
        try {
          if (this._modelCallMiddlewares.length === 0) {
            return await model.call(messages, tools, toolChoice ?? undefined);
          }

          const self = this;
          const currentModel = model;
          const msgs = messages;
          const tls = tools;
          const tc = toolChoice;

          async function executeChain(
            index = 0,
          ): Promise<ChatResponse | AsyncGenerator<ChatResponse, void, unknown>> {
            if (index >= self._modelCallMiddlewares.length) {
              return await currentModel.call(msgs, tls, tc ?? undefined);
            }
            const mw = self._modelCallMiddlewares[index];
            const inputKwargs: Record<string, unknown> = {
              currentModel,
              messages: msgs,
              tools: tls,
              toolChoice: tc,
            };

            async function nextHandler(...args: unknown[]): Promise<ChatResponse | AsyncGenerator<ChatResponse, void, unknown>> {
              return await executeChain(index + 1);
            }

            return await mw.onModelCall(
              self as unknown as any,
              inputKwargs,
              nextHandler as unknown as any,
            );
          }

          return await executeChain();
        } catch (e: any) {
          lastException = e;
          if (attempt < this.modelConfig.maxRetries) {
            logger.warn(
              `Model ${model.model} call failed for agent ${this.name}. ` +
              `Retrying (${attempt + 1}/${this.modelConfig.maxRetries})...`,
            );
          } else {
            logger.warn(
              `Model ${model.model} exhausted all ${this.modelConfig.maxRetries + 1} attempts.`,
            );
          }
        }
      }
    }

    if (lastException) throw lastException;
    throw new Error('Model call failed after retries with no exception.');
  }

  // ── _updateToolCallState ─────────────────────────────

  private _updateToolCallState(toolCallId: string, state: ToolCallState): void {
    if (this.state.context.length === 0) return;
    const lastMsg = this.state.context[this.state.context.length - 1];
    if (lastMsg.role !== 'assistant' || lastMsg.name !== this.name) return;

    for (const block of lastMsg.content) {
      if (block.type === 'tool_call' && (block as ToolCallBlock).id === toolCallId) {
        (block as ToolCallBlock).state = state;
        break;
      }
    }
  }

  // ── _saveToContext ───────────────────────────────────

  private _saveToContext(
    blocks: (TextBlock | ThinkingBlock | ToolCallBlock | ToolResultBlock | DataBlock)[],
    usage: ChatUsage | null = null,
  ): void {
    const msgUsage = usage
      ? { inputTokens: usage.inputTokens, outputTokens: usage.outputTokens }
      : null;

    // Filter out assistant-produced audio
    const persistedBlocks = blocks.filter((b) => {
      if (b.type === 'data') {
        const db = b as DataBlock;
        const src = db.source;
        if ((src as any).mediaType?.startsWith('audio/')) return false;
      }
      return true;
    });

    if (persistedBlocks.length === 0 && msgUsage === null) return;

    if (this.state.context.length === 0) {
      this.state.context.push(
        AssistantMsg(this.name, persistedBlocks as any, {
          usage: msgUsage ?? undefined,
        }),
      );
    } else {
      const lastMsg = this.state.context[this.state.context.length - 1];
      if (lastMsg.role === 'assistant' && lastMsg.name === this.name) {
        const content = lastMsg.content;
        // Ensure content is blocks, not string
        if (typeof content === 'string') {
          (lastMsg as any).content = [{ type: 'text', text: content, id: generateId() }];
        }
        lastMsg.content.push(...persistedBlocks as any);
        if (msgUsage !== null) {
          if (!lastMsg.usage) {
            lastMsg.usage = msgUsage as any;
          } else {
            lastMsg.usage.inputTokens += msgUsage.inputTokens;
            lastMsg.usage.outputTokens += msgUsage.outputTokens;
          }
        }
      } else {
        this.state.context.push(
          AssistantMsg(this.name, persistedBlocks as any, {
            usage: msgUsage ?? undefined,
          }),
        );
      }
    }
  }

  // ── _getLastMsg ──────────────────────────────────────

  private _getLastMsg(): Msg | null {
    if (this.state.context.length === 0) return null;
    const lastMsg = this.state.context[this.state.context.length - 1];
    if (lastMsg.role === 'assistant' && lastMsg.name === this.name) {
      return lastMsg;
    }
    return null;
  }

  // ── _checkNextAction ─────────────────────────────────

  private _checkNextAction():
    | ['exit', Msg]
    | ['reasoning', null]
    | ['acting', null] {
    const lastMsg = this._getLastMsg();
    if (lastMsg === null) return ['reasoning', null];

    const finishedIds = new Set(
      lastMsg.content
        .filter((b: any) => b.type === 'tool_result')
        .map((b: any) => b.id),
    );

    const unfinishedCalls = lastMsg.content.filter(
      (b: any) => b.type === 'tool_call' && !finishedIds.has(b.id),
    ) as ToolCallBlock[];

    const awaitingCalls: ToolCallBlock[] = [];
    const executableCalls: ToolCallBlock[] = [];
    const askingNames: string[] = [];
    const confirmingNames: string[] = [];

    for (const tc of unfinishedCalls) {
      if (tc.state === ToolCallState.PENDING || tc.state === ToolCallState.ALLOWED) {
        executableCalls.push(tc);
      } else if (tc.state === ToolCallState.ASKING) {
        askingNames.push(tc.name);
        awaitingCalls.push(tc);
      } else if (tc.state === ToolCallState.SUBMITTED) {
        confirmingNames.push(tc.name);
        awaitingCalls.push(tc);
      }
    }

    if (executableCalls.length > 0) return ['acting', null];

    if (awaitingCalls.length > 0) {
      const parts: string[] = ["I'm waiting for "];
      if (askingNames.length > 0) {
        parts.push(`user confirmation for ${askingNames.length} tool calls`);
      }
      if (confirmingNames.length > 0) {
        if (askingNames.length > 0) parts.push(', and ');
        parts.push(`external execution results for ${confirmingNames.length} tool calls`);
      }
      parts.push('.');
      return ['exit', AssistantMsg(this.name, [{ type: 'text', text: parts.join(''), id: generateId() }])];
    }

    return ['reasoning', null];
  }

  // ── _getExecutableToolCalls ─────────────────────────

  private _getExecutableToolCalls(): ToolCallBlock[] {
    const lastMsg = this._getLastMsg();
    if (lastMsg === null) return [];

    const resultIds = new Set(
      lastMsg.content
        .filter((b: any) => b.type === 'tool_result')
        .map((b: any) => b.id),
    );

    const woResults = lastMsg.content.filter(
      (b: any) => b.type === 'tool_call' && !resultIds.has(b.id),
    ) as ToolCallBlock[];

    return woResults.filter(
      (tc) => tc.state === ToolCallState.PENDING || tc.state === ToolCallState.ALLOWED,
    );
  }

  // ── _convertChatResponseToEvent ─────────────────────

  private async *_convertChatResponseToEvent(
    blockIds: Record<string, any>,
    chunk: ChatResponse,
  ): AsyncGenerator<
    TextBlockStartEvent | TextBlockDeltaEvent | TextBlockEndEvent |
    ThinkingBlockStartEvent | ThinkingBlockDeltaEvent | ThinkingBlockEndEvent |
    DataBlockStartEvent | DataBlockDeltaEvent | DataBlockEndEvent |
    ToolCallStartEvent | ToolCallDeltaEvent | ToolCallEndEvent,
    void, undefined
  > {
    const textBlocks: TextBlock[] = [];
    const thinkingBlocks: ThinkingBlock[] = [];
    const toolCallBlocks: ToolCallBlock[] = [];
    const dataBlocks: DataBlock[] = [];

    for (const block of chunk.content) {
      if (block.type === 'text') textBlocks.push(block as TextBlock);
      else if (block.type === 'thinking') thinkingBlocks.push(block as ThinkingBlock);
      else if (block.type === 'tool_call') toolCallBlocks.push(block as ToolCallBlock);
      else if (block.type === 'data') dataBlocks.push(block as DataBlock);
    }

    // Thinking
    if (thinkingBlocks.length > 0) {
      if (!blockIds.thinking) {
        blockIds.thinking = generateId();
        yield thinkingBlockStartEvent({ replyId: this.state.replyId, blockId: blockIds.thinking });
      }
      yield thinkingBlockDeltaEvent({
        replyId: this.state.replyId,
        blockId: blockIds.thinking,
        delta: thinkingBlocks.map((b) => b.thinking).join(''),
      });
    } else if (blockIds.thinking && dataBlocks.length === 0) {
      yield thinkingBlockEndEvent({ replyId: this.state.replyId, blockId: blockIds.thinking });
      blockIds.thinking = null;
    }

    // Text
    if (textBlocks.length > 0) {
      if (!blockIds.text) {
        blockIds.text = generateId();
        yield textBlockStartEvent({ replyId: this.state.replyId, blockId: blockIds.text });
      }
      yield textBlockDeltaEvent({
        replyId: this.state.replyId,
        blockId: blockIds.text,
        delta: textBlocks.map((b) => b.text).join(''),
      });
    } else if (blockIds.text && dataBlocks.length === 0) {
      yield textBlockEndEvent({ replyId: this.state.replyId, blockId: blockIds.text });
      blockIds.text = null;
    }

    // Tool calls
    for (const tc of toolCallBlocks) {
      if (!blockIds.tools.includes(tc.id)) {
        blockIds.tools.push(tc.id);
        yield toolCallStartEvent({ replyId: this.state.replyId, toolCallId: tc.id, toolCallName: tc.name });
      }
      yield toolCallDeltaEvent({ replyId: this.state.replyId, toolCallId: tc.id, delta: tc.input });
    }

    // Finished tool calls
    const currentToolIds = new Set(toolCallBlocks.map((t) => t.id));
    for (const finishedId of blockIds.tools.filter((id: string) => !currentToolIds.has(id))) {
      yield toolCallEndEvent({ replyId: this.state.replyId, toolCallId: finishedId });
      blockIds.tools = blockIds.tools.filter((id: string) => id !== finishedId);
    }

    // Data blocks
    for (const db of dataBlocks) {
      const src = db.source;
      if (src.type !== 'base64') continue;
      if (!blockIds.data.includes(db.id)) {
        blockIds.data.push(db.id);
        yield dataBlockStartEvent({ replyId: this.state.replyId, blockId: db.id, mediaType: src.mediaType });
      }
      yield dataBlockDeltaEvent({ replyId: this.state.replyId, blockId: db.id, data: src.data, mediaType: src.mediaType });
    }
  }

  // ── _convertToolChunkToEvent ──────────────────────────

  private async *_convertToolChunkToEvent(
    toolCallId: string,
    outputBlocks: string | (TextBlock | DataBlock)[],
  ): AsyncGenerator<
    ToolResultTextDeltaEvent | ToolResultDataDeltaEvent,
    void, undefined
  > {
    if (typeof outputBlocks === 'string') {
      yield toolResultTextDeltaEvent({ replyId: this.state.replyId, toolCallId, delta: outputBlocks });
      return;
    }

    for (const block of outputBlocks) {
      if (block.type === 'text') {
        yield toolResultTextDeltaEvent({ replyId: this.state.replyId, toolCallId, delta: (block as TextBlock).text });
      } else if (block.type === 'data') {
        const db = block as DataBlock;
        if (db.source.type === 'base64') {
          yield toolResultDataDeltaEvent({
            replyId: this.state.replyId,
            toolCallId,
            mediaType: db.source.mediaType,
            data: db.source.data,
            url: null,
            blockId: db.id,
          });
        } else {
          yield toolResultDataDeltaEvent({
            replyId: this.state.replyId,
            toolCallId,
            mediaType: db.source.mediaType,
            url: db.source.url,
            data: null,
            blockId: db.id,
          });
        }
      }
    }
  }
}