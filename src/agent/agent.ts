/**
 * Agent — the unified agent class in AgentScope.
 *
 * Delegates the agent execution loop to pi-agent-core via the IslandAgent
 * adapter, while preserving the legacy public API for backward compatibility.
 */

import { IslandAgent } from '../pi-adapter/island-agent-wrapper.js';
import { AgentState } from '../state/state.js';
import { ContextConfig, ReActConfig, ModelConfig } from './config.js';
import { Toolkit } from '../tool/toolkit.js';
import { MiddlewareBase } from '../middleware/base.js';
import { Msg } from '../message/msg.js';
import type { ContentBlock } from '../types/content-block.js';
import { EventType, ReplyEndReason, type AgentEvent } from '../types/event.js';
import type { Offloader } from '../workspace/index.js';
import { generateId } from '../utils/id.js';
import type { ChatModelBase } from '../model/base.js';

/**
 * The unified agent class in AgentScope.
 *
 * Manages a conversation loop with model calls, tool execution,
 * permission checking, context compression, and middleware hooks.
 * Delegates core execution to pi-agent-core via IslandAgent.
 */
export class Agent {
  /** The agent identifier. */
  readonly name: string;

  /** The agent state. */
  state: AgentState;

  /** The chat model/LLM used for this agent. */
  model: ChatModelBase;

  /** The toolkit for tool registration and execution. */
  toolkit: Toolkit;

  /** The offloader for compressed contexts and tool results. */
  offloader: Offloader | null;

  /** The model config (fallback, retries). */
  modelConfig: ModelConfig;

  /** The context config (compression thresholds). */
  contextConfig: ContextConfig;

  /** The ReAct config (iteration limits, interruption handling). */
  reactConfig: ReActConfig;

  /** Internal IslandAgent wrapper that delegates to pi-agent-core. */
  private _wrapper: IslandAgent;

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
    this.model = opts.model;
    this.state = opts.state ?? new AgentState();
    this.toolkit = opts.toolkit ?? new Toolkit();
    this.offloader = opts.offloader ?? null;
    this.modelConfig = opts.modelConfig ?? new ModelConfig();
    this.contextConfig = opts.contextConfig
      ? Object.assign(new ContextConfig(), opts.contextConfig)
      : new ContextConfig();
    this.reactConfig = opts.reactConfig ?? new ReActConfig();

    this._wrapper = new IslandAgent({
      name: opts.name,
      systemPrompt: opts.systemPrompt,
      model: opts.model,
      toolkit: opts.toolkit,
      middlewares: opts.middlewares,
      state: this.state,
      offloader: opts.offloader,
      modelConfig: this.modelConfig,
      contextConfig: this.contextConfig,
      reactConfig: this.reactConfig,
    });
  }

  // ── Public API ─────────────────────────────────────────

  /**
   * Reply to the given inputs, consuming all streamed events.
   */
  async reply(
    inputs: Msg | Msg[] | AgentEvent | null = null,
  ): Promise<Msg> {
    return this._wrapper.reply(inputs as Msg | Msg[] | null);
  }

  /**
   * Stream the reply as agent events.
   */
  async *replyStream(
    inputs: Msg | Msg[] | AgentEvent | null = null,
  ): AsyncGenerator<AgentEvent | Msg, void, undefined> {
    // Handle HITL event types that IslandAgent doesn't natively support
    if (inputs !== null && inputs !== undefined && typeof (inputs as any).type === 'string') {
      const evtType = (inputs as any).type;

      if (evtType === EventType.USER_INTERRUPT) {
        // Only handle interrupt if there are pending blocked tools
        const blockedTools: Array<any> = (this._wrapper as any)._blockedTools ?? [];
        if (blockedTools.length > 0) {
          this._wrapper.state.replyId = generateId();
          const replyId = this._wrapper.state.replyId;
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

          // Emit TOOL_RESULT_END with INTERRUPTED for pending blocked tools
          for (const bt of blockedTools) {
            yield {
              type: EventType.TOOL_RESULT_END,
              id: generateId(),
              createdAt: new Date().toISOString(),
              metadata: {},
              replyId,
              toolCallId: bt.toolCallId,
              state: 'interrupted',
            } as AgentEvent;
          }
          // Clear blocked tools
          (this._wrapper as any)._blockedTools = [];

          yield {
            type: EventType.REPLY_END,
            id: generateId(),
            createdAt: new Date().toISOString(),
            metadata: {},
            sessionId: this.state.sessionId,
            replyId,
            finishedReason: ReplyEndReason.INTERRUPTED,
          } as AgentEvent;
        }
        return;
      }

      // For UserConfirmResult / ExternalExecutionResult, delegate to wrapper
      if (evtType === EventType.USER_CONFIRM_RESULT || evtType === EventType.EXTERNAL_EXECUTION_RESULT) {
        yield* this._wrapper.replyStream(inputs as any);
        return;
      }
    }

    yield* this._wrapper.replyStream(inputs as Msg | Msg[] | null);
  }

  /**
   * Receive external observation message(s) and save them into context.
   */
  async observe(msgs: Msg | Msg[] | null = null): Promise<void> {
    if (!msgs) return;
    const msgList = Array.isArray(msgs) ? [...msgs] : [msgs];
    for (const msg of msgList) {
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
    }
    await this._wrapper.observe(msgs);
  }

  /**
   * Compress the agent's context if the token count exceeds the threshold.
   */
  async compressContext(
    contextConfig: ContextConfig | null = null,
    instructions: unknown = null,
  ): Promise<void> {
    await this._wrapper.compressContext(contextConfig, instructions);
  }
}
