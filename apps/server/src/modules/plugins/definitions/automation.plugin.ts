import type { PluginRuntime } from "../plugin.contract.js";

export const automationPlugin: PluginRuntime = {
  manifest: {
    id: "automation-lab",
    name: "Automation Lab",
    version: "1.0.0",
    description: "Schedules recurring checks and exposes operational controls.",
    category: "automation",
    defaultEnabled: true,
    capabilities: ["schedules", "monitors", "webhooks"],
  },
  ui: [
    {
      id: "automation-settings",
      pluginId: "automation-lab",
      slot: "settings.panel",
      title: "Automation",
      order: 10,
      component: "settings-form",
      dataEndpoint: "/api/plugins/extensions/automation-settings/data",
      actions: [
        {
          id: "save-settings",
          label: "Save",
          intent: "primary",
          endpoint: "/api/plugins/automation-lab/actions/save-settings/run",
          method: "POST",
        },
      ],
    },
    {
      id: "automation-runs",
      pluginId: "automation-lab",
      slot: "workspace.inspector",
      title: "Runs",
      order: 20,
      component: "activity-feed",
      dataEndpoint: "/api/plugins/extensions/automation-runs/data",
      actions: [],
    },
  ],
  async getData(extensionId) {
    if (extensionId === "automation-settings") {
      return {
        fields: [
          { name: "enabled", label: "Enabled", type: "boolean", value: true },
          { name: "interval", label: "Interval", type: "select", value: "hourly" },
          { name: "webhook", label: "Webhook", type: "text", value: "" },
        ],
      };
    }

    return {
      items: [
        { id: "run-1", label: "Repository monitor completed", tone: "success", at: "09:01" },
        { id: "run-2", label: "Dependency audit scheduled", tone: "neutral", at: "10:00" },
      ],
    };
  },
  async runAction(actionId, request) {
    const response = {
      actionId,
      accepted: actionId === "save-settings",
      message: actionId === "save-settings"
        ? "Automation settings saved."
        : "Unsupported action.",
    };
    return request.payload ? { ...response, result: request.payload } : response;
  },
};
