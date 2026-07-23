import { Inject, Injectable, Logger } from "@nestjs/common";
import type { AgentToolManifest } from "@island-agent/shared";
import { PluginRegistryService } from "../plugins/plugin-registry.service.js";

export interface ServerToolContext {
  userId: string;
  sessionId: string;
  abortSignal?: AbortSignal;
}

export interface ServerTool {
  manifest: AgentToolManifest;
  execute(args: Record<string, unknown>, context: ServerToolContext): Promise<unknown>;
}

@Injectable()
export class ToolRegistryService {
  private readonly logger = new Logger(ToolRegistryService.name);
  private readonly tools = new Map<string, ServerTool>();

  constructor(
    @Inject(PluginRegistryService)
    private readonly plugins: PluginRegistryService,
  ) {
    this.register({
      manifest: {
        name: "clock_now",
        title: "Current time",
        description: "Return the current ISO timestamp and locale time.",
        dangerLevel: "safe",
        parameters: {},
      },
      execute: async () => ({
        iso: new Date().toISOString(),
        locale: new Date().toLocaleString(),
      }),
    });

    this.register({
      manifest: {
        name: "plugin_action",
        title: "Run plugin action",
        description: "Invoke a registered backend plugin action by plugin id and action id.",
        dangerLevel: "write",
        parameters: {
          pluginId: { type: "string", required: true, description: "Plugin id." },
          actionId: { type: "string", required: true, description: "Action id." },
          payload: { type: "object", description: "Action payload." },
        },
      },
      execute: async (args) => {
        const pluginId = requireString(args.pluginId, "pluginId");
        const actionId = requireString(args.actionId, "actionId");
        const payload = isRecord(args.payload) ? args.payload : {};
        return this.plugins.runAction(pluginId, actionId, { payload });
      },
    });

    this.register({
      manifest: {
        name: "inspect_plugins",
        title: "Inspect plugins",
        description: "Return enabled plugins and mounted UI extensions.",
        dangerLevel: "safe",
        parameters: {},
      },
      execute: async () => this.plugins.getCatalog(),
    });
  }

  register(tool: ServerTool): void {
    if (this.tools.has(tool.manifest.name)) {
      this.logger.warn(`Tool ${tool.manifest.name} already registered; replacing it.`);
    }
    this.tools.set(tool.manifest.name, tool);
  }

  list(): AgentToolManifest[] {
    return Array.from(this.tools.values()).map((tool) => tool.manifest);
  }

  listServerTools(): ServerTool[] {
    return Array.from(this.tools.values());
  }

  async execute(name: string, args: Record<string, unknown>, context: ServerToolContext): Promise<unknown> {
    const tool = this.tools.get(name);
    if (!tool) {
      throw new Error(`Unknown tool: ${name}`);
    }
    validateRequiredArgs(tool.manifest, args);
    return tool.execute(args, context);
  }
}

function validateRequiredArgs(manifest: AgentToolManifest, args: Record<string, unknown>): void {
  for (const [name, schema] of Object.entries(manifest.parameters)) {
    if (schema.required && args[name] === undefined) {
      throw new Error(`Missing required argument: ${name}`);
    }
  }
}

function requireString(value: unknown, name: string): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new Error(`${name} must be a non-empty string`);
  }
  return value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
