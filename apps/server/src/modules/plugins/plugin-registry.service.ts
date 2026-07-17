import { Injectable, Logger } from "@nestjs/common";
import type {
  ActionRunRequest,
  ActionRunResponse,
  PluginCatalogResponse,
  PluginManifest,
  UiExtensionManifest,
  UiSlot,
} from "@island-agent/shared";
import { DomainNotFoundError } from "../../common/not-found.error.js";
import { automationPlugin } from "./definitions/automation.plugin.js";
import { knowledgePlugin } from "./definitions/knowledge.plugin.js";
import { workspacePlugin } from "./definitions/workspace.plugin.js";
import type { PluginRuntime } from "./plugin.contract.js";

const SLOT_ORDER: UiSlot[] = [
  "workspace.sidebar",
  "workspace.primary",
  "workspace.inspector",
  "settings.panel",
];

@Injectable()
export class PluginRegistryService {
  private readonly logger = new Logger(PluginRegistryService.name);
  private readonly runtimes = new Map<string, PluginRuntime>();
  private readonly enabled = new Map<string, boolean>();

  constructor() {
    [workspacePlugin, knowledgePlugin, automationPlugin].forEach((plugin) => {
      this.runtimes.set(plugin.manifest.id, plugin);
      this.enabled.set(plugin.manifest.id, plugin.manifest.defaultEnabled);
    });
  }

  async getCatalog(): Promise<PluginCatalogResponse> {
    const plugins = await Promise.all(
      Array.from(this.runtimes.values()).map((runtime) => this.toManifest(runtime)),
    );
    const slots = this.groupSlots(plugins.flatMap((plugin) => plugin.ui));

    return { plugins, slots };
  }

  async setEnabled(pluginId: string, nextEnabled: boolean): Promise<PluginManifest> {
    const runtime = this.requirePlugin(pluginId);
    this.enabled.set(pluginId, nextEnabled);
    this.logger.log(`Plugin ${pluginId} ${nextEnabled ? "enabled" : "disabled"}`);
    return this.toManifest(runtime);
  }

  async getExtensionData(extensionId: string): Promise<Record<string, unknown>> {
    const { runtime } = this.requireExtension(extensionId);
    if (!this.isEnabled(runtime.manifest.id)) {
      return { state: "disabled", rows: [], items: [] };
    }
    return runtime.getData(extensionId);
  }

  async runAction(
    pluginId: string,
    actionId: string,
    request: ActionRunRequest,
  ): Promise<ActionRunResponse> {
    const runtime = this.requirePlugin(pluginId);
    if (!this.isEnabled(pluginId)) {
      return {
        actionId,
        accepted: false,
        message: "Plugin is disabled.",
      };
    }
    return runtime.runAction(actionId, request);
  }

  private async toManifest(runtime: PluginRuntime): Promise<PluginManifest> {
    const status = this.isEnabled(runtime.manifest.id) ? "enabled" : "disabled";
    const health: PluginManifest["health"] = status === "enabled"
      ? await runtime.healthCheck?.().catch((): PluginManifest["health"] => "degraded") ?? "ready"
      : "offline";

    return {
      id: runtime.manifest.id,
      name: runtime.manifest.name,
      version: runtime.manifest.version,
      description: runtime.manifest.description,
      category: runtime.manifest.category,
      capabilities: runtime.manifest.capabilities,
      status,
      health,
      ui: status === "enabled" ? runtime.ui : [],
    };
  }

  private groupSlots(extensions: UiExtensionManifest[]): Record<UiSlot, UiExtensionManifest[]> {
    return SLOT_ORDER.reduce((acc, slot) => {
      acc[slot] = extensions
        .filter((extension) => extension.slot === slot)
        .sort((left, right) => left.order - right.order);
      return acc;
    }, {} as Record<UiSlot, UiExtensionManifest[]>);
  }

  private isEnabled(pluginId: string): boolean {
    return this.enabled.get(pluginId) ?? false;
  }

  private requirePlugin(pluginId: string): PluginRuntime {
    const runtime = this.runtimes.get(pluginId);
    if (!runtime) {
      throw new DomainNotFoundError("Plugin", pluginId);
    }
    return runtime;
  }

  private requireExtension(extensionId: string): { runtime: PluginRuntime; extension: UiExtensionManifest } {
    for (const runtime of this.runtimes.values()) {
      const extension = runtime.ui.find((entry) => entry.id === extensionId);
      if (extension) {
        return { runtime, extension };
      }
    }
    throw new DomainNotFoundError("UI extension", extensionId);
  }
}
