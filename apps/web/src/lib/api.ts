import type {
  ActionRunResponse,
  AgentMessage,
  AgentModelConfig,
  AgentSession,
  AgentStreamEvent,
  PluginCatalogResponse,
  PluginManifest,
} from "@island-agent/shared";

const API_BASE = process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:4000/api";

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...init?.headers,
    },
    cache: "no-store",
  });

  if (!response.ok) {
    throw new Error(`Request failed: ${response.status} ${response.statusText}`);
  }

  return response.json() as Promise<T>;
}

// ── Plugins ──────────────────────────────────────────────

export function getPluginCatalog(): Promise<PluginCatalogResponse> {
  return request<PluginCatalogResponse>("/plugins");
}

export function setPluginEnabled(pluginId: string, enabled: boolean): Promise<PluginManifest> {
  return request<PluginManifest>(`/plugins/${pluginId}/enabled`, {
    method: "PATCH",
    body: JSON.stringify({ enabled }),
  });
}

export function getExtensionData(extensionId: string): Promise<Record<string, unknown>> {
  return request<Record<string, unknown>>(`/plugins/extensions/${extensionId}/data`);
}

export function runPluginAction(
  pluginId: string,
  actionId: string,
  payload: Record<string, unknown>,
): Promise<ActionRunResponse> {
  return request<ActionRunResponse>(`/plugins/${pluginId}/actions/${actionId}/run`, {
    method: "POST",
    body: JSON.stringify({ payload }),
  });
}

// ── Sessions ─────────────────────────────────────────────

export function listSessions(): Promise<{ items: AgentSession[] }> {
  return request<{ items: AgentSession[] }>("/sessions");
}

export function updateSession(
  sessionId: string,
  data: { title?: string; systemPrompt?: string; modelId?: string; metadata?: Record<string, unknown> },
): Promise<AgentSession> {
  return request<AgentSession>(`/sessions/${sessionId}`, {
    method: "PATCH",
    body: JSON.stringify(data),
  });
}

// ── Messages ─────────────────────────────────────────────

export function listMessages(sessionId: string): Promise<{ items: AgentMessage[] }> {
  return request<{ items: AgentMessage[] }>(`/sessions/${sessionId}/messages`);
}

// ── Models ───────────────────────────────────────────────

export function listModels(): Promise<{ items: AgentModelConfig[] }> {
  return request<{ items: AgentModelConfig[] }>("/models");
}

export function upsertModel(data: Partial<AgentModelConfig> & { name: string; provider: AgentModelConfig["provider"]; model: string }): Promise<AgentModelConfig> {
  return request<AgentModelConfig>("/models", {
    method: "POST",
    body: JSON.stringify(data),
  });
}

// ── Agent Stream ─────────────────────────────────────────

export interface StreamChatParams {
  content: string;
  sessionId?: string | undefined;
  modelId?: string | undefined;
  systemPrompt?: string | undefined;
  metadata?: Record<string, unknown> | undefined;
  abortSignal?: AbortSignal | undefined;
}

export async function* streamChat(params: StreamChatParams): AsyncGenerator<AgentStreamEvent> {
  const response = await fetch(`${API_BASE}/agent/stream`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      content: params.content,
      sessionId: params.sessionId,
      modelId: params.modelId,
      systemPrompt: params.systemPrompt,
      metadata: params.metadata,
    }),
    signal: params.abortSignal ?? null,
    cache: "no-store",
  });

  if (!response.ok) {
    throw new Error(`Stream request failed: ${response.status} ${response.statusText}`);
  }

  const reader = response.body?.getReader();
  if (!reader) throw new Error("No response body");

  const decoder = new TextDecoder();
  let buffer = "";

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;

    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";

    let eventType = "";
    for (const line of lines) {
      if (line.startsWith("event: ")) {
        eventType = line.slice(7).trim();
      } else if (line.startsWith("data: ") && eventType) {
        try {
          const event = JSON.parse(line.slice(6)) as AgentStreamEvent;
          // Override the type with the SSE event name for consistency
          yield { ...event, type: eventType } as AgentStreamEvent;
        } catch {
          // Skip malformed JSON
        }
        eventType = "";
      } else if (line.trim() === "") {
        eventType = "";
      }
    }
  }
}

export function stopAgentStream(sessionId: string): Promise<{ success: boolean }> {
  return request<{ success: boolean }>(`/agent/stream/${sessionId}/stop`, { method: "POST" });
}

export function getAgentStreamStatus(sessionId: string): Promise<{ isRunning: boolean }> {
  return request<{ isRunning: boolean }>(`/agent/stream/${sessionId}/status`);
}
