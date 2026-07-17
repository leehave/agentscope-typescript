/**
 * ReplyBudgetControlMiddleware — enforces a weighted token budget per reply.
 * Port of agentscope.middleware._budget
 *
 * Tracks cumulative weighted token usage across all reasoning steps within
 * a single reply. Once the accumulated cost reaches tokenBudget, a hint
 * message is injected into the agent's context and toolChoice is forced to
 * "none".
 */

import { EventType } from '../types/event.js';
import type {
  ReplyStartEvent,
  ReplyEndEvent,
  ModelCallEndEvent,
  AgentEvent,
} from '../types/event.js';
import type { HintBlock } from '../types/content-block.js';
import type { ToolChoice } from '../types/tool.js';
import type { Msg } from '../message/msg.js';
import { AssistantMsg } from '../message/msg.js';
import { MiddlewareBase, type Agent } from './base.js';

// ─── Logger ──────────────────────────────────────────────────

const logger = {
  warn: (msg: string, ...args: unknown[]) => {
    console.warn(`[island-agent] ${msg}`, ...args);
  },
};

// ─── Default hint message ────────────────────────────────────

const _DEFAULT_HINT_MESSAGE = [
  '<system-reminder>You have reached the maximum token budget set by the ',
  'user. Now you MUST wrap up immediately and provide a final ',
  'concluding response without invoking any tools.',
  '</system-reminder>',
].join('');

// ─── ReplyBudgetControlMiddleware ─────────────────────────────

export class ReplyBudgetControlMiddleware extends MiddlewareBase {
  readonly tokenBudget: number;
  readonly inputTokenWeight: number;
  readonly outputTokenWeight: number;
  readonly hintMessage: string;

  constructor(props: {
    tokenBudget: number;
    inputTokenWeight?: number;
    outputTokenWeight?: number;
    hintMessage?: string;
  }) {
    super();
    this.tokenBudget = props.tokenBudget;
    this.inputTokenWeight = props.inputTokenWeight ?? 1;
    this.outputTokenWeight = props.outputTokenWeight ?? 1;
    this.hintMessage = props.hintMessage ?? _DEFAULT_HINT_MESSAGE;
  }

  // ── onReply ─────────────────────────────────────────────────

  override async *onReply(
    agent: Agent,
    inputKwargs: Record<string, unknown>,
    nextHandler: (inputKwargs: Record<string, unknown>) => AsyncGenerator<unknown, void, unknown>,
  ): AsyncGenerator<Msg | AgentEvent, void, unknown> {
    const middlewareKey = await this.getMiddlewareKey();

    for await (const event of nextHandler(inputKwargs)) {
      if (event instanceof Object && 'type' in event) {
        const evt = event as Record<string, unknown>;

        if (evt.type === EventType.REPLY_START) {
          const replyStart = event as ReplyStartEvent;
          if (!agent.state.middleContext[middlewareKey]) {
            agent.state.middleContext[middlewareKey] = {};
          }
          agent.state.middleContext[middlewareKey][replyStart.replyId] = 0;

        } else if (evt.type === EventType.REPLY_END) {
          const replyEnd = event as ReplyEndEvent;
          if (agent.state.middleContext[middlewareKey]) {
            delete agent.state.middleContext[middlewareKey][replyEnd.replyId];
          }

        } else if (evt.type === EventType.MODEL_CALL_END) {
          const modelEnd = event as ModelCallEndEvent;
          if (!agent.state.middleContext[middlewareKey]) {
            agent.state.middleContext[middlewareKey] = {};
          }
          const current = agent.state.middleContext[middlewareKey][modelEnd.replyId] ?? 0;
          agent.state.middleContext[middlewareKey][modelEnd.replyId] = (
            current
            + this.inputTokenWeight * modelEnd.inputTokens
            + this.outputTokenWeight * modelEnd.outputTokens
          );
        }
      }

      yield event as Msg | AgentEvent;
    }
  }

  // ── onReasoning ─────────────────────────────────────────────

  override async *onReasoning(
    agent: Agent,
    inputKwargs: Record<string, unknown>,
    nextHandler: (inputKwargs: Record<string, unknown>) => AsyncGenerator<unknown, void, unknown>,
  ): AsyncGenerator<unknown, void, unknown> {
    const replyId = agent.state.replyId;
    const middlewareKey = await this.getMiddlewareKey();
    const used = agent.state.middleContext[middlewareKey]?.[replyId] ?? 0;

    // Inject hint block if exceeded budget
    if (used >= this.tokenBudget) {
      const hintBlock: HintBlock = {
        type: 'hint',
        hint: this.hintMessage,
        id: '',
        source: null,
      };

      const context = agent.state.context;
      if (
        context.length > 0
        && context[context.length - 1].role === 'assistant'
        && context[context.length - 1].name === agent.name
      ) {
        context[context.length - 1].content.push(hintBlock);
      } else {
        const assistantMsg = AssistantMsg(
          agent.name,
          [hintBlock],
          { id: agent.state.replyId },
        );
        context.push(assistantMsg);
      }

      inputKwargs['toolChoice'] = { mode: 'none' };
    }

    for await (const event of nextHandler(inputKwargs)) {
      yield event;
    }
  }
}
