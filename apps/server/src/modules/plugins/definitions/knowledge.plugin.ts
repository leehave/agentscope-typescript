import type { PluginRuntime } from "../plugin.contract.js";

export const knowledgePlugin: PluginRuntime = {
  manifest: {
    id: "knowledge-hub",
    name: "Knowledge Hub",
    version: "1.0.0",
    description: "Indexes project documents and exposes retrieval widgets to the workspace.",
    category: "workspace",
    defaultEnabled: true,
    capabilities: ["documents", "search", "retrieval"],
  },
  ui: [
    {
      id: "knowledge-metrics",
      pluginId: "knowledge-hub",
      slot: "workspace.inspector",
      title: "Knowledge",
      order: 10,
      component: "metric-strip",
      dataEndpoint: "/api/plugins/extensions/knowledge-metrics/data",
      actions: [
        {
          id: "sync-index",
          label: "Sync",
          intent: "secondary",
          endpoint: "/api/plugins/knowledge-hub/actions/sync-index/run",
          method: "POST",
        },
      ],
    },
    {
      id: "knowledge-sources",
      pluginId: "knowledge-hub",
      slot: "workspace.primary",
      title: "Sources",
      order: 30,
      component: "table",
      dataEndpoint: "/api/plugins/extensions/knowledge-sources/data",
      actions: [],
    },
  ],
  async getData(extensionId) {
    if (extensionId === "knowledge-metrics") {
      return {
        metrics: [
          { label: "Sources", value: "18", delta: "+4" },
          { label: "Chunks", value: "1,284", delta: "+91" },
          { label: "Freshness", value: "96%", delta: "stable" },
        ],
      };
    }

    return {
      columns: ["Name", "Type", "Status", "Updated"],
      rows: [
        ["Architecture notes", "Markdown", "Indexed", "Today"],
        ["API contract", "OpenAPI", "Indexed", "Yesterday"],
        ["Product flows", "Doc", "Queued", "2 days ago"],
      ],
    };
  },
  async runAction(actionId) {
    return {
      actionId,
      accepted: actionId === "sync-index",
      message: actionId === "sync-index"
        ? "Knowledge sync started."
        : "Unsupported action.",
    };
  },
};
