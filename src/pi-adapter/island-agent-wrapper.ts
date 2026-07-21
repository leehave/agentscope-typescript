/**
 * IslandAgent — wraps pi-agent-core Agent to expose island-agent's legacy API.
 *
 * Maintains backward compatibility with island-agent's Agent public API
 * while delegating the agent loop to pi-agent-core.
 */

import { Agent as PiAgent } from '@earendil-works/pi-agent-core';
import type { AgentMessage, AgentTool, BeforeToolCallResult, AfterToolCallResult } from '@earendil-works/pi-agent-core';
import type { BeforeToolCallContext, AfterToolCallContext } from '@earendil-works/pi-agent-core';
import { createAssistantMessageEventStream, type Message, type SimpleStreamOptions, type Model, type Api } from '@earendil-works/pi-ai';
import { AgentState } from '../state/state.js';
import { ContextConfig, ReActConfig, ModelConfig } from '../agent/config.js';
import { Toolkit } from '../tool/toolkit.js';
import { ToolBase } from '../tool/base.js';
import { MiddlewareBase } from '../middleware/base.js';
import { PermissionEngine, PermissionBehavior, PermissionDecision } from '../permission/index.js';
import { Msg, AssistantMsg } from '../message/msg.js';
import type { ContentBlock } from '../types/content-block.js';
import { ToolCallState } from '../types/content-block.js';
import { EventType, ReplyEndReason, type AgentEvent } from '../types/event.js';
import type { Offloader } from '../workspace/index.js';
import { generateId } from '../utils/id.js';
import { createAgentTool } from './tool-adapter.js';
import { msgToAgentMessage, msgToToolResults, convertToLlm, agentMessageToMsg } from './message-adapter.js';
import { createEventAdapter, translatePiEvent, type EventAdapterState } from './event-adapter.js';
import { resolveModel, isProviderSupported } from './model-resolver.js';
import type { ChatModelBase } from '../model/base.js';
import type { ChatResponse } from '../model/response.js';
import { ToolChunk } from '../tool/response.js';

// ─── IslandAgent ────────────────────────────────────────────

export class IslandAgent {
  // ── Legacy public properties ────────────────────────────
  readonly name: string;
  state: AgentState;
  model: ChatModelBase;
  toolkit: Toolkit;
  offloader: Offloader | null;
  modelConfig: ModelConfig;
  contextConfig: ContextConfig;
  reactConfig: ReActConfig;

  // ── Internal state ──────────────────────────────────────
  private _piAgent: PiAgent;
  private _systemPrompt: string;
  private _permissionEngine: PermissionEngine;
  private _middlewares: MiddlewareBase[];
  private _eventAdapterState: EventAdapterState;
  private _originalLegacyModel: ChatModelBase;
  private _pendingEvents: AgentEvent[] = [];
  private _blockedTools: Array<{
    toolCallId: string;
    toolName: string;
    args: Record<string, unknown>;
    tool: ToolBase;
    contentIndex: number;
    behavior: 'ASK' | 'DENY';
  }> = [];
  private _turnCount: number = 0;
  private _interrupted: boolean = false;
  private _finishedReason: string = ReplyEndReason.COMPLETED;

  // Middleware lists (filtered by hook)
  private _replyMws: MiddlewareBase[];
  private _reasoningMws: MiddlewareBase[];
  private _actingMws: MiddlewareBase[];
  private _modelCallMws: MiddlewareBase[];
  private _compressContextMws: MiddlewareBase[];
  private _systemPromptMws: MiddlewareBase[];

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
    this._originalLegacyModel = opts.model;
    this.state = opts.state ?? new AgentState();
    this.toolkit = opts.toolkit ?? new Toolkit();
    this.offloader = opts.offloader ?? null;
    this.modelConfig = opts.modelConfig ?? new ModelConfig();
    this.contextConfig = opts.contextConfig
      ? Object.assign(new ContextConfig(), opts.contextConfig)
      : new ContextConfig();
    this.reactConfig = opts.reactConfig ?? new ReActConfig();
    this._permissionEngine = new PermissionEngine(this.state.permissionContext);

    // Filter middlewares by implemented hooks
    const mws = opts.middlewares ?? [];
    this._middlewares = mws;
    this._replyMws = mws.filter((m) => m.isImplemented('onReply'));
    this._reasoningMws = mws.filter((m) => m.isImplemented('onReasoning'));
    this._actingMws = mws.filter((m) => m.isImplemented('onActing'));
    this._modelCallMws = mws.filter((m) => m.isImplemented('onModelCall'));
    this._compressContextMws = mws.filter((m) => m.isImplemented('onCompressContext'));
    this._systemPromptMws = mws.filter((m) => m.isImplemented('onSystemPrompt'));

    // Build system prompt through middlewares
    let prompt = opts.systemPrompt;
    // Apply sequentially
    const applySystemPrompt = async (p: string): Promise<string> => {
      let result = p;
      for (const mw of this._systemPromptMws) {
        result = await (mw.onSystemPrompt as unknown as (_a: unknown, cp: string) => Promise<string>)(
          { name: this.name, state: this.state }, result,
        );
      }
      return result;
    };

    // Resolve pi-ai model if possible, otherwise use custom streamFn
    const resolved = resolveModel(opts.model.credential, opts.model.model);
    let piModel: Model<Api> | undefined;
    let customStreamFn: ((m: Model<Api>, c: any, o?: SimpleStreamOptions) => ReturnType<typeof createAssistantMessageEventStream>) | undefined;

    if (resolved.model && isProviderSupported(opts.model.model)) {
      piModel = resolved.model;
    } else {
      // Fall back to island-agent's model for unsupported providers
      customStreamFn = this._createLegacyStreamFn();
      // pi-agent-core needs a model even for custom stream functions
      piModel = resolved.model ?? {
        id: opts.model.model,
        name: opts.model.model,
        api: 'openai-completions' as any,
        provider: 'openai' as any,
        baseUrl: opts.model.credential.baseUrl ?? 'http://localhost',
        reasoning: false,
        input: ['text'],
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
        contextWindow: opts.model.contextSize,
        maxTokens: 4096,
      };
    }

    // Convert tools
    const agentTools: AgentTool<any>[] = [];
    if (opts.toolkit) {
      // Collect tools from all tool groups
      for (const group of opts.toolkit.toolGroups) {
        for (const tool of group.tools) {
          agentTools.push(createAgentTool(tool));
        }
      }
    }

    // Create pi-agent-core Agent
    const shouldStopHook = this._buildShouldStopAfterTurn();

    this._piAgent = new PiAgent({
      initialState: {
        systemPrompt: prompt,
        model: piModel as any,
        thinkingLevel: 'off',
        tools: agentTools,
        messages: [],
      },
      convertToLlm: (msgs: AgentMessage[]) => convertToLlm(msgs),
      transformContext: this._buildTransformContext(),
      beforeToolCall: this._buildBeforeToolCall(),
      afterToolCall: this._buildAfterToolCall(),
      streamFn: customStreamFn as any,
      sessionId: this.state.sessionId,
      getApiKey: resolved.apiKey ? () => resolved.apiKey : undefined,
      toolExecution: 'parallel',
    });

    // Patch createLoopConfig to inject shouldStopAfterTurn
    const piAny = this._piAgent as any;
    const originalCreateLoopConfig = piAny.createLoopConfig.bind(piAny);
    piAny.createLoopConfig = function (options?: Record<string, unknown>): any {
      const config = originalCreateLoopConfig(options as any);
      config.shouldStopAfterTurn = shouldStopHook;
      return config;
    };

    this._eventAdapterState = createEventAdapter(
      this.state.sessionId,
      this.name,
      opts.model.model,
      this.reactConfig.maxIters,
    );
  }

  // ── Legacy API: reply ────────────────────────────────────

  async reply(
    inputs: Msg | Msg[] | null = null,
  ): Promise<Msg> {
    let finalMsg: Msg | null = null;
    for await (const evtOrMsg of this.replyStream(inputs)) {
      if (evtOrMsg instanceof Msg) {
        finalMsg = evtOrMsg;
      }
    }
    if (finalMsg === null) {
      throw new Error('Agent did not produce a final message.');
    }
    return finalMsg;
  }

  // ── Legacy API: replyStream ──────────────────────────────

  async *replyStream(
    inputs: Msg | Msg[] | null = null,
  ): AsyncGenerator<AgentEvent | Msg, void, undefined> {
    // Reset per-call state
    this._turnCount = 0;
    this._pendingEvents = [];
    this._finishedReason = ReplyEndReason.COMPLETED;
    const replyId = generateId();
    this.state.replyId = replyId;

    // Emit REPLY_START
    yield {
      type: EventType.REPLY_START,
      id: generateId(),
      createdAt: new Date().toISOString(),
      metadata: {},
      sessionId: this.state.sessionId,
      replyId,
      name: this.name,
      role: 'assistant',
    } as AgentEvent;

    // Collect translated events during the run
    const eventBuffer: (AgentEvent | Msg)[] = [];

    const unsubscribe = this._piAgent.subscribe(async (piEvent) => {
      const translated = translatePiEvent(this._eventAdapterState, piEvent);

      // Filter out pi-agent-core tool events for tools tracked in _blockedTools (DENY/ASK)
      // We emit our own tool events from _pendingEvents with correct states
      const blockedToolIds = new Set(this._blockedTools.map((t) => t.toolCallId));
      const filtered = translated.filter((evt) => {
        if (blockedToolIds.size === 0) return true;
        const e = evt as any;
        if (
          (e.type === EventType.TOOL_RESULT_START || e.type === EventType.TOOL_RESULT_END) &&
          blockedToolIds.has(e.toolCallId)
        ) {
          return false;
        }
        return true;
      });
      eventBuffer.push(...filtered);

      if (piEvent.type === 'agent_end') {
        // Re-emit any pending events (HITL confirm, max-iters) as part of this run
        // These events go into the buffer so they appear in order
        // Collect final messages
        const messages = this._piAgent.state.messages;
        for (const msg of messages) {
          if (msg.role === 'assistant') {
            const islandMsg = agentMessageToMsg(msg, this.name);
            eventBuffer.push(islandMsg);
          }
        }
      }
    });

    try {
      // Convert inputs to AgentMessage array for prompt()
      const agentMsgs: AgentMessage[] = [];

      if (inputs) {
        const inputMsgs = Array.isArray(inputs) ? inputs : [inputs];
        for (const msg of inputMsgs) {
          // Handle event-type inputs
          if (
            typeof (msg as any).type === 'string' &&
            typeof (msg as any).replyId === 'string'
          ) {
            if ((msg as any).type === EventType.USER_INTERRUPT) {
              this._piAgent.abort();
              this._interrupted = true;
              this._finishedReason = 'interrupted';
              // Emit TOOL_RESULT_END with INTERRUPTED for any blocked ASK tools
              for (const bt of this._blockedTools) {
                this._pendingEvents.push({
                  type: EventType.TOOL_RESULT_END,
                  id: generateId(),
                  createdAt: new Date().toISOString(),
                  metadata: {},
                  replyId,
                  toolCallId: bt.toolCallId,
                  state: 'interrupted',
                } as AgentEvent);
              }
              this._blockedTools = [];
              break;
            }

            if ((msg as any).type === EventType.USER_CONFIRM_RESULT) {
              // Process HITL confirmation
              const confirmEvent = msg as any;
              const confirmResults = confirmEvent.confirmResults ?? [];

              for (const cr of confirmResults) {
                const blockedIdx = this._blockedTools.findIndex(
                  (t) => t.toolCallId === cr.toolCall?.id && t.behavior === 'ASK',
                );
                if (blockedIdx >= 0) {
                  const blocked = this._blockedTools[blockedIdx];
                  if (cr.confirmed) {
                    // Execute the tool and inject result
                    const toolCallId = blocked.toolCallId;
                    const toolCallName = blocked.toolName;

                    // Emit TOOL_RESULT_START
                    this._pendingEvents.push({
                      type: EventType.TOOL_RESULT_START,
                      id: generateId(),
                      createdAt: new Date().toISOString(),
                      metadata: {},
                      replyId,
                      toolCallId,
                      toolCallName,
                    } as AgentEvent);

                    try {
                      const result = await blocked.tool.invoke(blocked.args);
                      let output: string;
                      let toolState = 'success';
                      if (result instanceof ToolChunk) {
                        output = result.content
                          .filter((c: any) => c.type === 'text')
                          .map((c: any) => c.text)
                          .join('\n');
                      } else {
                        const chunks: any[] = [];
                        for await (const chunk of result as AsyncGenerator<any>) {
                          chunks.push(chunk);
                        }
                        const last = chunks[chunks.length - 1];
                        output = last?.content
                          ?.filter((c: any) => c.type === 'text')
                          .map((c: any) => c.text)
                          .join('\n') ?? JSON.stringify(last?.metadata ?? {});
                      }
                      // Inject tool result message
                      this._piAgent.state.messages = [
                        ...this._piAgent.state.messages,
                        {
                          role: 'toolResult',
                          toolCallId,
                          toolName: toolCallName,
                          content: [{ type: 'text', text: output }],
                          isError: false,
                          timestamp: Date.now(),
                        } as any,
                      ];

                      // Emit TOOL_RESULT_END success
                      this._pendingEvents.push({
                        type: EventType.TOOL_RESULT_END,
                        id: generateId(),
                        createdAt: new Date().toISOString(),
                        metadata: {},
                        replyId,
                        toolCallId,
                        state: toolState,
                      } as AgentEvent);
                    } catch (err) {
                      const errorMsg = err instanceof Error ? err.message : String(err);
                      this._piAgent.state.messages = [
                        ...this._piAgent.state.messages,
                        {
                          role: 'toolResult',
                          toolCallId,
                          toolName: toolCallName,
                          content: [{ type: 'text', text: `Error: ${errorMsg}` }],
                          isError: true,
                          timestamp: Date.now(),
                        } as any,
                      ];

                      // Emit TOOL_RESULT_END error
                      this._pendingEvents.push({
                        type: EventType.TOOL_RESULT_END,
                        id: generateId(),
                        createdAt: new Date().toISOString(),
                        metadata: {},
                        replyId,
                        toolCallId,
                        state: 'error',
                      } as AgentEvent);
                    }
                  } else {
                    // Denied — inject error result
                    const toolCallId = blocked.toolCallId;
                    const toolCallName = blocked.toolName;

                    // Emit TOOL_RESULT_START
                    this._pendingEvents.push({
                      type: EventType.TOOL_RESULT_START,
                      id: generateId(),
                      createdAt: new Date().toISOString(),
                      metadata: {},
                      replyId,
                      toolCallId,
                      toolCallName,
                    } as AgentEvent);

                    this._piAgent.state.messages = [
                      ...this._piAgent.state.messages,
                      {
                        role: 'toolResult',
                        toolCallId,
                        toolName: toolCallName,
                        content: [{ type: 'text', text: 'Tool execution denied by user.' }],
                        isError: true,
                        timestamp: Date.now(),
                      } as any,
                    ];

                    // Emit TOOL_RESULT_END denied
                    this._pendingEvents.push({
                      type: EventType.TOOL_RESULT_END,
                      id: generateId(),
                      createdAt: new Date().toISOString(),
                      metadata: {},
                      replyId,
                      toolCallId,
                      state: 'denied',
                    } as AgentEvent);
                  }
                  this._blockedTools.splice(blockedIdx, 1);
                }
              }

              // Continue the agent loop with the injected tool results
              await this._piAgent.continue();
              break;
            }

            continue;
          }

          const agentMsg = msgToAgentMessage(msg as Msg);
          if (agentMsg) {
            agentMsgs.push(agentMsg);
          }
          // Also convert tool results
          const trMsgs = msgToToolResults(msg as Msg);
          for (const tr of trMsgs) {
            agentMsgs.push(tr as unknown as AgentMessage);
          }
        }
      }

      // Start the agent via prompt() — this begins the ReAct loop
      if (agentMsgs.length > 0) {
        await this._piAgent.prompt(agentMsgs);
      }

      // Wait for the agent to finish
      await this._piAgent.waitForIdle();

      // Yield pending events first (HITL tool results, max-iters), then buffered events
      for (const evt of this._pendingEvents) {
        yield evt;
      }
      for (const evt of eventBuffer) {
        yield evt;
      }
    } finally {
      unsubscribe();

      // Emit REPLY_END
      yield {
        type: EventType.REPLY_END,
        id: generateId(),
        createdAt: new Date().toISOString(),
        metadata: {},
        sessionId: this.state.sessionId,
        replyId,
        finishedReason: this._finishedReason,
      } as AgentEvent;

      // Sync state back
      this._syncStateFromPi();
    }
  }

  // ── Legacy API: observe ──────────────────────────────────

  async observe(msgs: Msg | Msg[] | null = null): Promise<void> {
    if (!msgs) return;
    const msgList = Array.isArray(msgs) ? msgs : [msgs];
    for (const msg of msgList) {
      const agentMsg = msgToAgentMessage(msg);
      if (agentMsg) {
        this._piAgent.state.messages = [
          ...this._piAgent.state.messages,
          agentMsg,
        ];
      }
      // Also convert tool results
      const trMsgs = msgToToolResults(msg);
      for (const tr of trMsgs) {
        const current = this._piAgent.state.messages;
        this._piAgent.state.messages = [
          ...current,
          tr as unknown as AgentMessage,
        ];
      }
    }
  }

  // ── Legacy API: compressContext ──────────────────────────

  async compressContext(
    contextConfig: ContextConfig | null = null,
    instructions: unknown = null,
  ): Promise<void> {
    // Delegate to island-agent's existing compression via the legacy model
    const cfg = contextConfig ?? this.contextConfig;
    const messages = this._piAgent.state.messages;
    const msgs = messages
      .map((m) => agentMessageToMsg(m, this.name))
      .filter((m) => m.role !== 'system');

    const estimatedTokens = await this.model.countTokens(msgs, []);
    const threshold = cfg.triggerRatio * this.model.contextSize;

    if (estimatedTokens < threshold) return;

    // For now, use pi-agent-core's built-in compaction if available
    // Otherwise skip (compression will be re-enabled with pi-agent-core's compaction module)
    if (this._compressContextMws.length > 0) {
      // Execute middleware chain for compression
      for (const mw of this._compressContextMws) {
        try {
          await (mw as any).onCompressContext?.(
            { name: this.name, state: this.state },
            { contextConfig: cfg, instructions },
            async () => {},
          );
        } catch {
          // Skip failed compression middleware
        }
      }
    }
  }

  // ── State sync ───────────────────────────────────────────

  private _syncStateFromPi(): void {
    const piState = this._piAgent.state;
    const msgs = piState.messages.map((m) => agentMessageToMsg(m, this.name));
    this.state.context = msgs;
  }

  // ── Hook builders ────────────────────────────────────────

  private _buildTransformContext() {
    const self = this;
    return async (messages: AgentMessage[], _signal?: AbortSignal): Promise<AgentMessage[]> => {
      // Apply compressContext middlewares
      for (const mw of self._compressContextMws) {
        try {
          const handler = (mw as any).onCompressContext;
          if (handler) {
            await handler(
              { name: self.name, state: self.state },
              { contextConfig: self.contextConfig, instructions: null },
              async (_kw: Record<string, unknown>) => {},
            );
          }
        } catch {
          // Continue on compression error
        }
      }
      return messages;
    };
  }

  private _buildBeforeToolCall() {
    const self = this;
    return async (context: BeforeToolCallContext, _signal?: AbortSignal): Promise<BeforeToolCallResult | undefined> => {
      const { toolCall, args } = context;

      // Find the original ToolBase from the toolkit
      const tool = await self.toolkit.getTool(toolCall.name);
      if (!tool) return undefined;

      // Check permission
      const decision: PermissionDecision = await self._permissionEngine.checkPermission(
        tool as any,
        (args ?? {}) as Record<string, unknown>,
      );

      if (decision.behavior === PermissionBehavior.DENY) {
        self._blockedTools.push({
          toolCallId: toolCall.id,
          toolName: toolCall.name,
          args: (args ?? {}) as Record<string, unknown>,
          tool: tool as ToolBase,
          contentIndex: 0,
          behavior: 'DENY',
        });
        return {
          block: true,
          reason: decision.message || 'Tool execution denied by permission engine.',
        };
      }

      if (decision.behavior === PermissionBehavior.ASK) {
        self._blockedTools.push({
          toolCallId: toolCall.id,
          toolName: toolCall.name,
          args: (args ?? {}) as Record<string, unknown>,
          tool: tool as ToolBase,
          contentIndex: 0,
          behavior: 'ASK',
        });
        return {
          block: true,
          reason: `Tool "${toolCall.name}" requires user confirmation.`,
        };
      }

      // ALLOW or PASSTHROUGH → allow execution
      return undefined;
    };
  }

  private _buildAfterToolCall() {
    const self = this;
    return async (context: AfterToolCallContext, _signal?: AbortSignal): Promise<AfterToolCallResult | undefined> => {
      // Detect tool errors from the result (pi-agent-core doesn't auto-detect)
      const resultDetails = (context.result as any)?.details;
      const isError = resultDetails?.error !== undefined;

      // Apply acting middlewares post-execution
      for (const mw of self._actingMws) {
        try {
          const handler = (mw as any).onActing;
          if (handler) {
            const toolCallBlock = {
              type: 'tool_call' as const,
              id: context.toolCall.id,
              name: context.toolCall.name,
              input: JSON.stringify(context.args),
              state: 'ALLOWED' as const,
            };
            await handler(
              { name: self.name, state: self.state },
              { toolCall: toolCallBlock },
              async function* () {
                yield context.result;
              },
            ).next();
          }
        } catch {
          // Continue on middleware error
        }
      }

      if (isError) {
        return { isError: true } as AfterToolCallResult;
      }
      return undefined;
    };
  }

  private _buildShouldStopAfterTurn() {
    const self = this;
    return async (): Promise<boolean> => {
      self._turnCount++;

      const maxIters = self.reactConfig.maxIters;
      if (maxIters > 0 && self._turnCount >= maxIters) {
        self._pendingEvents.push({
          type: EventType.EXCEED_MAX_ITERS,
          id: generateId(),
          createdAt: new Date().toISOString(),
          metadata: {},
          replyId: self._eventAdapterState.blockState?.replyId ?? self.state.replyId,
          name: self.name,
        } as AgentEvent);
        return true;
      }

      if (self._blockedTools.length > 0) {
        const bs = self._eventAdapterState.blockState;
        const replyId = bs?.replyId ?? self.state.replyId;

        // Separate ASK (HITL confirm) from DENY
        const askTools = self._blockedTools.filter((t) => t.behavior === 'ASK');
        const denyTools = self._blockedTools.filter((t) => t.behavior === 'DENY');

        // Emit REQUIRE_USER_CONFIRM for ASK tools
        if (askTools.length > 0) {
          self._pendingEvents.push({
            type: EventType.REQUIRE_USER_CONFIRM,
            id: generateId(),
            createdAt: new Date().toISOString(),
            metadata: {},
            replyId,
            toolCalls: askTools.map((t) => ({
              type: 'tool_call' as const,
              id: t.toolCallId,
              name: t.toolName,
              input: JSON.stringify(t.args),
              state: ToolCallState.PENDING,
            })),
          } as AgentEvent);
        }

        // Emit TOOL_RESULT_END (DENIED) for DENY tools
        for (const t of denyTools) {
          self._pendingEvents.push({
            type: EventType.TOOL_RESULT_END,
            id: generateId(),
            createdAt: new Date().toISOString(),
            metadata: {},
            replyId,
            toolCallId: t.toolCallId,
            state: 'denied',
          } as AgentEvent);
        }
        self._finishedReason = askTools.length > 0
          ? ReplyEndReason.INTERRUPTED
          : ReplyEndReason.EXCEED_MAX_ITERS;

        return true;
      }

      return false;
    };
  }

  // ── Legacy model fallback stream ─────────────────────────

  private _createLegacyStreamFn() {
    const self = this;
    return function legacyStream(
      _model: Model<Api>,
      context: { systemPrompt?: string; messages: Message[]; tools?: any[] },
      options?: SimpleStreamOptions,
    ) {
      const stream = createAssistantMessageEventStream();
      const signal = options?.signal as AbortSignal | undefined;

      // Run model call asynchronously and push events + done
      (async () => {
        try {
          // Build island-agent Msg list: system prompt + converted messages
          const msgs: Msg[] = [];
          if (context.systemPrompt) {
            msgs.push(new Msg({
              name: 'system',
              content: [{ type: 'text' as const, text: context.systemPrompt, id: generateId() }],
              role: 'system',
              id: generateId(),
            }));
          }
          for (const m of context.messages) {
            msgs.push(agentMessageToMsg(m as unknown as AgentMessage, self.name));
          }

          // Gather tool schemas from the toolkit
          const toolSchemas = await self.toolkit.getToolSchemas(
            self.state.toolContext.activatedGroups,
          );

          // Add skill instructions to system prompt
          const skillInstructions = await self.toolkit.getSkillInstructions(
            self.state.toolContext.activatedGroups,
          );
          if (skillInstructions) {
            const sysIdx = msgs.findIndex((m) => m.role === 'system');
            if (sysIdx >= 0 && msgs[sysIdx].content[0]?.type === 'text') {
              (msgs[sysIdx].content[0] as any).text += '\n' + skillInstructions;
            }
          }

          const result = await self.model.call(msgs, toolSchemas, undefined, signal);

          if (Symbol.asyncIterator in Object(result)) {
            // Streaming response
            const gen = result as AsyncGenerator<ChatResponse, void, unknown>;
            let accText = '';
            const accToolCalls: Map<number, { id: string; name: string; arguments: Record<string, unknown> }> = new Map();

            for await (const chunk of gen) {
              for (const block of chunk.content) {
                if (block.type === 'text') {
                  accText += (block as any).text;
                } else if (block.type === 'tool_call') {
                  const tc = block as any;
                  accToolCalls.set(chunk.content.indexOf(block), {
                    id: tc.id,
                    name: tc.name,
                    arguments: typeof tc.input === 'string' ? JSON.parse(tc.input) : (tc.input || {}),
                  });
                }
              }
            }

            const finalContent: any[] = [];
            if (accText) {
              finalContent.push({ type: 'text', text: accText });
            }
            for (const [, tc] of accToolCalls) {
              finalContent.push({
                type: 'toolCall',
                id: tc.id,
                name: tc.name,
                arguments: tc.arguments,
              });
            }

            stream.push({
              type: 'done',
              reason: 'stop',
              message: {
                role: 'assistant',
                content: finalContent,
                api: 'openai-completions',
                provider: 'openai',
                model: self.model.model,
                usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
                stopReason: 'stop',
                timestamp: Date.now(),
              },
            });
          } else {
            // Non-streaming response
            const resp = result as ChatResponse;
            const content: any[] = [];
            for (const block of resp.content) {
              if (block.type === 'text') {
                content.push({ type: 'text', text: (block as any).text });
              } else if (block.type === 'tool_call') {
                const tc = block as any;
                content.push({
                  type: 'toolCall',
                  id: tc.id,
                  name: tc.name,
                  arguments: typeof tc.input === 'string' ? JSON.parse(tc.input) : (tc.input || {}),
                });
              }
            }

            stream.push({
              type: 'done',
              reason: 'stop',
              message: {
                role: 'assistant',
                content,
                api: 'openai-completions',
                provider: 'openai',
                model: self.model.model,
                usage: { input: resp.usage?.inputTokens ?? 0, output: resp.usage?.outputTokens ?? 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
                stopReason: 'stop',
                timestamp: Date.now(),
              },
            });
          }
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          stream.push({
            type: 'error',
            reason: 'error',
            error: {
              role: 'assistant',
              content: [],
              api: 'openai-completions',
              provider: 'openai',
              model: self.model.model,
              usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
              stopReason: 'error',
              errorMessage: message,
              timestamp: Date.now(),
            },
          });
        }
      })();

      return stream;
    };
  }
}
