import type { ActionRunResponse } from "@island-agent/shared";
import type { PluginRuntime } from "../plugin.contract.js";

export const workspacePlugin: PluginRuntime = {
  manifest: {
    id: "workspace-core",
    name: "Workspace Core",
    version: "1.0.0",
    description: "Project sessions, command routing, and the primary operating surface.",
    category: "core",
    defaultEnabled: true,
    capabilities: ["sessions", "commands", "activity"],
  },
  ui: [
    {
      id: "workspace-command-center",
      pluginId: "workspace-core",
      slot: "workspace.primary",
      title: "Command Center",
      order: 10,
      component: "command-panel",
      dataEndpoint: "/api/plugins/extensions/workspace-command-center/data",
      actions: [
        {
          id: "run-command",
          label: "Run",
          intent: "primary",
          endpoint: "/api/plugins/workspace-core/actions/run-command/run",
          method: "POST",
        },
      ],
    },
    {
      id: "workspace-activity",
      pluginId: "workspace-core",
      slot: "workspace.sidebar",
      title: "Activity",
      order: 20,
      component: "activity-feed",
      dataEndpoint: "/api/plugins/extensions/workspace-activity/data",
      actions: [],
    },
  ],
  async getData(extensionId) {
    if (extensionId === "workspace-command-center") {
      return {
        prompt: "Ask the workspace to inspect code, run a task, or compose a plan.",
        suggestions: ["Inspect plugins", "Draft architecture", "Run health checks"],
        context: {
          branch: "local",
          runtime: "NestJS + Next.js",
          mode: "manifest-driven",
        },
      };
    }

    return {
      items: [
        { id: "evt-1", label: "Workspace shell loaded", tone: "success", at: "09:14" },
        { id: "evt-2", label: "3 UI extensions mounted", tone: "neutral", at: "09:16" },
        { id: "evt-3", label: "Plugin catalog synchronized", tone: "success", at: "09:18" },
      ],
    };
  },
  async runAction(actionId, request): Promise<ActionRunResponse> {
    if (actionId !== "run-command") {
      return { actionId, accepted: false, message: "Unsupported action." };
    }

    const command = String(request.payload?.command ?? "").trim();
    return {
      actionId,
      accepted: command.length > 0,
      message: command.length > 0
        ? `Queued command: ${command}`
        : "Command cannot be empty.",
      result: {
        command,
        queuedAt: new Date().toISOString(),
      },
    };
  },
};
