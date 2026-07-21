/**
 * Agent class unit tests.
 * Port of agentscope/tests/agent_basic_test.py
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { Agent } from '../src/agent/agent.js';
import { AgentState } from '../src/state/state.js';
import { Toolkit, ToolBase, ToolChunk } from '../src/tool/index.js';
import { ChatModelBase } from '../src/model/base.js';
import { ChatResponse } from '../src/model/response.js';
import { PermissionDecision } from '../src/permission/decision.js';
import { PermissionContext } from '../src/permission/context.js';
import { PermissionBehavior } from '../src/permission/types.js';
import {
  createTextBlock,
  ToolCallBlock,
  TextBlock,
  ToolCallState,
  ToolResultState,
  type ContentBlock,
} from '../src/types/content-block.js';
import { FinishedReason } from '../src/types/model.js';
import { EventType } from '../src/types/event.js';
import { ReplyEndReason } from '../src/types/event.js';
import { generateId } from '../src/utils/id.js';
import { Msg, UserMsg, AssistantMsg } from '../src/message/msg.js';

// ─── Mock Sequential Tool ───────────────────────────────────

class MockSequentialTool extends ToolBase {
  name = 'mock_sequential_tool';
  description = 'A mock sequential tool for testing';
  inputSchema: Record<string, unknown> = {
    type: 'object',
    properties: {
      input: { type: 'string', description: 'Input string' },
    },
    required: ['input'],
  };
  isConcurrencySafe = false;
  isReadOnly = true;
  isExternalTool = false;
  isMcp = false;

  async checkPermissions(
    _toolInput: Record<string, unknown>,
    _context: PermissionContext,
  ): Promise<PermissionDecision> {
    return new PermissionDecision({
      behavior: PermissionBehavior.ALLOW,
      message: 'Mock tool always allows',
    });
  }

  async call(
    kwargs: Record<string, unknown>,
  ): Promise<ToolChunk | AsyncGenerator<ToolChunk, void, unknown>> {
    return new ToolChunk({
      content: [createTextBlock(`Sequential result: ${kwargs.input ?? ''}`)],
      state: ToolResultState.SUCCESS,
      isLast: true,
    });
  }
}

// ─── Mock Concurrent Tool ───────────────────────────────────

class MockConcurrentTool extends ToolBase {
  name = 'mock_concurrent_tool';
  description = 'A mock concurrent tool for testing';
  inputSchema: Record<string, unknown> = {
    type: 'object',
    properties: {
      input: { type: 'string', description: 'Input string' },
    },
    required: ['input'],
  };
  isConcurrencySafe = true;
  isReadOnly = true;
  isExternalTool = false;
  isMcp = false;

  async checkPermissions(
    _toolInput: Record<string, unknown>,
    _context: PermissionContext,
  ): Promise<PermissionDecision> {
    return new PermissionDecision({
      behavior: PermissionBehavior.ALLOW,
      message: 'Mock tool always allows',
    });
  }

  async call(
    kwargs: Record<string, unknown>,
  ): Promise<ToolChunk | AsyncGenerator<ToolChunk, void, unknown>> {
    return new ToolChunk({
      content: [createTextBlock(`Concurrent result: ${kwargs.input ?? ''}`)],
      state: ToolResultState.SUCCESS,
      isLast: true,
    });
  }
}

// ─── Mock Model ─────────────────────────────────────────────

class MockModel extends ChatModelBase {
  responses: (ChatResponse | BaseException)[];
  cnt = 0;

  constructor(responses: (ChatResponse | BaseException)[]) {
    super({
      credential: { apiKey: 'mock' },
      model: 'mock-model',
      stream: false,
      contextSize: 10000,
    });
    this.responses = responses;
  }

  setResponses(responses: (ChatResponse | BaseException)[]): void {
    this.responses = responses;
    this.cnt = 0;
  }

  protected async _callApi(
    _modelName: string,
    _messages: Msg[],
    _tools?: Record<string, unknown>[],
    _toolChoice?: any,
    _signal?: AbortSignal,
  ): Promise<ChatResponse | AsyncGenerator<ChatResponse, void, unknown>> {
    const idx = this.cnt;
    this.cnt++;
    const response = this.responses[idx];
    if (response instanceof BaseException) {
      throw response;
    }
    if (response !== undefined) {
      return response;
    }
    // Out of responses: return a default empty response to end
    return new ChatResponse({
      content: [],
      finishedReason: FinishedReason.COMPLETED,
    });
  }
  }

  class BaseException extends Error {}

// ─── Helpers ────────────────────────────────────────────────

function createToolCallBlock(
  id: string,
  name: string,
  input: Record<string, unknown>,
  state: ToolCallState = ToolCallState.PENDING,
): ToolCallBlock {
  return {
    type: 'tool_call',
    id,
    name,
    input: JSON.stringify(input),
    state,
  };
}

function findEventTypes(events: any[], targetType: string): any[] {
  return events.filter(e => e.type === targetType);
}

// ─── Test Suite ────────────────────────────────────────────

describe('Agent', () => {
  let sequentialTool: MockSequentialTool;
  let concurrentTool: MockConcurrentTool;

  beforeEach(() => {
    sequentialTool = new MockSequentialTool();
    concurrentTool = new MockConcurrentTool();
  });

  it('should complete a basic reasoning-acting loop with tool calls', async () => {
    const toolCallId = generateId();
    const model = new MockModel([
      // Response 1: tool call
      new ChatResponse({
        content: [
          createToolCallBlock(toolCallId, 'mock_sequential_tool', { input: 'test' }),
        ],
        finishedReason: FinishedReason.TOOL_CALLS,
      }),
      // Response 2: final text
      new ChatResponse({
        content: [createTextBlock('All done')],
        finishedReason: FinishedReason.COMPLETED,
      }),
    ]);

    const toolkit = new Toolkit({ tools: [sequentialTool, concurrentTool] });
    const agent = new Agent({
      name: 'test-agent',
      systemPrompt: 'You are a test agent.',
      model,
      toolkit,
      state: new AgentState(),
    });

    const events: any[] = [];
    for await (const evt of agent.replyStream(
      UserMsg('user', 'Test'),
    )) {
      events.push(evt);
    }

    // Verify events
    const replyStartEvents = findEventTypes(events, EventType.REPLY_START);
    const replyEndEvents = findEventTypes(events, EventType.REPLY_END);
    const modelCallStartEvents = findEventTypes(events, EventType.MODEL_CALL_START);
    const modelCallEndEvents = findEventTypes(events, EventType.MODEL_CALL_END);
    const toolCallStartEvents = findEventTypes(events, EventType.TOOL_CALL_START);
    const toolCallEndEvents = findEventTypes(events, EventType.TOOL_CALL_END);
    const toolResultEndEvents = findEventTypes(events, EventType.TOOL_RESULT_END);

    expect(replyStartEvents.length).toBe(1);
    expect(replyEndEvents.length).toBe(1);
    expect(replyEndEvents[0].finishedReason).toBe(ReplyEndReason.COMPLETED);
    // Note: completedReason might be a different enum path — checking raw value
    expect(modelCallStartEvents.length).toBeGreaterThan(0);
    expect(modelCallEndEvents.length).toBeGreaterThan(0);
    expect(toolCallStartEvents.length).toBe(1);
    expect(toolCallEndEvents.length).toBe(1);
    expect(toolResultEndEvents.length).toBe(1);

    // Verify context
    expect(agent.state.context.length).toBeGreaterThan(1);
    const lastMsg = agent.state.context[agent.state.context.length - 1];
    expect(lastMsg.role).toBe('assistant');
  });

  it('should handle max iterations exceeded', async () => {
    const model = new MockModel([
      new ChatResponse({
        content: [createToolCallBlock(generateId(), 'mock_sequential_tool', { input: 'test' })],
        finishedReason: FinishedReason.TOOL_CALLS,
      }),
    ]);

    const toolkit = new Toolkit({
      tools: [
        new (class extends MockSequentialTool {
          // Override to return the same tool call format that keeps the agent in a loop
          async call(kwargs: Record<string, unknown>): Promise<ToolChunk | AsyncGenerator<ToolChunk, void, unknown>> {
            return new ToolChunk({
              content: [createTextBlock(`Result: ${kwargs.input ?? ''}`)],
              state: ToolResultState.SUCCESS,
              isLast: true,
            });
          }
        })(),
      ],
    });

    const agent = new Agent({
      name: 'test-agent',
      systemPrompt: 'System prompt',
      model,
      toolkit,
      state: new AgentState(),
      reactConfig: { maxIters: 1, interruptionMessage: 'Interrupted', interruptionRaiseCancelledError: false },
    });

    const events: any[] = [];
    for await (const evt of agent.replyStream(
      UserMsg('user', 'Run test'),
    )) {
      events.push(evt);
    }

    const exceedEvents = findEventTypes(events, EventType.EXCEED_MAX_ITERS);
    expect(exceedEvents.length).toBe(1);
  }, 10000);

  it('should correctly assign batch types for concurrent vs sequential tools', async () => {
    const tcSeq1 = createToolCallBlock(generateId(), 'mock_sequential_tool', { input: 'seq1' });
    const tcConc1 = createToolCallBlock(generateId(), 'mock_concurrent_tool', { input: 'conc1' });
    const tcConc2 = createToolCallBlock(generateId(), 'mock_concurrent_tool', { input: 'conc2' });

    const model = new MockModel([
      new ChatResponse({
        content: [tcSeq1, tcConc1, tcConc2],
        finishedReason: FinishedReason.TOOL_CALLS,
      }),
      new ChatResponse({
        content: [createTextBlock('All done')],
        finishedReason: FinishedReason.COMPLETED,
      }),
    ]);

    const toolkit = new Toolkit({ tools: [sequentialTool, concurrentTool] });
    const agent = new Agent({
      name: 'test-agent',
      systemPrompt: 'Test.',
      model,
      toolkit,
      state: new AgentState(),
    });

    const events: any[] = [];
    for await (const evt of agent.replyStream(
      UserMsg('user', 'Test'),
    )) {
      events.push(evt);
    }

    // Should have 3 tool call+result events
    const toolCallStarts = findEventTypes(events, EventType.TOOL_CALL_START);
    const toolResultEnds = findEventTypes(events, EventType.TOOL_RESULT_END);
    expect(toolCallStarts.length).toBe(3);
    expect(toolResultEnds.length).toBe(3);

    // Verify context has tool results
    const context = agent.state.context;
    const resultBlocks = context.filter(
      (m: any) => m.role === 'assistant',
    ).flatMap((m: any) =>
      m.content.filter((b: any) => b.type === 'tool_result'),
    );
    expect(resultBlocks.length).toBe(3);
  }, 10000);
});
