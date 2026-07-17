/**
 * MiddlewareBase — core middleware interface for the AgentScope Onion Pattern.
 * Port of agentscope.middleware._base
 *
 * Each hook is optional — only implement the ones you need. The middleware
 * system detects which hooks are overridden at runtime via isImplemented().
 *
 * **Onion Pattern Hooks** (before/after logic around a handler):
 * - onReply       — wraps the entire reply process
 * - onReasoning   — wraps the reasoning/model-call phase
 * - onActing      — wraps individual tool-call execution
 * - onModelCall   — wraps the raw model API call
 * - onCompressContext — wraps the context-compression step
 *
 * **Transformer Pattern Hook** (sequential pipeline):
 * - onSystemPrompt — transforms the system prompt string
 */

import type { Msg } from '../message/msg.js';
import type { ToolCallBlock } from '../types/content-block.js';
import type { AgentEvent } from '../types/event.js';
import type { ChatResponse } from '../model/response.js';
import type { ToolBase } from '../tool/base.js';
import type { ToolChunk } from '../tool/response.js';

// ─── Forward references ────────────────────────────────────────
// These will be imported from their actual modules once those exist.
// eslint-disable-next-line @typescript-eslint/no-empty-interface
export interface Agent {
  name: string;
  state: AgentState;
  toolkit?: unknown;
  model?: unknown;
}

/**
 * Minimal agent state interface used by middleware hooks.
 * The full AgentState lives in the agent module (Phase 9).
 */
export interface AgentState {
  sessionId: string;
  replyId: string;
  context: Msg[];
  curIter: number;
  middleContext: Record<string, Record<string, number>>;
}

// eslint-disable-next-line @typescript-eslint/no-empty-interface
export interface BackendBase {}

// ─── NextHandler type aliases ──────────────────────────────────

/** Handler that receives kwargs and returns an async generator. */
type AsyncGenHandler = (
  inputKwargs: Record<string, unknown>,
) => AsyncGenerator<unknown, void, unknown>;

/** Handler that receives kwargs and returns a model response or stream. */
type ModelCallHandler = (
  inputKwargs: Record<string, unknown>,
) => Promise<ChatResponse | AsyncGenerator<ChatResponse, void, unknown>>;

/** Handler that returns a promise (for compress-context). */
type PromiseHandler = (
  inputKwargs: Record<string, unknown>,
) => Promise<void>;

// ─── MiddlewareBase ─────────────────────────────────────────────

export abstract class MiddlewareBase {
  /**
   * Check if a hook method is implemented (overridden) in a subclass.
   *
   * @param hookName — Name of the hook method to check.
   * @returns True when the hook is overridden.
   */
  isImplemented(hookName: string): boolean {
    const baseMethod = (MiddlewareBase.prototype as unknown as Record<string, unknown>)[hookName];
    const subMethod = (Object.getPrototypeOf(this) as unknown as Record<string, unknown>)[hookName];
    return baseMethod !== subMethod;
  }

  // ── onReply ───────────────────────────────────────────────────

  /**
   * Intercept the entire reply process.
   *
   * @param agent — The agent executing this middleware.
   * @param inputKwargs — Dictionary containing `inputs` (Msg | Msg[] | UserConfirmResultEvent | ExternalExecutionResultEvent | null).
   * @param nextHandler — Callable that executes the next middleware or original reply.
   * @yields AgentEvent | Msg — Events or messages from the reply.
   */
  async *onReply(
    agent: Agent,
    inputKwargs: Record<string, unknown>,
    nextHandler: AsyncGenHandler,
  ): AsyncGenerator<Msg | AgentEvent, void, unknown> {
    throw new Error(
      `${this.constructor.name} does not implement onReply`,
    );
    yield undefined as unknown as Msg | AgentEvent;
  }

  // ── onReasoning ───────────────────────────────────────────────

  /**
   * Intercept the reasoning / model-call phase.
   *
   * @param agent — The agent executing this middleware.
   * @param inputKwargs — Dictionary containing `toolChoice`.
   * @param nextHandler — Callable that executes the next middleware or original reasoning.
   * @yields Events from the reasoning process.
   */
  async *onReasoning(
    agent: Agent,
    inputKwargs: Record<string, unknown>,
    nextHandler: AsyncGenHandler,
  ): AsyncGenerator<unknown, void, unknown> {
    throw new Error(
      `${this.constructor.name} does not implement onReasoning`,
    );
    yield undefined;
  }

  // ── onActing ──────────────────────────────────────────────────

  /**
   * Intercept the raw tool execution phase.
   *
   * @param agent — The agent executing this middleware.
   * @param inputKwargs — Dictionary containing `toolCall` (ToolCallBlock).
   * @param nextHandler — Callable that executes the next middleware or `_actingImpl`.
   * @yields ToolChunk — Streaming chunks from tool execution.
   */
  async *onActing(
    agent: Agent,
    inputKwargs: Record<string, unknown>,
    nextHandler: AsyncGenHandler,
  ): AsyncGenerator<ToolChunk, void, unknown> {
    throw new Error(
      `${this.constructor.name} does not implement onActing`,
    );
    yield undefined as any;
  }

  // ── onModelCall ───────────────────────────────────────────────

  /**
   * Intercept the raw model API call.
   *
   * @param agent — The agent executing this middleware.
   * @param inputKwargs — Dictionary containing `messages`, `tools`, `toolChoice`, `currentModel`.
   * @param nextHandler — Callable that executes the next middleware or original model call.
   * @returns ChatResponse or an async generator of ChatResponse chunks.
   */
  async onModelCall(
    agent: Agent,
    inputKwargs: Record<string, unknown>,
    nextHandler: ModelCallHandler,
  ): Promise<ChatResponse | AsyncGenerator<ChatResponse, void, unknown>> {
    throw new Error(
      `${this.constructor.name} does not implement onModelCall`,
    );
  }

  // ── onCompressContext ─────────────────────────────────────────

  /**
   * Onion hook for `compressContext` in the Agent class.
   *
   * @param agent — The agent executing this middleware.
   * @param inputKwargs — Dictionary containing `contextConfig`, `instructions`.
   * @param nextHandler — Callable that executes the next middleware or original compress.
   */
  async onCompressContext(
    agent: Agent,
    inputKwargs: Record<string, unknown>,
    nextHandler: PromiseHandler,
  ): Promise<void> {
    throw new Error(
      `${this.constructor.name} does not implement onCompressContext`,
    );
  }

  // ── onSystemPrompt ────────────────────────────────────────────

  /**
   * Transform the system prompt (transformer/pipeline pattern).
   *
   * Multiple middlewares are applied sequentially, each receiving the
   * output of the previous one.
   *
   * @param agent — The agent executing this middleware.
   * @param currentPrompt — The current system prompt string.
   * @returns The transformed system prompt.
   */
  async onSystemPrompt(
    agent: Agent,
    currentPrompt: string,
  ): Promise<string> {
    throw new Error(
      `${this.constructor.name} does not implement onSystemPrompt`,
    );
  }

  // ── listTools ─────────────────────────────────────────────────

  /**
   * List available tools provided by this middleware. Optional to implement.
   *
   * @returns A list of tools provided by this middleware.
   */
  async listTools(): Promise<ToolBase[]> {
    return [];
  }

  // ── getMiddlewareKey ─────────────────────────────────────────

  /**
   * Get the unique key for this middleware, used to save middleware states
   * in AgentState instances.
   *
   * @returns The middleware key string.
   */
  async getMiddlewareKey(): Promise<string> {
    return this.constructor.name;
  }
}
