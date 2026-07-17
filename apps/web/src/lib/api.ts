import type {
  ActionRunResponse,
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
