import type {
  ActionRunRequest,
  ActionRunResponse,
  PluginManifest,
  UiExtensionManifest,
} from "@island-agent/shared";

export interface PluginRuntime {
  manifest: Omit<PluginManifest, "status" | "health" | "ui"> & {
    defaultEnabled: boolean;
  };
  ui: UiExtensionManifest[];
  getData(extensionId: string): Promise<Record<string, unknown>>;
  runAction(actionId: string, request: ActionRunRequest): Promise<ActionRunResponse>;
  healthCheck?(): Promise<PluginManifest["health"]>;
}
