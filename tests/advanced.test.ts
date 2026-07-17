/**
 * Advanced integration tests for the Agent class.
 * Covers: HITL denial, permission denied, user interrupt, context compression, streaming.
 */

import { describe, it, expect } from 'vitest';
import { Agent } from '../src/agent/agent.js';
import { AgentState } from '../src/state/state.js';
import { Toolkit, ToolBase, ToolChunk } from '../src/tool/index.js';
import { ChatModelBase } from '../src/model/base.js';
import { ChatResponse } from '../src/model/response.js';
import { PermissionDecision } from '../src/permission/decision.js';
import { PermissionContext } from '../src/permission/context.js';
import { PermissionBehavior } from '../src/permission/types.js';
import { MiddlewareBase } from '../src/middleware/base.js';
import {
  createTextBlock,
  ToolCallBlock,
  ToolCallState,
  ToolResultState,
} from '../src/types/content-block.js';
import { FinishedReason } from '../src/types/model.js';
import { EventType, ReplyEndReason } from '../src/types/event.js';
import type {
  UserConfirmResultEvent,
  UserInterruptEvent,
} from '../src/types/event.js';
import { generateId } from '../src/utils/id.js';
import { Msg, UserMsg, AssistantMsg } from '../src/message/msg.js';

// ─── Shared mock tools ──────────────────────────────────────

class MockAskTool extends ToolBase {
  name = 'ask_tool';
  description = 'A tool that requires user confirmation';
  inputSchema: Record<string, unknown> = {
    type: 'object',
    properties: { msg: { type: 'string' } },
    required: ['msg'],
  };
  isConcurrencySafe = true;
  isReadOnly = true;
  isExternalTool = false;
  isMcp = false;

  async checkPermissions(
    _input: Record<string, unknown>,
    _ctx: PermissionContext,
  ): Promise<PermissionDecision> {
    return new PermissionDecision({
      behavior: PermissionBehavior.ASK,
      message: 'Need confirmation',
    });
  }

  async call(
    kwargs: Record<string, unknown>,
  ): Promise<ToolChunk | AsyncGenerator<ToolChunk, void, unknown>> {
    return new ToolChunk({
      content: [createTextBlock(`Executed ask_tool: ${kwargs.msg ?? 'none'}`)],
      state: ToolResultState.SUCCESS,
      isLast: true,
    });
  }
}

class MockDenyTool extends ToolBase {
  name = 'deny_tool';
  description = 'A tool that permission is always denied';
  inputSchema: Record<string, unknown> = {
    type: 'object',
    properties: { input: { type: 'string' } },
    required: ['input'],
  };
  isConcurrencySafe = true;
  isReadOnly = true;
  isExternalTool = false;
  isMcp = false;

  async checkPermissions(
    _input: Record<string, unknown>,
    _ctx: PermissionContext,
  ): Promise<PermissionDecision> {
    return new PermissionDecision({
      behavior: PermissionBehavior.DENY,
      message: 'This tool is not allowed.',
    });
  }

  async call(
    _kwargs: Record<string, unknown>,
  ): Promise<ToolChunk | AsyncGenerator<ToolChunk, void, unknown>> {
    return new ToolChunk({
      content: [createTextBlock('Should never reach here')],
      state: ToolResultState.SUCCESS,
      isLast: true,
    });
  }
}

// ─── Mock Model ────────────────────────────────────────────

class MockModel extends ChatModelBase {
  responses: (ChatResponse | Error)[];
  callHistory: { messages: Msg[]; tools?: Record<string, unknown>[] }[] = [];
  cnt = 0;

  constructor(responses: (ChatResponse | Error)[]) {
    super({
      credential: { apiKey: 'mock' },
      model: 'mock-model',
      stream: false,
      contextSize: 10000,
    });
    this.responses = responses;
  }

  setResponses(responses: (ChatResponse | Error)[]): void {
    this.responses = responses;
    this.cnt = 0;
    this.callHistory = [];
  }

  protected async _callApi(
    _modelName: string,
    messages: Msg[],
    _tools?: Record<string, unknown>[],
    _toolChoice?: any,
    _signal?: AbortSignal,
  ): Promise<ChatResponse | AsyncGenerator<ChatResponse, void, unknown>> {
    this.callHistory.push({ messages: [...messages], tools: _tools });
    const idx = this.cnt;
    this.cnt++;
    const response = this.responses[idx];
    if (response instanceof Error) {
      throw response;
    }
    if (response !== undefined) {
      return response;
    }
    return new ChatResponse({
      content: [],
      finishedReason: FinishedReason.COMPLETED,
    });
  }
}

// ─── Helpers ────────────────────────────────────────────────

function createToolCallBlock(
  id: string,
  name: string,
  input: Record<string, unknown>,
  state: ToolCallState = ToolCallState.PENDING,
): ToolCallBlock {
  return { type: 'tool_call', id, name, input: JSON.stringify(input), state };
}

function findEventTypes(events: any[], targetType: string): any[] {
  return events.filter((e: any) => e.type === targetType);
}

// ─── 1. HITL Denial ──────────────────────────────────────

describe('HITL Denial', () => {
  it('should handle user denying a tool permission request', async () => {
    const tcId = generateId();
    const model = new MockModel([
      new ChatResponse({
        content: [createToolCallBlock(tcId, 'ask_tool', { msg: 'hello' })],
        finishedReason: FinishedReason.COMPLETED,
      }),
    ]);

    const toolkit = new Toolkit({ tools: [new MockAskTool()] });
    const agent = new Agent({
      name: 'hitl-deny-agent',
      systemPrompt: 'You are an assistant.',
      model,
      toolkit,
      state: new AgentState(),
    });

    // Step 1: Agent yields REQUIRE_USER_CONFIRM
    const events1: any[] = [];
    for await (const evt of agent.replyStream(
      UserMsg('user', 'Run the tool please.'),
    )) {
      events1.push(evt);
    }

    const confirmEvents = events1.filter(
      (e: any) => e.type === EventType.REQUIRE_USER_CONFIRM,
    );
    expect(confirmEvents.length).toBe(1);
    const replyId = confirmEvents[0].replyId;

    // Step 2: User denies the tool call
    const denyEvent: UserConfirmResultEvent = {
      type: EventType.USER_CONFIRM_RESULT,
      id: generateId(),
      createdAt: new Date().toISOString(),
      metadata: {},
      replyId,
      confirmResults: [
        {
          confirmed: false,
          toolCall: confirmEvents[0].toolCalls[0],
        },
      ],
    };

    const events2: any[] = [];
    for await (const evt of agent.replyStream(denyEvent)) {
      events2.push(evt);
    }

    const toolResultEnds = events2.filter(
      (e: any) => e.type === EventType.TOOL_RESULT_END,
    );
    expect(toolResultEnds.length).toBe(1);
    expect(toolResultEnds[0].state).toBe(ToolResultState.DENIED);

    const replyEndEvents = events2.filter(
      (e: any) => e.type === EventType.REPLY_END,
    );
    expect(replyEndEvents.length).toBe(1);
  }, 10000);
});

// ─── 2. Permission Denied ──────────────────────────────────

describe('Permission Denied', () => {
  it('should reject tool execution when permission is DENY', async () => {
    const tcId = generateId();
    const model = new MockModel([
      new ChatResponse({
        content: [createToolCallBlock(tcId, 'deny_tool', { input: 'secret' })],
        finishedReason: FinishedReason.COMPLETED,
      }),
    ]);

    const toolkit = new Toolkit({ tools: [new MockDenyTool()] });
    const agent = new Agent({
      name: 'deny-agent',
      systemPrompt: 'You are an assistant.',
      model,
      toolkit,
      state: new AgentState(),
    });

    const events: any[] = [];
    for await (const evt of agent.replyStream(
      UserMsg('user', 'Use the deny tool.'),
    )) {
      events.push(evt);
    }

    // Should NOT emit REQUIRE_USER_CONFIRM — permission is auto-denied
    const confirmEvents = findEventTypes(events, EventType.REQUIRE_USER_CONFIRM);
    expect(confirmEvents.length).toBe(0);

    // Should have TOOL_RESULT_END with DENIED state
    const toolResultEnds = findEventTypes(events, EventType.TOOL_RESULT_END);
    expect(toolResultEnds.length).toBe(1);
    expect(toolResultEnds[0].state).toBe(ToolResultState.DENIED);

    // Agent cannot continue without more model responses
    const replyEndEvents = findEventTypes(events, EventType.REPLY_END);
    expect(replyEndEvents.length).toBe(1);
    expect(replyEndEvents[0].finishedReason).toBe(ReplyEndReason.EXCEED_MAX_ITERS);
  }, 10000);
});

// ─── 3. User Interrupt ─────────────────────────────────────

describe('User Interrupt', () => {
  it('should interrupt pending tool calls and emit INTERRUPTED', async () => {
    const tcId = generateId();
    const model = new MockModel([
      new ChatResponse({
        content: [createToolCallBlock(tcId, 'ask_tool', { msg: 'hello' })],
        finishedReason: FinishedReason.COMPLETED,
      }),
    ]);

    const toolkit = new Toolkit({ tools: [new MockAskTool()] });
    const agent = new Agent({
      name: 'interrupt-agent',
      systemPrompt: 'You are an assistant.',
      model,
      toolkit,
      state: new AgentState(),
    });

    // Step 1: First call yields REQUIRE_USER_CONFIRM
    const events1: any[] = [];
    for await (const evt of agent.replyStream(
      UserMsg('user', 'Run the tool.'),
    )) {
      events1.push(evt);
    }

    const confirmEvents = events1.filter(
      (e: any) => e.type === EventType.REQUIRE_USER_CONFIRM,
    );
    expect(confirmEvents.length).toBe(1);
    const replyId = confirmEvents[0].replyId;

    // Step 2: Send interrupt
    const interruptEvent: UserInterruptEvent = {
      type: EventType.USER_INTERRUPT,
      id: generateId(),
      createdAt: new Date().toISOString(),
      metadata: {},
      replyId,
    };

    const events2: any[] = [];
    for await (const evt of agent.replyStream(interruptEvent)) {
      events2.push(evt);
    }

    // Tool call closed with INTERRUPTED state
    const toolResultEnds = findEventTypes(events2, EventType.TOOL_RESULT_END);
    expect(toolResultEnds.length).toBe(1);
    expect(toolResultEnds[0].state).toBe(ToolResultState.INTERRUPTED);

    // REPLY_END with INTERRUPTED reason
    const replyEndEvents = findEventTypes(events2, EventType.REPLY_END);
    expect(replyEndEvents.length).toBe(1);
    expect(replyEndEvents[0].finishedReason).toBe('interrupted');
  }, 10000);

  it('should handle clean interrupt with no pending tool calls', async () => {
    const model = new MockModel([
      new ChatResponse({
        content: [createTextBlock('Hello!')],
        finishedReason: FinishedReason.COMPLETED,
      }),
    ]);

    const toolkit = new Toolkit({ tools: [] });
    const agent = new Agent({
      name: 'clean-interrupt',
      systemPrompt: 'You are helpful.',
      model,
      toolkit,
      state: new AgentState(),
    });

    // First call completes normally with text response
    const events1: any[] = [];
    for await (const evt of agent.replyStream(
      UserMsg('user', 'Say hello'),
    )) {
      events1.push(evt);
    }

    const replyEnd1 = findEventTypes(events1, EventType.REPLY_END);
    expect(replyEnd1.length).toBe(1);

    // Send interrupt — no pending tool calls, should be graceful
    const interruptEvent: UserInterruptEvent = {
      type: EventType.USER_INTERRUPT,
      id: generateId(),
      createdAt: new Date().toISOString(),
      metadata: {},
      replyId: replyEnd1[0].replyId,
    };

    const events2: any[] = [];
    for await (const evt of agent.replyStream(interruptEvent)) {
      events2.push(evt);
    }

    // No tool results since no pending tools
    const toolResultEnds = findEventTypes(events2, EventType.TOOL_RESULT_END);
    expect(toolResultEnds.length).toBe(0);

    // No REPLY_END since no interruption needed
    const replyEndEvents = findEventTypes(events2, EventType.REPLY_END);
    expect(replyEndEvents.length).toBe(0);
  }, 10000);
});

// ─── 4. Context Compression ────────────────────────────────

describe('Context Compression', () => {
  it('should trigger compressContext middleware during reasoning loop', async () => {
    let compressCalled = false;

    class TrackingCompressionMiddleware extends MiddlewareBase {
      isImplemented(hook: string): boolean {
        return hook === 'onCompressContext';
      }

      async onCompressContext(
        self: any,
        kwargs: Record<string, unknown>,
        next: (...args: unknown[]) => Promise<any>,
      ): Promise<any> {
        compressCalled = true;
        return next(kwargs.contextConfig, kwargs.instructions);
      }
    }

    const tcId = generateId();
    const model = new MockModel([
      new ChatResponse({
        content: [createToolCallBlock(tcId, 'ask_tool', { msg: 'compress' })],
        finishedReason: FinishedReason.COMPLETED,
      }),
      new ChatResponse({
        content: [createTextBlock('Done.')],
        finishedReason: FinishedReason.COMPLETED,
      }),
    ]);

    const toolkit = new Toolkit({ tools: [new MockAskTool()] });
    const agent = new Agent({
      name: 'compress-agent',
      systemPrompt: 'You are helpful.',
      model,
      toolkit,
      state: new AgentState(),
      middlewares: [new TrackingCompressionMiddleware()],
      contextConfig: {
        maxTokens: 100,
        tokenLimitForCompression: 50,
        toolResultLimit: 1000,
      },
    });

    const events1: any[] = [];
    for await (const evt of agent.replyStream(
      UserMsg('user', 'Run compress test'),
    )) {
      events1.push(evt);
    }

    const confirmEvents = findEventTypes(events1, EventType.REQUIRE_USER_CONFIRM);

    if (confirmEvents.length > 0) {
      const confirmEvent: UserConfirmResultEvent = {
        type: EventType.USER_CONFIRM_RESULT,
        id: generateId(),
        createdAt: new Date().toISOString(),
        metadata: {},
        replyId: confirmEvents[0].replyId,
        confirmResults: [
          { confirmed: true, toolCall: confirmEvents[0].toolCalls[0] },
        ],
      };

      const events2: any[] = [];
      for await (const evt of agent.replyStream(confirmEvent)) {
        events2.push(evt);
      }
    }

    expect(compressCalled).toBe(true);
  }, 15000);

  it('should handle compressContext via direct call gracefully', async () => {
    const model = new MockModel([
      new ChatResponse({
        content: [createTextBlock('Simple response')],
        finishedReason: FinishedReason.COMPLETED,
      }),
    ]);

    const agent = new Agent({
      name: 'direct-compress',
      systemPrompt: 'You are helpful.',
      model,
      toolkit: new Toolkit({ tools: [] }),
      state: new AgentState(),
      contextConfig: {
        maxTokens: 100,
        tokenLimitForCompression: 50,
        toolResultLimit: 1000,
      },
    });

    // Add some messages to the context then compress directly
    agent.state.context.push(UserMsg('user', 'Hello'));
    agent.state.context.push(AssistantMsg('direct-compress', 'Hi there!'));
    agent.state.context.push(UserMsg('user', 'How are you?'));
    agent.state.context.push(AssistantMsg('direct-compress', 'I am fine, thank you!'));

    await expect(agent.compressContext()).resolves.toBeUndefined();
  }, 10000);
});

// ─── 5. Streaming Model ────────────────────────────────────

describe('Streaming Model', () => {
  it('should handle a streaming model that returns AsyncGenerator', async () => {
    class StreamingModel extends ChatModelBase {
      constructor() {
        super({
          credential: { apiKey: 'mock' },
          model: 'streaming-model',
          stream: true,
          contextSize: 10000,
        });
      }

      protected async _callApi(
        _modelName: string,
        _messages: Msg[],
        _tools?: Record<string, unknown>[],
        _toolChoice?: any,
        _signal?: AbortSignal,
      ): Promise<ChatResponse | AsyncGenerator<ChatResponse, void, unknown>> {
        async function* stream(): AsyncGenerator<ChatResponse, void, unknown> {
          yield new ChatResponse({
            content: [createTextBlock('Hello')],
            isLast: false,
            finishedReason: FinishedReason.COMPLETED,
          });
          yield new ChatResponse({
            content: [createTextBlock(' World')],
            isLast: false,
            finishedReason: FinishedReason.COMPLETED,
          });
          yield new ChatResponse({
            content: [createTextBlock(' from')],
            isLast: false,
            finishedReason: FinishedReason.COMPLETED,
          });
          yield new ChatResponse({
            content: [createTextBlock(' streaming!')],
            isLast: true,
            usage: { inputTokens: 5, outputTokens: 10 },
            finishedReason: FinishedReason.COMPLETED,
          });
        }
        return stream();
      }
    }

    const model = new StreamingModel();
    const agent = new Agent({
      name: 'stream-agent',
      systemPrompt: 'You are a helpful assistant.',
      model,
      toolkit: new Toolkit({ tools: [] }),
      state: new AgentState(),
    });

    const events: any[] = [];
    for await (const evt of agent.replyStream(
      UserMsg('user', 'Say hello'),
    )) {
      events.push(evt);
    }

    // Text block streaming events
    const textStartEvents = findEventTypes(events, EventType.TEXT_BLOCK_START);
    const textDeltaEvents = findEventTypes(events, EventType.TEXT_BLOCK_DELTA);
    const textEndEvents = findEventTypes(events, EventType.TEXT_BLOCK_END);
    expect(textStartEvents.length).toBe(1);
    expect(textDeltaEvents.length).toBeGreaterThan(0);
    expect(textEndEvents.length).toBe(1);

    // Model call events
    const modelCallStarts = findEventTypes(events, EventType.MODEL_CALL_START);
    const modelCallEnds = findEventTypes(events, EventType.MODEL_CALL_END);
    expect(modelCallStarts.length).toBe(1);
    expect(modelCallEnds.length).toBe(1);

    // Reply completed
    const replyEndEvents = findEventTypes(events, EventType.REPLY_END);
    expect(replyEndEvents.length).toBe(1);

    // Final message contains full streamed text
    const finalMsgs = events.filter((e: any) => e.role === 'assistant' && !e.type);
    expect(finalMsgs.length).toBe(1);
    const fullText = finalMsgs[0].getTextContent();
    expect(fullText).toContain('Hello');
    expect(fullText).toContain('streaming');
  }, 10000);

  it('should handle streaming model with tool calls', async () => {
    class StreamingToolModel extends ChatModelBase {
      private callCount = 0;

      constructor() {
        super({
          credential: { apiKey: 'mock' },
          model: 'streaming-tool-model',
          stream: true,
          contextSize: 10000,
        });
      }

      protected async _callApi(
        _modelName: string,
        _messages: Msg[],
        _tools?: Record<string, unknown>[],
        _toolChoice?: any,
        _signal?: AbortSignal,
      ): Promise<ChatResponse | AsyncGenerator<ChatResponse, void, unknown>> {
        this.callCount++;
        if (this.callCount <= 1) {
          async function* stream1(): AsyncGenerator<ChatResponse, void, unknown> {
            const tcId = generateId();
            yield new ChatResponse({
              content: [{
                type: 'tool_call' as const,
                id: tcId,
                name: 'ask_tool',
                input: '{"msg": "stream test"}',
                state: ToolCallState.PENDING,
              }],
              isLast: true,
              usage: { inputTokens: 10, outputTokens: 5 },
              finishedReason: FinishedReason.COMPLETED,
            });
          }
          return stream1();
        }

        async function* stream2(): AsyncGenerator<ChatResponse, void, unknown> {
          yield new ChatResponse({
            content: [createTextBlock('Tool executed. All done.')],
            isLast: true,
            usage: { inputTokens: 15, outputTokens: 8 },
            finishedReason: FinishedReason.COMPLETED,
          });
        }
        return stream2();
      }
    }

    const model = new StreamingToolModel();
    const toolkit = new Toolkit({ tools: [new MockAskTool()] });
    const agent = new Agent({
      name: 'stream-tool-agent',
      systemPrompt: 'You are helpful.',
      model,
      toolkit,
      state: new AgentState(),
    });

    // Step 1: Require user confirmation for tool
    const events1: any[] = [];
    for await (const evt of agent.replyStream(
      UserMsg('user', 'Run streaming tool'),
    )) {
      events1.push(evt);
    }

    const confirmEvents = findEventTypes(events1, EventType.REQUIRE_USER_CONFIRM);
    expect(confirmEvents.length).toBe(1);

    // Step 2: Confirm and execute tool
    const confirmEvent: UserConfirmResultEvent = {
      type: EventType.USER_CONFIRM_RESULT,
      id: generateId(),
      createdAt: new Date().toISOString(),
      metadata: {},
      replyId: confirmEvents[0].replyId,
      confirmResults: [
        { confirmed: true, toolCall: confirmEvents[0].toolCalls[0] },
      ],
    };

    const events2: any[] = [];
    for await (const evt of agent.replyStream(confirmEvent)) {
      events2.push(evt);
    }

    // Tool executed successfully
    const toolResultEnds = findEventTypes(events2, EventType.TOOL_RESULT_END);
    expect(toolResultEnds.length).toBe(1);
    expect(toolResultEnds[0].state).toBe(ToolResultState.SUCCESS);

    // Text blocks from streaming final response
    const textBlocks = findEventTypes(events2, EventType.TEXT_BLOCK_START);
    expect(textBlocks.length).toBeGreaterThanOrEqual(1);

    // Reply completed
    const replyEndEvents = findEventTypes(events2, EventType.REPLY_END);
    expect(replyEndEvents.length).toBe(1);
    expect(replyEndEvents[0].finishedReason).toBe('completed');
  }, 15000);
});
