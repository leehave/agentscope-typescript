import type { AgentMessage, AgentModelConfig, AgentToolManifest, ChatRole } from "@island-agent/shared";

export interface LlmMessage {
  role: ChatRole;
  content: string;
  name?: string;
  toolCallId?: string;
}

export interface LlmStreamRequest {
  model: AgentModelConfig;
  messages: LlmMessage[];
  tools: AgentToolManifest[];
  abortSignal?: AbortSignal;
}

export interface LlmToolCall {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
}

export type LlmStreamChunk =
  | { type: "text"; delta: string }
  | { type: "tool_call"; call: LlmToolCall }
  | { type: "done" };

export function toLlmMessage(message: AgentMessage): LlmMessage {
  return {
    role: message.role,
    content: message.content,
    ...(message.toolName ? { name: message.toolName } : {}),
    ...(message.toolCallId ? { toolCallId: message.toolCallId } : {}),
  };
}
