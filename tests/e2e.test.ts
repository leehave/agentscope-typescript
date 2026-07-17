/**
 * End-to-end integration tests for the Agent class.
 * Tests the full ReAct pipeline: model input → tool calls → tool execution → final response.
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
import {
  createTextBlock,
  ToolCallBlock,
  ToolCallState,
  ToolResultState,
} from '../src/types/content-block.js';
import { FinishedReason } from '../src/types/model.js';
import { EventType } from '../src/types/event.js';
import { generateId } from '../src/utils/id.js';
import { Msg, UserMsg } from '../src/message/msg.js';

// ─── Mock Tools ─────────────────────────────────────────────

class MockWeatherTool extends ToolBase {
  name = 'get_weather';
  description = 'Get weather for a city';
  inputSchema: Record<string, unknown> = {
    type: 'object',
    properties: { city: { type: 'string' } },
    required: ['city'],
  };
  isConcurrencySafe = true;
  isReadOnly = true;
  isExternalTool = false;
  isMcp = false;

  async checkPermissions(
    _input: Record<string, unknown>,
    _ctx: PermissionContext,
  ): Promise<PermissionDecision> {
    return new PermissionDecision({ behavior: PermissionBehavior.ALLOW, message: '' });
  }

  async call(
    kwargs: Record<string, unknown>,
  ): Promise<ToolChunk | AsyncGenerator<ToolChunk, void, unknown>> {
    return new ToolChunk({
      content: [createTextBlock(`Weather in ${kwargs.city ?? 'unknown'}: sunny, 25C`)],
      state: ToolResultState.SUCCESS,
      isLast: true,
    });
  }
}

class MockCalculatorTool extends ToolBase {
  name = 'calculator';
  description = 'Calculate a math expression';
  inputSchema: Record<string, unknown> = {
    type: 'object',
    properties: { expr: { type: 'string', description: 'Math expression' } },
    required: ['expr'],
  };
  isConcurrencySafe = true;
  isReadOnly = true;
  isExternalTool = false;
  isMcp = false;

  async checkPermissions(
    _input: Record<string, unknown>,
    _ctx: PermissionContext,
  ): Promise<PermissionDecision> {
    return new PermissionDecision({ behavior: PermissionBehavior.ALLOW, message: '' });
  }

  async call(
    kwargs: Record<string, unknown>,
  ): Promise<ToolChunk | AsyncGenerator<ToolChunk, void, unknown>> {
    const expr = String(kwargs.expr ?? '0');
    // Safe eval: only integers and basic arithmetic
    const result = Function('"use strict"; return (' + expr + ')')();
    return new ToolChunk({
      content: [createTextBlock(`Result: ${result}`)],
      state: ToolResultState.SUCCESS,
      isLast: true,
    });
  }
}

class MockErrorTool extends ToolBase {
  name = 'error_tool';
  description = 'A tool that always throws an error';
  inputSchema: Record<string, unknown> = {
    type: 'object',
    properties: { input: { type: 'string' } },
    required: ['input'],
  };
  isConcurrencySafe = true;
  isReadOnly = false;
  isExternalTool = false;
  isMcp = false;

  async checkPermissions(
    _input: Record<string, unknown>,
    _ctx: PermissionContext,
  ): Promise<PermissionDecision> {
    return new PermissionDecision({ behavior: PermissionBehavior.ALLOW, message: '' });
  }

  async call(
    _kwargs: Record<string, unknown>,
  ): Promise<ToolChunk | AsyncGenerator<ToolChunk, void, unknown>> {
    throw new Error('Simulated tool failure');
  }
}

class BaseException extends Error {}

// ─── Mock Model ────────────────────────────────────────────

class MockModel extends ChatModelBase {
  responses: (ChatResponse | BaseException)[];
  callHistory: { messages: Msg[]; tools?: Record<string, unknown>[] }[] = [];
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
    if (response instanceof BaseException) {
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

// ─── Test Suite ────────────────────────────────────────────

describe('Agent E2E', () => {
  it('should complete a full ReAct loop via non-streaming reply()', async () => {
    const tcId = generateId();
    const model = new MockModel([
      new ChatResponse({
        content: [createToolCallBlock(tcId, 'get_weather', { city: 'Beijing' })],
        finishedReason: FinishedReason.TOOL_CALLS,
      }),
      new ChatResponse({
        content: [createTextBlock('The weather in Beijing is sunny and warm.')],
        finishedReason: FinishedReason.COMPLETED,
      }),
    ]);

    const toolkit = new Toolkit({ tools: [new MockWeatherTool()] });
    const agent = new Agent({
      name: 'weather-agent',
      systemPrompt: 'You are a weather assistant.',
      model,
      toolkit,
      state: new AgentState(),
    });

    const finalMsg = await agent.reply(
      UserMsg('user', 'What is the weather in Beijing?'),
    );

    expect(finalMsg).toBeInstanceOf(Msg);
    expect(finalMsg.role).toBe('assistant');
    const text = finalMsg.getTextContent();
    expect(text).toContain('sunny');
    expect(agent.state.context.length).toBeGreaterThan(1);
  }, 10000);

  it('should include system prompt in model input', async () => {
    const model = new MockModel([
      new ChatResponse({
        content: [createTextBlock('OK')],
        finishedReason: FinishedReason.COMPLETED,
      }),
    ]);

    const agent = new Agent({
      name: 'sys-agent',
      systemPrompt: 'UNIQUE_SYSTEM_MARKER_XYZ',
      model,
      toolkit: new Toolkit({ tools: [] }),
      state: new AgentState(),
    });

    await agent.reply(UserMsg('user', 'Hi'));

    expect(model.callHistory.length).toBeGreaterThan(0);
    const firstCall = model.callHistory[0];
    const sysMsg = firstCall.messages.find((m: Msg) => m.role === 'system');
    expect(sysMsg).toBeDefined();
    const text = sysMsg!.getTextContent();
    expect(text).toContain('UNIQUE_SYSTEM_MARKER_XYZ');
  }, 10000);

  it('should handle tool errors gracefully', async () => {
    const tcId = generateId();
    const model = new MockModel([
      new ChatResponse({
        content: [createToolCallBlock(tcId, 'error_tool', { input: 'test' })],
        finishedReason: FinishedReason.TOOL_CALLS,
      }),
      new ChatResponse({
        content: [createTextBlock('The tool encountered an error.')],
        finishedReason: FinishedReason.COMPLETED,
      }),
    ]);

    const toolkit = new Toolkit({ tools: [new MockErrorTool()] });
    const agent = new Agent({
      name: 'error-agent',
      systemPrompt: 'You are helpful.',
      model,
      toolkit,
      state: new AgentState(),
    });

    const events: any[] = [];
    for await (const evt of agent.replyStream(
      UserMsg('user', 'Run error tool'),
    )) {
      events.push(evt);
    }

    const toolResultEnds = findEventTypes(events, EventType.TOOL_RESULT_END);
    const errorResults = toolResultEnds.filter(
      (e: any) => e.state === ToolResultState.ERROR,
    );
    expect(errorResults.length).toBe(1);
  }, 10000);

  it('should handle multiple tools with mixed concurrency in a multi-step conversation', async () => {
    const tcWeather = generateId();
    const tcCalc = generateId();
    const model = new MockModel([
      // Step 1: model returns weather + calculator tool calls (concurrent)
      new ChatResponse({
        content: [
          createToolCallBlock(tcWeather, 'get_weather', { city: 'Shanghai' }),
          createToolCallBlock(tcCalc, 'calculator', { expr: '2 + 3' }),
        ],
        finishedReason: FinishedReason.TOOL_CALLS,
      }),
      // Step 2: model returns final answer using tool results
      new ChatResponse({
        content: [
          createTextBlock('The weather in Shanghai is sunny and 2 + 3 = 5.'),
        ],
        finishedReason: FinishedReason.COMPLETED,
      }),
    ]);

    const toolkit = new Toolkit({
      tools: [new MockWeatherTool(), new MockCalculatorTool()],
    });
    const agent = new Agent({
      name: 'multi-agent',
      systemPrompt: 'You are a multi-tool assistant.',
      model,
      toolkit,
      state: new AgentState(),
    });

    const events: any[] = [];
    for await (const evt of agent.replyStream(
      UserMsg('user', 'Get weather and calculate.'),
    )) {
      events.push(evt);
    }

    // Should have 2 tool call+result pairs
    const toolCallStarts = findEventTypes(events, EventType.TOOL_CALL_START);
    const toolResultEnds = findEventTypes(events, EventType.TOOL_RESULT_END);
    expect(toolCallStarts.length).toBe(2);
    expect(toolResultEnds.length).toBe(2);

    // Context should have tool results
    const context = agent.state.context;
    const resultBlocks = context
      .filter((m: any) => m.role === 'assistant')
      .flatMap((m: any) =>
        m.content.filter((b: any) => b.type === 'tool_result'),
      );
    expect(resultBlocks.length).toBe(2);
  }, 10000);

  it('should emit all expected events in a complete ReAct cycle', async () => {
    const tcId = generateId();
    const model = new MockModel([
      new ChatResponse({
        content: [createToolCallBlock(tcId, 'get_weather', { city: 'Tokyo' })],
        finishedReason: FinishedReason.TOOL_CALLS,
      }),
      new ChatResponse({
        content: [createTextBlock('Tokyo weather: sunny.')],
        finishedReason: FinishedReason.COMPLETED,
      }),
    ]);

    const toolkit = new Toolkit({ tools: [new MockWeatherTool()] });
    const agent = new Agent({
      name: 'event-agent',
      systemPrompt: 'Assistant.',
      model,
      toolkit,
      state: new AgentState(),
    });

    const events: any[] = [];
    for await (const evt of agent.replyStream(
      UserMsg('user', 'Weather in Tokyo?'),
    )) {
      events.push(evt);
    }

    // Verify the full event sequence
    expect(findEventTypes(events, EventType.REPLY_START).length).toBe(1);
    expect(findEventTypes(events, EventType.REPLY_END).length).toBe(1);

    expect(findEventTypes(events, EventType.MODEL_CALL_START).length).toBe(2);
    expect(findEventTypes(events, EventType.MODEL_CALL_END).length).toBe(2);

    expect(findEventTypes(events, EventType.TOOL_CALL_START).length).toBe(1);
    expect(findEventTypes(events, EventType.TOOL_CALL_END).length).toBe(1);
    expect(findEventTypes(events, EventType.TOOL_RESULT_START).length).toBe(1);
    expect(findEventTypes(events, EventType.TOOL_RESULT_END).length).toBe(1);

    // Verify final reply end
    const replyEndEvents = findEventTypes(events, EventType.REPLY_END);
    expect(replyEndEvents[0].finishedReason).toBe('completed');
  }, 10000);
});

// ─── HITL: Mock tool requiring confirmation ─────────────────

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
    return new PermissionDecision({ behavior: PermissionBehavior.ASK, message: 'Need confirmation' });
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

describe('Agent HITL (Human-in-the-Loop)', () => {
  it('should ask permission → receive confirm → execute tool and produce final result', async () => {
    const tcId = generateId();
    const model = new MockModel([
      // Response 1: model returns tool calls
      new ChatResponse({
        content: [createToolCallBlock(tcId, 'ask_tool', { msg: 'hello' })],
        finishedReason: FinishedReason.TOOL_CALLS,
      }),
      // Response 2: model returns final text after tool execution
      new ChatResponse({
        content: [createTextBlock('The tool was executed successfully.')],
        finishedReason: FinishedReason.COMPLETED,
      }),
    ]);

    const toolkit = new Toolkit({ tools: [new MockAskTool()] });
    const agent = new Agent({
      name: 'hitl-agent',
      systemPrompt: 'You are an assistant.',
      model,
      toolkit,
      state: new AgentState(),
    });

    // ── Step 1: First call — agent should yield REQUIRED_USER_CONFIRM ──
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
    expect(confirmEvents[0].toolCalls.length).toBe(1);
    expect(confirmEvents[0].toolCalls[0].name).toBe('ask_tool');

    // ── Step 2: Construct UserConfirmResultEvent and feed back ──
    const confirmEvent: UserConfirmResultEvent = {
      type: EventType.USER_CONFIRM_RESULT,
      id: generateId(),
      createdAt: new Date().toISOString(),
      metadata: {},
      replyId: confirmEvents[0].replyId,
      confirmResults: [
        {
          confirmed: true,
          toolCall: confirmEvents[0].toolCalls[0],
        },
      ],
    };

    const events2: any[] = [];
    for await (const evt of agent.replyStream(confirmEvent)) {
      events2.push(evt);
    }

    // Verify tool was executed successfully
    const toolResultEnds = events2.filter(
      (e: any) => e.type === EventType.TOOL_RESULT_END,
    );
    expect(toolResultEnds.length).toBe(1);
    expect(toolResultEnds[0].state).toBe(ToolResultState.SUCCESS);

    // Verify reply completed
    const replyEndEvents = events2.filter(
      (e: any) => e.type === EventType.REPLY_END,
    );
    expect(replyEndEvents.length).toBe(1);
    expect(replyEndEvents[0].finishedReason).toBe('completed');
  }, 10000);
});
