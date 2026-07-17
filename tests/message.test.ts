import { describe, it, expect } from 'vitest';
import { Msg, UserMsg, AssistantMsg, SystemMsg } from '../src/message/msg.js';
import { EventType } from '../src/types/event.js';
import type { TextBlockEvent, ToolCallStartEvent, ToolCallDeltaEvent, ToolCallEndEvent } from '../src/types/event.js';
import { ToolCallState } from '../src/types/content-block.js';
import { generateId } from '../src/utils/id.js';

describe('Msg', () => {
  it('should create a user message', () => {
    const msg = UserMsg('alice', 'Hello world');
    expect(msg.name).toBe('alice');
    expect(msg.role).toBe('user');
    expect(msg.content).toHaveLength(1);
    expect(msg.content[0].type).toBe('text');
    if (msg.content[0].type === 'text') {
      expect(msg.content[0].text).toBe('Hello world');
    }
  });

  it('should create an assistant message', () => {
    const msg = AssistantMsg('bob', 'Hi there');
    expect(msg.name).toBe('bob');
    expect(msg.role).toBe('assistant');
    expect(msg.content).toHaveLength(1);
  });

  it('should create a system message', () => {
    const msg = SystemMsg('system', 'You are helpful.');
    expect(msg.name).toBe('system');
    expect(msg.role).toBe('system');
  });

  it('should reject user messages with tool_call blocks', () => {
    expect(() => {
      new Msg({
        name: 'alice',
        content: [{ type: 'tool_call' as any, id: '1', name: 'foo', input: '{}', state: ToolCallState.PENDING }],
        role: 'user',
      });
    }).toThrow('User message can only contain text blocks or data blocks.');
  });

  it('should reject system messages with non-text blocks', () => {
    expect(() => {
      new Msg({
        name: 'system',
        content: [{ type: 'data', id: '1', source: { type: 'base64', data: '', mediaType: 'image/png' }, name: null }],
        role: 'system',
      });
    }).toThrow('System message can only contain text blocks.');
  });

  it('should get text content', () => {
    const msg = AssistantMsg('bot', 'Line 1\nLine 2');
    expect(msg.getTextContent()).toBe('Line 1\nLine 2');
  });

  it('should get content blocks by type', () => {
    const msg = new Msg({
      name: 'assistant',
      content: [
        { type: 'text', text: 'Hello', id: '1' },
        { type: 'thinking', thinking: 'hmm', id: '2' },
        { type: 'text', text: 'World', id: '3' },
      ],
      role: 'assistant',
    });
    const texts = msg.getContentBlocks('text');
    expect(texts).toHaveLength(2);
    const thinkings = msg.getContentBlocks('thinking');
    expect(thinkings).toHaveLength(1);
  });

  it('should check for content blocks', () => {
    const msg = new Msg({
      name: 'assistant',
      content: [{ type: 'text', text: 'Hello', id: '1' }],
      role: 'assistant',
    });
    expect(msg.hasContentBlocks('text')).toBe(true);
    expect(msg.hasContentBlocks('thinking')).toBe(false);
    expect(msg.hasContentBlocks()).toBe(true);
  });

  it('should append a text block event', () => {
    const msg_id = generateId();
    const msg = new Msg({ name: 'assistant', content: [], role: 'assistant', id: msg_id });

    // Simulate text streaming
    msg.appendEvent({
      type: EventType.TEXT_BLOCK_START,
      id: generateId(),
      createdAt: new Date().toISOString(),
      metadata: {},
      replyId: msg_id,
      blockId: 'block-1',
    });

    msg.appendEvent({
      type: EventType.TEXT_BLOCK_DELTA,
      id: generateId(),
      createdAt: new Date().toISOString(),
      metadata: {},
      replyId: msg_id,
      blockId: 'block-1',
      delta: 'Hello',
    });

    expect(msg.content).toHaveLength(1);
    const block = msg.content[0];
    if (block.type === 'text') {
      expect(block.text).toBe('Hello');
    }
  });

  it('should append a tool call event sequence', () => {
    const msg_id = generateId();
    const msg = new Msg({ name: 'assistant', content: [], role: 'assistant', id: msg_id });

    msg.appendEvent({
      type: EventType.TOOL_CALL_START,
      id: generateId(),
      createdAt: new Date().toISOString(),
      metadata: {},
      replyId: msg_id,
      toolCallId: 'tc-1',
      toolCallName: 'get_weather',
    });

    msg.appendEvent({
      type: EventType.TOOL_CALL_DELTA,
      id: generateId(),
      createdAt: new Date().toISOString(),
      metadata: {},
      replyId: msg_id,
      toolCallId: 'tc-1',
      delta: '{"city": "Shanghai"}',
    });

    msg.appendEvent({
      type: EventType.TOOL_CALL_END,
      id: generateId(),
      createdAt: new Date().toISOString(),
      metadata: {},
      replyId: msg_id,
      toolCallId: 'tc-1',
    });

    expect(msg.content).toHaveLength(1);
    const block = msg.content[0];
    if (block.type === 'tool_call') {
      expect(block.name).toBe('get_weather');
      expect(block.input).toBe('{"city": "Shanghai"}');
    }
  });

  it('should skip events with wrong replyId', () => {
    const msg = new Msg({ name: 'assistant', content: [], role: 'assistant', id: 'msg-1' });

    msg.appendEvent({
      type: EventType.MODEL_CALL_END,
      id: generateId(),
      createdAt: new Date().toISOString(),
      metadata: {},
      replyId: 'msg-2',
      inputTokens: 10,
      outputTokens: 20,
      finishedReason: 'completed' as any,
    });

    expect(msg.usage).toBeNull();
  });

  it('should accumulate model usage', () => {
    const msg_id = generateId();
    const msg = new Msg({ name: 'assistant', content: [], role: 'assistant', id: msg_id, usage: null });

    msg.appendEvent({
      type: EventType.MODEL_CALL_END,
      id: generateId(),
      createdAt: new Date().toISOString(),
      metadata: {},
      replyId: msg_id,
      inputTokens: 10,
      outputTokens: 20,
      finishedReason: 'completed' as any,
    });

    expect(msg.usage).not.toBeNull();
    expect(msg.usage!.inputTokens).toBe(10);
    expect(msg.usage!.outputTokens).toBe(20);

    msg.appendEvent({
      type: EventType.MODEL_CALL_END,
      id: generateId(),
      createdAt: new Date().toISOString(),
      metadata: {},
      replyId: msg_id,
      inputTokens: 5,
      outputTokens: 10,
      finishedReason: 'completed' as any,
    });

    expect(msg.usage!.inputTokens).toBe(15);
    expect(msg.usage!.outputTokens).toBe(30);
  });

  it('should set finishedAt on REPLY_END', () => {
    const msg_id = generateId();
    const msg = new Msg({ name: 'assistant', content: [], role: 'assistant', id: msg_id });

    msg.appendEvent({
      type: EventType.REPLY_END,
      id: generateId(),
      createdAt: '2026-01-01T00:00:00Z',
      metadata: {},
      replyId: msg_id,
      sessionId: 'session-1',
      replyId2: msg_id,
      finishedReason: 'completed' as any,
    });

    expect(msg.finishedAt).toBe('2026-01-01T00:00:00Z');
  });
});
