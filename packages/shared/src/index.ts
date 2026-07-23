export type PluginStatus = "enabled" | "disabled" | "error";

export type UiSlot =
  | "workspace.sidebar"
  | "workspace.primary"
  | "workspace.inspector"
  | "settings.panel";

export type UiComponentKind =
  | "metric-strip"
  | "activity-feed"
  | "command-panel"
  | "table"
  | "settings-form";

export interface UiActionManifest {
  id: string;
  label: string;
  intent: "primary" | "secondary" | "danger";
  endpoint: string;
  method: "GET" | "POST";
}

export interface UiExtensionManifest {
  id: string;
  pluginId: string;
  slot: UiSlot;
  title: string;
  order: number;
  component: UiComponentKind;
  dataEndpoint: string;
  actions: UiActionManifest[];
}

export interface PluginManifest {
  id: string;
  name: string;
  version: string;
  description: string;
  category: "core" | "workspace" | "integration" | "automation";
  status: PluginStatus;
  health: "ready" | "degraded" | "offline";
  capabilities: string[];
  ui: UiExtensionManifest[];
}

export interface PluginCatalogResponse {
  plugins: PluginManifest[];
  slots: Record<UiSlot, UiExtensionManifest[]>;
}

export interface ActionRunRequest {
  payload?: Record<string, unknown>;
}

export interface ActionRunResponse {
  actionId: string;
  accepted: boolean;
  message: string;
  result?: Record<string, unknown>;
}

export type ChatRole = "system" | "user" | "assistant" | "tool";

export type PiProviderId =
  | "openai"
  | "anthropic"
  | "deepseek"
  | "google"
  | "xai"
  | "groq"
  | "moonshotai"
  | "moonshotai-cn"
  | "mistral"
  | "openrouter"
  | "local"
  | (string & {});

export interface AgentModelConfig {
  id: string;
  name: string;
  provider: PiProviderId;
  model: string;
  baseUrl?: string;
  apiKeyEnv?: string;
  temperature: number;
  maxTokens: number;
  enabled: boolean;
  topP?: number;
  topK?: number;
  thinkingEnabled?: boolean;
  thinkingBudget?: number;
  reasoningEffort?: string;
  parallelToolCalls?: boolean;
  voice?: string;
  isDefault?: boolean;
}

export interface AgentSession {
  id: string;
  userId: string;
  title: string;
  modelId: string;
  systemPrompt: string;
  workspacePath?: string;
  metadata: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export interface AgentMessage {
  id: string;
  sessionId: string;
  role: ChatRole;
  content: string;
  toolName?: string;
  toolCallId?: string;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface ToolParameterSchema {
  type: "string" | "number" | "boolean" | "object" | "array";
  description?: string;
  required?: boolean;
  enum?: string[];
}

export interface AgentToolManifest {
  name: string;
  title: string;
  description: string;
  parameters: Record<string, ToolParameterSchema>;
  dangerLevel: "safe" | "write" | "network" | "dangerous";
}

export type AgentStreamEvent =
  | {
      type: "session";
      session: AgentSession;
    }
  | {
      type: "message.created";
      message: AgentMessage;
    }
  | {
      type: "message.delta";
      messageId: string;
      delta: string;
    }
  | {
      type: "tool.call";
      callId: string;
      name: string;
      arguments: Record<string, unknown>;
    }
  | {
      type: "tool.result";
      callId: string;
      name: string;
      result: unknown;
    }
  | {
      type: "message.completed";
      message: AgentMessage;
    }
  | {
      type: "error";
      message: string;
      code: string;
    }
  | {
      type: "done";
      reason: "stop" | "cancelled" | "error";
    };

export interface AgentRunResponse {
  session: AgentSession;
  events: AgentStreamEvent[];
  assistantMessage?: AgentMessage;
}

export interface SerializableToolCallBlock {
  type: "tool_call";
  id: string;
  name: string;
  input: string;
}

export interface SerializableToolResultBlock {
  type: "tool_result";
  id: string;
  name: string;
  output: string | Array<{ text: string }>;
  state: "success" | "error" | "denied" | "interrupted";
}
