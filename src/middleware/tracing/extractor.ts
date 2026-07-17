/**
 * Extract attributes from AgentScope components for OpenTelemetry tracing.
 * Port of agentscope.middleware._tracing._extractor
 */

import { Msg } from '../../message/msg.js';
import { ChatResponse } from '../../model/response.js';
import type { ChatModelBase } from '../../model/base.js';
import type { ToolCallBlock } from '../../types/content-block.js';
import type { ToolChoice } from '../../types/tool.js';
import type { Agent } from '../base.js';
import type { Toolkit } from '../../tool/toolkit.js';
import {
  SpanAttributes,
  OperationNameValues,
  ProviderNameValues,
} from './attributes.js';
import { convertBlockToPart } from './converter.js';
import { serializeToStr } from './utils.js';

// ─── Provider name mapping ─────────────────────────────────────

const CLASS_NAME_MAP: Record<string, string> = {
  dashscope: ProviderNameValues.DASHSCOPE,
  openai: ProviderNameValues.OPENAI,
  anthropic: ProviderNameValues.ANTHROPIC,
  gemini: ProviderNameValues.GCP_GEMINI,
  ollama: ProviderNameValues.OLLAMA,
  deepseek: ProviderNameValues.DEEPSEEK,
  xai: ProviderNameValues.XAI,
  moonshot: ProviderNameValues.MOONSHOT,
};

interface BaseUrlEntry {
  fragment: string;
  provider: string;
}

const BASE_URL_PROVIDER_MAP: BaseUrlEntry[] = [
  { fragment: 'api.openai.com', provider: ProviderNameValues.OPENAI },
  { fragment: 'dashscope', provider: ProviderNameValues.DASHSCOPE },
  { fragment: 'deepseek', provider: ProviderNameValues.DEEPSEEK },
  { fragment: 'moonshot', provider: ProviderNameValues.MOONSHOT },
  { fragment: 'generativelanguage.googleapis.com', provider: ProviderNameValues.GCP_GEMINI },
  { fragment: 'openai.azure.com', provider: ProviderNameValues.AZURE_AI_OPENAI },
  { fragment: 'amazonaws.com', provider: ProviderNameValues.AWS_BEDROCK },
  { fragment: 'api.x.ai', provider: ProviderNameValues.XAI },
];

// ─── Common attributes ─────────────────────────────────────────

export function getCommonAttributes(sessionId?: string): Record<string, string> {
  return {
    [SpanAttributes.GEN_AI_CONVERSATION_ID]: sessionId ?? '[no_session_id]',
  };
}

// ─── Provider name resolution ──────────────────────────────────

export function getProviderName(instance: ChatModelBase): string {
  const classname = instance.constructor.name;

  // Strip known suffixes to derive the prefix key
  let prefixKey = classname;
  for (const suffix of ['ChatModel', 'MultiAgentModel', 'ResponseModel']) {
    if (prefixKey.endsWith(suffix)) {
      prefixKey = prefixKey.slice(0, -suffix.length);
      break;
    }
  }
  prefixKey = prefixKey.toLowerCase();

  // Special handling for OpenAI-compatible models
  if (prefixKey === 'openai') {
    const baseUrl = (instance.credential as unknown as Record<string, unknown>)?.baseUrl;
    if (typeof baseUrl === 'string') {
      for (const entry of BASE_URL_PROVIDER_MAP) {
        if (baseUrl.includes(entry.fragment)) {
          return entry.provider;
        }
      }
    }
    return ProviderNameValues.OPENAI;
  }

  return CLASS_NAME_MAP[prefixKey] ?? 'unknown';
}

// ─── Tool definitions ──────────────────────────────────────────

export function getToolDefinitions(
  tools: Record<string, unknown>[] | null | undefined,
  toolChoice: ToolChoice | null | undefined,
): string | null {
  if (!tools || !Array.isArray(tools) || tools.length === 0) {
    return null;
  }

  if (toolChoice && toolChoice.mode === 'none') {
    return null;
  }

  try {
    const flatTools: Record<string, unknown>[] = [];
    for (const tool of tools) {
      if (typeof tool !== 'object' || tool === null || !('function' in tool)) {
        continue;
      }
      const funcDef = tool['function'] as Record<string, unknown> | undefined;
      if (!funcDef) continue;

      const flatTool: Record<string, unknown> = {
        type: (tool.type as string) ?? 'function',
        name: funcDef.name,
      };
      if (funcDef.description !== undefined) {
        flatTool.description = funcDef.description;
      }
      if (funcDef.parameters !== undefined) {
        flatTool.parameters = funcDef.parameters;
      }
      flatTools.push(flatTool);
    }

    if (flatTools.length > 0) {
      return serializeToStr(flatTools);
    }
    return null;
  } catch {
    return null;
  }
}

// ─── LLM request attributes ────────────────────────────────────

export function getLlmRequestAttributes(
  instance: ChatModelBase,
  kwargs: Record<string, unknown>,
): Record<string, unknown> {
  const attributes: Record<string, unknown> = {
    [SpanAttributes.GEN_AI_OPERATION_NAME]: OperationNameValues.CHAT,
    [SpanAttributes.GEN_AI_PROVIDER_NAME]: getProviderName(instance),
    [SpanAttributes.GEN_AI_REQUEST_MODEL]: instance.model,
  };

  // Optional generation parameters
  const optionalParams: [string, string][] = [
    ['temperature', SpanAttributes.GEN_AI_REQUEST_TEMPERATURE],
    ['top_p', SpanAttributes.GEN_AI_REQUEST_TOP_P],
    ['top_k', SpanAttributes.GEN_AI_REQUEST_TOP_K],
    ['max_tokens', SpanAttributes.GEN_AI_REQUEST_MAX_TOKENS],
    ['presence_penalty', SpanAttributes.GEN_AI_REQUEST_PRESENCE_PENALTY],
    ['frequency_penalty', SpanAttributes.GEN_AI_REQUEST_FREQUENCY_PENALTY],
    ['stop_sequences', SpanAttributes.GEN_AI_REQUEST_STOP_SEQUENCES],
    ['seed', SpanAttributes.GEN_AI_REQUEST_SEED],
  ];

  for (const [key, attrKey] of optionalParams) {
    const val = kwargs[key] ?? kwargs[key.replace('_', '')];
    if (val !== undefined) {
      attributes[attrKey] = val as string | number | boolean | unknown[];
    }
  }

  // Also check in model's generate_kwargs
  const generateKwargs = (instance as unknown as Record<string, unknown>).generateKwargs as Record<string, unknown> | undefined;
  if (generateKwargs) {
    for (const [key, attrKey] of optionalParams) {
      if (attributes[attrKey] === undefined && generateKwargs[key] !== undefined) {
        attributes[attrKey] = generateKwargs[key] as string | number | boolean | unknown[];
      }
    }
  }

  // Tool definitions
  const toolDefs = getToolDefinitions(
    kwargs.tools as Record<string, unknown>[] | undefined,
    kwargs.toolChoice as ToolChoice | undefined,
  );
  if (toolDefs) {
    attributes[SpanAttributes.GEN_AI_TOOL_DEFINITIONS] = toolDefs;
  }

  return attributes;
}

// ─── LLM span name ─────────────────────────────────────────────

export function getLlmSpanName(attributes: Record<string, unknown>): string {
  return `${String(attributes[SpanAttributes.GEN_AI_OPERATION_NAME])} ${String(attributes[SpanAttributes.GEN_AI_REQUEST_MODEL])}`;
}

// ─── LLM output messages ───────────────────────────────────────

function getLlmOutputMessages(
  chatResponse: ChatResponse | null | undefined,
): Record<string, unknown>[] {
  try {
    if (!chatResponse || !(chatResponse instanceof ChatResponse)) {
      return [
        {
          role: 'assistant',
          parts: [{ type: 'text', content: String(chatResponse ?? '') }],
          finish_reason: 'unknown',
        },
      ];
    }

    const parts: Record<string, unknown>[] = [];
    for (const block of chatResponse.content) {
      const part = convertBlockToPart(block);
      if (part) parts.push(part);
    }

    return [
      {
        role: 'assistant',
        parts,
        finish_reason: 'stop',
      },
    ];
  } catch {
    return [
      {
        role: 'assistant',
        parts: [{ type: 'text', content: '<error processing response>' }],
        finish_reason: 'error',
      },
    ];
  }
}

// ─── LLM response attributes ───────────────────────────────────

export function getLlmResponseAttributes(
  chatResponse: ChatResponse | null | undefined,
): Record<string, unknown> {
  const attributes: Record<string, unknown> = {
    [SpanAttributes.GEN_AI_RESPONSE_ID]: chatResponse?.id ?? 'unknown_id',
    [SpanAttributes.GEN_AI_RESPONSE_FINISH_REASONS]: '["stop"]',
  };

  if (chatResponse?.usage) {
    const usage = chatResponse.usage;
    attributes[SpanAttributes.GEN_AI_USAGE_INPUT_TOKENS] = usage.inputTokens;
    attributes[SpanAttributes.GEN_AI_USAGE_OUTPUT_TOKENS] = usage.outputTokens;

    // Cache fields from extra metadata
    if (usage.extra) {
      const cacheInput = usage.extra['cacheInputTokens'] ?? usage.extra['cache_input_tokens'];
      if (cacheInput !== undefined) {
        attributes[SpanAttributes.AGENTSCOPE_CACHE_INPUT_TOKENS] = cacheInput as number;
      }
      const cacheCreation = usage.extra['cacheCreationInputTokens'] ?? usage.extra['cache_creation_input_tokens'];
      if (cacheCreation !== undefined) {
        attributes[SpanAttributes.AGENTSCOPE_CACHE_CREATION_INPUT_TOKENS] = cacheCreation as number;
      }
    }
  }

  const outputMessages = getLlmOutputMessages(chatResponse);
  if (outputMessages.length > 0) {
    attributes[SpanAttributes.GEN_AI_OUTPUT_MESSAGES] = serializeToStr(outputMessages);
  }

  return attributes;
}

// ─── Agent messages ────────────────────────────────────────────

function getAgentMessages(msg: Msg | Msg[]): Record<string, unknown>[] {
  try {
    const msgs = Array.isArray(msg) ? msg : [msg];
    const formatted: Record<string, unknown>[] = [];

    for (const m of msgs) {
      const parts: Record<string, unknown>[] = [];
      // getContentBlocks returns ContentBlock[]
      const blocks = m.getContentBlocks();
      for (const block of blocks) {
        const part = convertBlockToPart(block);
        if (part) parts.push(part);
      }

      formatted.push({
        role: m.role,
        parts,
        name: m.name ?? '',
        finish_reason: 'stop',
      });
    }

    return formatted;
  } catch {
    // Fallback
    try {
      const single = Array.isArray(msg) ? msg[0] : msg;
      return [
        {
          role: single.role,
          parts: [
            {
              type: 'text',
              content: single.content ? String(single.content) : '',
            },
          ],
          name: single.name ?? '',
          finish_reason: 'stop',
        },
      ];
    } catch {
      return [];
    }
  }
}

// ─── Agent request attributes ──────────────────────────────────

export function getAgentRequestAttributes(
  instance: Agent,
  kwargs: Record<string, unknown>,
): Record<string, string> {
  const attributes: Record<string, string> = {
    [SpanAttributes.GEN_AI_OPERATION_NAME]: OperationNameValues.INVOKE_AGENT,
    [SpanAttributes.GEN_AI_AGENT_NAME]: instance.name,
    [SpanAttributes.GEN_AI_AGENT_DESCRIPTION]: instance.name, // fallback — no inspect.getdoc in TS
  };

  const inputs = kwargs.inputs;
  if (inputs !== undefined) {
    if (inputs instanceof Msg || Array.isArray(inputs)) {
      const inputMsgs = getAgentMessages(inputs as Msg | Msg[]);
      attributes[SpanAttributes.GEN_AI_INPUT_MESSAGES] = serializeToStr(inputMsgs) as string;
    } else {
      const evt = inputs as Record<string, unknown>;
      const eventType = evt.type as string | undefined;
      if (eventType === 'user_confirm_result') {
        attributes[SpanAttributes.AGENTSCOPE_INCOMING_EVENT_TYPE] = 'user_confirm_result';
      } else if (eventType === 'external_execution_result') {
        attributes[SpanAttributes.AGENTSCOPE_INCOMING_EVENT_TYPE] = 'external_execution_result';
      }
    }
  }

  return attributes;
}

// ─── Agent span name ───────────────────────────────────────────

export function getAgentSpanName(attributes: Record<string, string>): string {
  return `${attributes[SpanAttributes.GEN_AI_OPERATION_NAME]} ${attributes[SpanAttributes.GEN_AI_AGENT_NAME]}`;
}

// ─── Agent response attributes ─────────────────────────────────

export function getAgentResponseAttributes(
  agentResponse: Msg,
): Record<string, string> {
  return {
    [SpanAttributes.GEN_AI_OUTPUT_MESSAGES]: serializeToStr(
      getAgentMessages(agentResponse),
    ) as string,
  };
}

// ─── Tool request attributes ───────────────────────────────────

export function getToolRequestAttributes(
  instance: Toolkit | undefined,
  toolCall: ToolCallBlock | null | undefined,
): Record<string, string> {
  const attributes: Record<string, string> = {
    [SpanAttributes.GEN_AI_OPERATION_NAME]: OperationNameValues.EXECUTE_TOOL,
  };

  if (toolCall) {
    attributes[SpanAttributes.GEN_AI_TOOL_CALL_ID] = toolCall.id;
    attributes[SpanAttributes.GEN_AI_TOOL_NAME] = toolCall.name;
    // toolCall.input is already a JSON string
    attributes[SpanAttributes.GEN_AI_TOOL_CALL_ARGUMENTS] = toolCall.input;

    if (toolCall.name && instance) {
      const registeredMap = (instance as unknown as Record<string, unknown>).tools as Record<string, unknown> | undefined;
      if (registeredMap && typeof registeredMap === 'object') {
        const registered = registeredMap[toolCall.name] as Record<string, unknown> | undefined;
        if (registered) {
          const toolObj = registered.tool as Record<string, unknown> | undefined;
          if (toolObj && typeof toolObj.description === 'string') {
            attributes[SpanAttributes.GEN_AI_TOOL_DESCRIPTION] = toolObj.description;
          }
        }
      }
    }
  }

  return attributes;
}

// ─── Tool span name ────────────────────────────────────────────

export function getToolSpanName(attributes: Record<string, string>): string {
  return `${attributes[SpanAttributes.GEN_AI_OPERATION_NAME]} ${attributes[SpanAttributes.GEN_AI_TOOL_NAME]}`;
}

// ─── Tool response attributes ──────────────────────────────────

export function getToolResponseAttributes(
  toolResponse: unknown,
): Record<string, string> {
  return {
    [SpanAttributes.GEN_AI_TOOL_CALL_RESULT]: serializeToStr(toolResponse) as string,
  };
}
