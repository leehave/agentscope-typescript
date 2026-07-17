/**
 * TracingMiddleware — OpenTelemetry tracing for the AgentScope reply lifecycle.
 * Port of agentscope.middleware._tracing._trace
 */

import { Msg } from '../../message/msg.js';
import type { ToolCallBlock, ToolResultBlock } from '../../types/content-block.js';
import {
  type AgentEvent,
  type ReplyStartEvent,
  type RequireUserConfirmEvent,
  type RequireExternalExecutionEvent,
  type ExternalExecutionResultEvent,
  EventType,
} from '../../types/event.js';
import { ChatResponse } from '../../model/response.js';
import { ChatModelBase } from '../../model/base.js';
import { MiddlewareBase, type Agent } from '../base.js';
import type { ToolChunk } from '../../tool/response.js';
import type { Toolkit } from '../../tool/toolkit.js';

import { SpanAttributes, OperationNameValues, StatusCode } from './attributes.js';
import type { Span } from './setup.js';
import { _getTracer, _checkTracingEnabled } from './setup.js';
import {
  getCommonAttributes,
  getAgentRequestAttributes,
  getAgentSpanName,
  getAgentResponseAttributes,
  getLlmRequestAttributes,
  getLlmSpanName,
  getLlmResponseAttributes,
  getToolRequestAttributes,
  getToolSpanName,
  getToolResponseAttributes,
} from './extractor.js';
import { serializeToStr } from './utils.js';

// ─── Helpers ─────────────────────────────────────────────────

function setSpanSuccessStatus(span: Span): void {
  span.setStatus({ code: StatusCode.OK });
  span.end();
}

function setSpanErrorStatus(span: Span, error: Error): void {
  span.setStatus({ code: StatusCode.ERROR, message: error.message });
  span.recordException(error);
  span.end();
}

/**
 * Wrap an async generator so response attributes are captured from
 * the last yielded chunk before the span closes.
 */
async function* traceAsyncGeneratorWrapper<T>(
  res: AsyncGenerator<T, void, unknown>,
  span: Span,
): AsyncGenerator<T, void, unknown> {
  let hasError = false;
  let lastChunk: T | undefined;

  try {
    for await (const chunk of res) {
      lastChunk = chunk;
      yield chunk;
    }
  } catch (e) {
    hasError = true;
    setSpanErrorStatus(span, e as Error);
    throw e;
  } finally {
    if (!hasError) {
      const responseAttrs = getLlmResponseAttributes(lastChunk as ChatResponse | null | undefined);
      span.setAttributes(responseAttrs as unknown as Record<string, unknown>);
      setSpanSuccessStatus(span);
    }
  }
}

// ─── TracingMiddleware ───────────────────────────────────────

export class TracingMiddleware extends MiddlewareBase {
  override async *onReply(
    agent: Agent,
    inputKwargs: Record<string, unknown>,
    nextHandler: (inputKwargs: Record<string, unknown>) => AsyncGenerator<unknown, void, unknown>,
  ): AsyncGenerator<Msg | AgentEvent, void, unknown> {
    if (!_checkTracingEnabled()) {
      for await (const item of nextHandler(inputKwargs)) {
        yield item as Msg | AgentEvent;
      }
      return;
    }

    const sessionId = agent.state.sessionId;
    const commonAttrs = getCommonAttributes(sessionId);
    const tracer = _getTracer();
    const requestAttrs = getAgentRequestAttributes(agent, inputKwargs);
    const spanName = getAgentSpanName(requestAttrs);

    const span = tracer.startSpan(spanName, {
      attributes: { ...requestAttrs, ...commonAttrs },
    });

    // Synthetic execute_tool spans for externally-executed tools
    const eventArg = inputKwargs.inputs;
    if (eventArg && typeof eventArg === 'object') {
      const evt = eventArg as Record<string, unknown>;
      if (evt.type === EventType.EXTERNAL_EXECUTION_RESULT) {
        const execResults = (evt as unknown as ExternalExecutionResultEvent).executionResults;
        if (execResults) {
          for (const result of execResults) {
            const toolAttrs: Record<string, unknown> = {
              [SpanAttributes.GEN_AI_OPERATION_NAME]: OperationNameValues.EXECUTE_TOOL,
              [SpanAttributes.GEN_AI_TOOL_CALL_ID]: result.id,
              [SpanAttributes.GEN_AI_TOOL_NAME]: result.name,
              [SpanAttributes.AGENTSCOPE_IS_EXTERNAL_EXECUTION]: true,
              ...commonAttrs,
            };
            if (result.output !== undefined) {
              toolAttrs[SpanAttributes.GEN_AI_TOOL_CALL_RESULT] = serializeToStr(result.output);
            }
            const toolSpan = tracer.startSpan(
              `${OperationNameValues.EXECUTE_TOOL} ${result.name}`,
              { attributes: toolAttrs },
            );
            setSpanSuccessStatus(toolSpan);
          }
        }
      }
    }

    let hasError = false;
    let errorExc: Error | undefined;
    let lastMsg: Msg | undefined;
    const hitlPending: string[] = [];
    const externalPending: string[] = [];
    let observedReplyId: string | undefined;

    try {
      for await (const item of nextHandler(inputKwargs)) {
        if (typeof item === 'object' && item !== null) {
          const evt = item as Record<string, unknown>;
          if (evt.type === EventType.REPLY_START) {
            observedReplyId = (item as ReplyStartEvent).replyId;
          } else if (evt.type === EventType.REQUIRE_USER_CONFIRM) {
            const tools = (item as RequireUserConfirmEvent).toolCalls;
            for (const t of tools) { hitlPending.push(t.name); }
          } else if (evt.type === EventType.REQUIRE_EXTERNAL_EXECUTION) {
            const tools = (item as RequireExternalExecutionEvent).toolCalls;
            for (const t of tools) { externalPending.push(t.name); }
          }
        }
        if (typeof item === 'object' && item !== null && (item as Record<string, unknown>).role === 'assistant') {
          lastMsg = item as unknown as Msg;
        }
        yield item as Msg | AgentEvent;
      }
    } catch (e) {
      hasError = true;
      errorExc = e as Error;
      throw e;
    } finally {
      const replyId = observedReplyId ?? agent.state.replyId;
      if (replyId) {
        span.setAttribute(SpanAttributes.AGENTSCOPE_REPLY_ID, replyId);
      }
      if (hitlPending.length > 0) {
        span.setAttribute(
          SpanAttributes.AGENTSCOPE_HITL_PENDING_TOOLS,
          JSON.stringify(hitlPending),
        );
      }
      if (externalPending.length > 0) {
        span.setAttribute(
          SpanAttributes.AGENTSCOPE_EXTERNAL_EXECUTION_PENDING_TOOLS,
          JSON.stringify(externalPending),
        );
      }
      if (hasError && errorExc) {
        setSpanErrorStatus(span, errorExc);
      } else {
        if (lastMsg) {
          span.setAttributes(getAgentResponseAttributes(lastMsg) as unknown as Record<string, unknown>);
        }
        setSpanSuccessStatus(span);
      }
    }
  }

  override async onModelCall(
    agent: Agent,
    inputKwargs: Record<string, unknown>,
    nextHandler: (inputKwargs: Record<string, unknown>) => Promise<ChatResponse | AsyncGenerator<ChatResponse, void, unknown>>,
  ): Promise<ChatResponse | AsyncGenerator<ChatResponse, void, unknown>> {
    if (!_checkTracingEnabled()) {
      return nextHandler(inputKwargs);
    }

    const model = inputKwargs.currentModel;
    if (!model || typeof model !== 'object') {
      return nextHandler(inputKwargs);
    }

    const tracer = _getTracer();
    const generateKwargs = (model as unknown as Record<string, unknown>).generateKwargs as Record<string, unknown> | undefined;
    const combinedKwargs = { ...(generateKwargs ?? {}), ...inputKwargs };
    const requestAttrs = getLlmRequestAttributes(model as ChatModelBase, combinedKwargs);
    const spanName = getLlmSpanName(requestAttrs);

    const span = tracer.startSpan(spanName, {
      attributes: {
        ...requestAttrs,
        ...getCommonAttributes(agent.state.sessionId),
      },
    });

    try {
      const result = await nextHandler(inputKwargs);

      if (result && typeof result === 'object' && Symbol.asyncIterator in (result as unknown as Record<string, unknown>)) {
        return traceAsyncGeneratorWrapper(result as AsyncGenerator<ChatResponse, void, unknown>, span);
      }

      span.setAttributes(getLlmResponseAttributes(result as ChatResponse) as unknown as Record<string, unknown>);
      setSpanSuccessStatus(span);
      return result;
    } catch (e) {
      setSpanErrorStatus(span, e as Error);
      throw e;
    }
  }

  override async *onActing(
    agent: Agent,
    inputKwargs: Record<string, unknown>,
    nextHandler: (inputKwargs: Record<string, unknown>) => AsyncGenerator<unknown, void, unknown>,
  ): AsyncGenerator<ToolChunk, void, unknown> {
    if (!_checkTracingEnabled()) {
      for await (const item of nextHandler(inputKwargs)) {
        yield item as ToolChunk;
      }
      return;
    }

    const toolCall = inputKwargs.toolCall as ToolCallBlock | undefined;
    if (!toolCall || typeof toolCall.name !== 'string') {
      for await (const item of nextHandler(inputKwargs)) {
        yield item as ToolChunk;
      }
      return;
    }

    const tracer = _getTracer();

    const requestAttrs = getToolRequestAttributes(
      agent.toolkit as Toolkit | undefined,
      toolCall,
    );
    const spanName = getToolSpanName(requestAttrs);

    const span = tracer.startSpan(spanName, {
      attributes: {
        ...requestAttrs,
        ...getCommonAttributes(agent.state.sessionId),
      },
    });

    let hasError = false;
    let lastItem: ToolChunk | undefined;

    try {
      for await (const item of nextHandler(inputKwargs)) {
        const chunk = item as ToolChunk;
        lastItem = chunk;
        yield chunk;
      }
    } catch (e) {
      hasError = true;
      setSpanErrorStatus(span, e as Error);
      throw e;
    } finally {
      if (!hasError) {
        if (lastItem !== undefined) {
          span.setAttributes(getToolResponseAttributes(lastItem) as unknown as Record<string, unknown>);
        }
        setSpanSuccessStatus(span);
      }
    }
  }
}
