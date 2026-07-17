"use client";

import { useEffect, useMemo, useState } from "react";
import {
  Activity,
  Bot,
  Boxes,
  CheckCircle2,
  CircleSlash,
  Database,
  Loader2,
  Play,
  Plug,
  RefreshCcw,
  Search,
  Settings2,
  ShieldCheck,
  SlidersHorizontal,
} from "lucide-react";
import type {
  PluginCatalogResponse,
  PluginManifest,
  UiExtensionManifest,
  UiSlot,
} from "@island-agent/shared";
import {
  getExtensionData,
  getPluginCatalog,
  runPluginAction,
  setPluginEnabled,
} from "@/lib/api";

const EMPTY_SLOTS: Record<UiSlot, UiExtensionManifest[]> = {
  "workspace.sidebar": [],
  "workspace.primary": [],
  "workspace.inspector": [],
  "settings.panel": [],
};

export function PluginWorkspace() {
  const [catalog, setCatalog] = useState<PluginCatalogResponse | null>(null);
  const [selectedPluginId, setSelectedPluginId] = useState<string>("workspace-core");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  async function refresh() {
    setLoading(true);
    setError(null);
    try {
      const nextCatalog = await getPluginCatalog();
      setCatalog(nextCatalog);
      if (!nextCatalog.plugins.some((plugin) => plugin.id === selectedPluginId)) {
        setSelectedPluginId(nextCatalog.plugins[0]?.id ?? "");
      }
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Unable to load catalog");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void refresh();
  }, []);

  const selectedPlugin = useMemo(
    () => catalog?.plugins.find((plugin) => plugin.id === selectedPluginId),
    [catalog, selectedPluginId],
  );

  async function togglePlugin(plugin: PluginManifest) {
    const enabled = plugin.status !== "enabled";
    const updated = await setPluginEnabled(plugin.id, enabled);
    setCatalog((current) => {
      if (!current) {
        return current;
      }
      const plugins = current.plugins.map((entry) => entry.id === updated.id ? updated : entry);
      const slots = plugins.flatMap((entry) => entry.ui).reduce((acc, extension) => {
        acc[extension.slot].push(extension);
        return acc;
      }, { ...EMPTY_SLOTS } as Record<UiSlot, UiExtensionManifest[]>);
      Object.values(slots).forEach((extensions) => extensions.sort((a, b) => a.order - b.order));
      return { plugins, slots };
    });
  }

  return (
    <main className="min-h-screen px-5 py-5 text-[color:var(--foreground)] lg:px-7">
      <div className="mx-auto grid max-w-[1540px] grid-cols-1 gap-4 lg:grid-cols-[260px_minmax(0,1fr)_340px]">
        <aside className="min-h-[calc(100vh-40px)] border-r border-[color:var(--line)] pr-4">
          <div className="mb-7 flex items-center justify-between">
            <div>
              <div className="text-[11px] uppercase tracking-[0.18em] text-[color:var(--muted)]">Island Agent</div>
              <h1 className="mt-1 text-2xl font-semibold tracking-normal">Plugin UI</h1>
            </div>
            <button
              className="grid h-9 w-9 place-items-center rounded-md border border-[color:var(--line)] bg-[color:var(--panel)]"
              onClick={() => void refresh()}
              title="Refresh catalog"
            >
              {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCcw className="h-4 w-4" />}
            </button>
          </div>

          <div className="mb-4 flex items-center gap-2 rounded-md border border-[color:var(--line)] bg-[color:var(--panel)] px-3 py-2">
            <Search className="h-4 w-4 text-[color:var(--muted)]" />
            <input
              className="w-full bg-transparent text-sm outline-none placeholder:text-[color:var(--muted)]"
              placeholder="Filter plugins"
            />
          </div>

          <nav className="space-y-1">
            {(catalog?.plugins ?? []).map((plugin) => (
              <button
                key={plugin.id}
                onClick={() => setSelectedPluginId(plugin.id)}
                className={`w-full rounded-md px-3 py-3 text-left ${
                  selectedPluginId === plugin.id
                    ? "bg-[color:var(--panel-strong)]"
                    : "hover:bg-[rgba(255,255,255,0.58)]"
                }`}
              >
                <span className="flex items-center justify-between gap-3">
                  <span className="flex min-w-0 items-center gap-3">
                    <PluginIcon category={plugin.category} />
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-medium">{plugin.name}</span>
                      <span className="block truncate text-xs text-[color:var(--muted)]">{plugin.id}</span>
                    </span>
                  </span>
                  <StatusDot status={plugin.status} />
                </span>
              </button>
            ))}
          </nav>

          {error ? (
            <div className="mt-5 rounded-md border border-[rgba(184,66,66,0.28)] bg-[rgba(184,66,66,0.07)] px-3 py-2 text-sm text-[color:var(--danger)]">
              {error}
            </div>
          ) : null}
        </aside>

        <section className="min-h-[calc(100vh-40px)] px-0 lg:px-2">
          <header className="mb-5 flex flex-wrap items-start justify-between gap-4 border-b border-[color:var(--line)] pb-4">
            <div>
              <div className="flex items-center gap-2 text-sm text-[color:var(--muted)]">
                <ShieldCheck className="h-4 w-4 text-[color:var(--accent)]" />
                Manifest driven workspace
              </div>
              <h2 className="mt-2 text-3xl font-semibold tracking-normal">Composable operations surface</h2>
            </div>
            <div className="flex items-center gap-2 text-sm">
              <span className="rounded-md border border-[color:var(--line)] bg-[color:var(--panel)] px-3 py-2">
                {catalog?.plugins.length ?? 0} plugins
              </span>
              <span className="rounded-md border border-[color:var(--line)] bg-[color:var(--panel)] px-3 py-2">
                {countExtensions(catalog)} extensions
              </span>
            </div>
          </header>

          <div className="grid gap-4">
            {(catalog?.slots["workspace.primary"] ?? []).map((extension) => (
              <ExtensionHost key={extension.id} extension={extension} />
            ))}
            {!loading && (catalog?.slots["workspace.primary"] ?? []).length === 0 ? (
              <EmptyState />
            ) : null}
          </div>
        </section>

        <aside className="min-h-[calc(100vh-40px)] border-l border-[color:var(--line)] pl-4">
          <div className="mb-4 flex items-center justify-between">
            <div>
              <h2 className="text-lg font-semibold">Inspector</h2>
              <p className="text-sm text-[color:var(--muted)]">Runtime status and mounted controls.</p>
            </div>
            <Settings2 className="h-5 w-5 text-[color:var(--muted)]" />
          </div>

          {selectedPlugin ? (
            <PluginDetails plugin={selectedPlugin} onToggle={() => void togglePlugin(selectedPlugin)} />
          ) : null}

          <div className="mt-5 space-y-4">
            {(catalog?.slots["workspace.inspector"] ?? []).map((extension) => (
              <ExtensionHost key={extension.id} extension={extension} compact />
            ))}
            {(catalog?.slots["settings.panel"] ?? []).map((extension) => (
              <ExtensionHost key={extension.id} extension={extension} compact />
            ))}
          </div>
        </aside>
      </div>
    </main>
  );
}

function PluginDetails({ plugin, onToggle }: { plugin: PluginManifest; onToggle: () => void }) {
  return (
    <section className="rounded-md border border-[color:var(--line)] bg-[color:var(--panel)] p-4">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h3 className="font-semibold">{plugin.name}</h3>
          <p className="mt-1 text-sm leading-5 text-[color:var(--muted)]">{plugin.description}</p>
        </div>
        <button
          onClick={onToggle}
          className={`rounded-md px-3 py-1.5 text-sm font-medium ${
            plugin.status === "enabled"
              ? "border border-[color:var(--line)] text-[color:var(--foreground)]"
              : "bg-[color:var(--accent)] text-white"
          }`}
        >
          {plugin.status === "enabled" ? "Disable" : "Enable"}
        </button>
      </div>
      <div className="mt-4 flex flex-wrap gap-2">
        {plugin.capabilities.map((capability) => (
          <span key={capability} className="rounded-md bg-[rgba(29,118,111,0.1)] px-2 py-1 text-xs text-[color:var(--accent-dark)]">
            {capability}
          </span>
        ))}
      </div>
    </section>
  );
}

function ExtensionHost({ extension, compact = false }: { extension: UiExtensionManifest; compact?: boolean }) {
  const [data, setData] = useState<Record<string, unknown> | null>(null);
  const [command, setCommand] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    getExtensionData(extension.id)
      .then(setData)
      .catch((error: unknown) => setData({ error: error instanceof Error ? error.message : "Unable to load data" }))
      .finally(() => setLoading(false));
  }, [extension.id]);

  async function runFirstAction(payload: Record<string, unknown>) {
    const action = extension.actions[0];
    if (!action) {
      return;
    }
    const result = await runPluginAction(extension.pluginId, action.id, payload);
    setMessage(result.message);
  }

  return (
    <section className="rounded-md border border-[color:var(--line)] bg-[color:var(--panel)] p-4">
      <div className="mb-3 flex items-center justify-between gap-3">
        <div>
          <h3 className="font-semibold">{extension.title}</h3>
          <p className="text-xs text-[color:var(--muted)]">{extension.pluginId} · {extension.component}</p>
        </div>
        <ComponentIcon kind={extension.component} />
      </div>

      {loading ? <div className="h-20 animate-pulse rounded-md bg-[rgba(0,0,0,0.05)]" /> : null}
      {!loading && extension.component === "command-panel" ? (
        <div className="space-y-3">
          <div className="flex gap-2">
            <input
              value={command}
              onChange={(event) => setCommand(event.target.value)}
              className="min-w-0 flex-1 rounded-md border border-[color:var(--line)] bg-white px-3 py-2 text-sm outline-none focus:border-[color:var(--accent)]"
              placeholder={String(data?.prompt ?? "Type a command")}
            />
            <button
              onClick={() => void runFirstAction({ command })}
              className="inline-flex items-center gap-2 rounded-md bg-[color:var(--accent)] px-3 py-2 text-sm font-medium text-white"
            >
              <Play className="h-4 w-4" />
              Run
            </button>
          </div>
          <div className="flex flex-wrap gap-2">
            {asStringArray(data?.suggestions).map((suggestion) => (
              <button
                key={suggestion}
                onClick={() => setCommand(suggestion)}
                className="rounded-md border border-[color:var(--line)] px-2 py-1 text-xs text-[color:var(--muted)] hover:text-[color:var(--foreground)]"
              >
                {suggestion}
              </button>
            ))}
          </div>
        </div>
      ) : null}

      {!loading && extension.component === "metric-strip" ? <MetricStrip data={data} /> : null}
      {!loading && extension.component === "activity-feed" ? <ActivityFeed data={data} /> : null}
      {!loading && extension.component === "table" ? <DataTable data={data} compact={compact} /> : null}
      {!loading && extension.component === "settings-form" ? (
        <SettingsForm data={data} onSave={(payload) => void runFirstAction(payload)} />
      ) : null}

      {message ? <p className="mt-3 text-sm text-[color:var(--accent-dark)]">{message}</p> : null}
      {data?.error ? <p className="mt-3 text-sm text-[color:var(--danger)]">{String(data.error)}</p> : null}
    </section>
  );
}

function MetricStrip({ data }: { data: Record<string, unknown> | null }) {
  const metrics = Array.isArray(data?.metrics) ? data.metrics : [];
  return (
    <div className="grid grid-cols-3 gap-2">
      {metrics.map((metric, index) => {
        const item = metric as { label?: string; value?: string; delta?: string };
        return (
          <div key={`${item.label ?? "metric"}-${index}`} className="rounded-md bg-[rgba(0,0,0,0.035)] p-3">
            <div className="text-xs text-[color:var(--muted)]">{item.label}</div>
            <div className="mt-1 text-xl font-semibold">{item.value}</div>
            <div className="text-xs text-[color:var(--accent-dark)]">{item.delta}</div>
          </div>
        );
      })}
    </div>
  );
}

function ActivityFeed({ data }: { data: Record<string, unknown> | null }) {
  const items = Array.isArray(data?.items) ? data.items : [];
  return (
    <div className="space-y-3">
      {items.map((raw) => {
        const item = raw as { id?: string; label?: string; tone?: string; at?: string };
        return (
          <div key={item.id ?? item.label} className="flex items-start gap-3">
            <StatusDot status={item.tone === "success" ? "enabled" : "disabled"} />
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm">{item.label}</div>
              <div className="text-xs text-[color:var(--muted)]">{item.at}</div>
            </div>
          </div>
        );
      })}
    </div>
  );
}

function DataTable({ data, compact }: { data: Record<string, unknown> | null; compact: boolean }) {
  const columns = asStringArray(data?.columns);
  const rows = Array.isArray(data?.rows) ? data.rows as string[][] : [];
  return (
    <div className="overflow-hidden rounded-md border border-[color:var(--line)]">
      <table className="w-full border-collapse text-sm">
        <thead className="bg-[rgba(0,0,0,0.035)] text-left text-xs text-[color:var(--muted)]">
          <tr>{columns.map((column) => <th key={column} className="px-3 py-2 font-medium">{column}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={`${row.join("-")}-${index}`} className="border-t border-[color:var(--line)]">
              {row.slice(0, compact ? 3 : row.length).map((cell, cellIndex) => (
                <td key={`${cell}-${cellIndex}`} className="px-3 py-2">{cell}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function SettingsForm({
  data,
  onSave,
}: {
  data: Record<string, unknown> | null;
  onSave: (payload: Record<string, unknown>) => void;
}) {
  const fields = Array.isArray(data?.fields) ? data.fields : [];
  return (
    <form
      className="space-y-3"
      onSubmit={(event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        onSave(Object.fromEntries(form.entries()));
      }}
    >
      {fields.map((raw) => {
        const field = raw as { name: string; label: string; type: string; value?: string | boolean };
        return (
          <label key={field.name} className="block text-sm">
            <span className="mb-1 block text-xs text-[color:var(--muted)]">{field.label}</span>
            {field.type === "boolean" ? (
              <input name={field.name} type="checkbox" defaultChecked={Boolean(field.value)} className="h-4 w-4 accent-[color:var(--accent)]" />
            ) : field.type === "select" ? (
              <select name={field.name} defaultValue={String(field.value ?? "")} className="w-full rounded-md border border-[color:var(--line)] bg-white px-3 py-2">
                <option value="hourly">Hourly</option>
                <option value="daily">Daily</option>
              </select>
            ) : (
              <input name={field.name} defaultValue={String(field.value ?? "")} className="w-full rounded-md border border-[color:var(--line)] bg-white px-3 py-2" />
            )}
          </label>
        );
      })}
      <button className="w-full rounded-md bg-[color:var(--foreground)] px-3 py-2 text-sm font-medium text-white">
        Save settings
      </button>
    </form>
  );
}

function EmptyState() {
  return (
    <div className="rounded-md border border-dashed border-[color:var(--line)] bg-[rgba(255,255,255,0.45)] p-8 text-center">
      <Boxes className="mx-auto h-8 w-8 text-[color:var(--muted)]" />
      <h3 className="mt-3 font-semibold">No primary extensions mounted</h3>
      <p className="mt-1 text-sm text-[color:var(--muted)]">Enable a plugin to populate the workspace.</p>
    </div>
  );
}

function PluginIcon({ category }: { category: PluginManifest["category"] }) {
  const className = "h-4 w-4";
  if (category === "core") return <Bot className={className} />;
  if (category === "workspace") return <Database className={className} />;
  if (category === "automation") return <Activity className={className} />;
  return <Plug className={className} />;
}

function ComponentIcon({ kind }: { kind: UiExtensionManifest["component"] }) {
  const className = "h-4 w-4 text-[color:var(--muted)]";
  if (kind === "settings-form") return <SlidersHorizontal className={className} />;
  if (kind === "activity-feed") return <Activity className={className} />;
  if (kind === "metric-strip") return <CheckCircle2 className={className} />;
  return <Boxes className={className} />;
}

function StatusDot({ status }: { status: string }) {
  if (status === "enabled") {
    return <CheckCircle2 className="h-4 w-4 shrink-0 text-[color:var(--accent)]" />;
  }
  return <CircleSlash className="h-4 w-4 shrink-0 text-[color:var(--muted)]" />;
}

function countExtensions(catalog: PluginCatalogResponse | null): number {
  return catalog?.plugins.reduce((total, plugin) => total + plugin.ui.length, 0) ?? 0;
}

function asStringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string") : [];
}
