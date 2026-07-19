"use client";

import { useEffect, useState } from "react";
import { Cpu, ExternalLink, Settings2, SlidersHorizontal } from "lucide-react";
import type { AgentModelConfig, AgentSession } from "@island-agent/shared";
import { listModels, updateSession } from "@/lib/api";

interface AgentConfigPanelProps {
  session: AgentSession | null;
  onSessionUpdated: (session: AgentSession) => void;
}

export function AgentConfigPanel({ session, onSessionUpdated }: AgentConfigPanelProps) {
  const [models, setModels] = useState<AgentModelConfig[]>([]);
  const [systemPrompt, setSystemPrompt] = useState(session?.systemPrompt ?? "");
  const [selectedModelId, setSelectedModelId] = useState(session?.modelId ?? "");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    listModels()
      .then((result) => setModels(result.items))
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (session) {
      setSystemPrompt(session.systemPrompt);
      setSelectedModelId(session.modelId ?? "");
    }
  }, [session]);

  if (!session) {
    return (
      <div className="flex h-full flex-col">
        <div className="px-4 py-3 border-b border-[color:var(--line)]">
          <h2 className="text-sm font-semibold uppercase tracking-wider text-[color:var(--muted)]">
            Configuration
          </h2>
        </div>
        <div className="flex-1 flex items-center justify-center p-6">
          <p className="text-sm text-center text-[color:var(--muted)]">
            Select or create a session to configure agent settings.
          </p>
        </div>
      </div>
    );
  }

  async function handleSave() {
    if (!session) return;
    setSaving(true);
    try {
      const updated = await updateSession(session.id, {
        systemPrompt,
        modelId: selectedModelId,
      });
      onSessionUpdated(updated);
    } catch {
      // 静默失败，不向用户显示错误信息
    } finally {
      setSaving(false);
    }
  }

  const selectedModel = models.find((m) => m.id === selectedModelId);

  return (
    <div className="flex h-full flex-col">
      <div className="px-4 py-3 border-b border-[color:var(--line)]">
        <h2 className="text-sm font-semibold uppercase tracking-wider text-[color:var(--muted)]">
          Configuration
        </h2>
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-5">
        {/* 会话信息 */}
        <div>
          <label className="mb-1 block text-xs font-medium text-[color:var(--muted)]">
            Session
          </label>
          <div className="rounded-md border border-[color:var(--line)] bg-[color:var(--panel)] px-3 py-2 text-sm font-medium truncate">
            {session.title}
          </div>
          <div className="mt-1 text-xs text-[color:var(--muted)] truncate">
            ID: {session.id}
          </div>
        </div>

        {/* 模型选择器 */}
        <div>
          <label className="mb-1 flex items-center gap-1.5 text-xs font-medium text-[color:var(--muted)]">
            <Cpu className="h-3.5 w-3.5" />
            Model
          </label>
          <select
            value={selectedModelId}
            onChange={(e) => setSelectedModelId(e.target.value)}
            className="w-full rounded-md border border-[color:var(--line)] bg-white px-3 py-2 text-sm outline-none focus:border-[color:var(--accent)]"
          >
            {models.map((model) => (
              <option key={model.id} value={model.id}>
                {model.name} ({model.model})
              </option>
            ))}
          </select>
          {selectedModel && (
            <div className="mt-1.5 flex flex-wrap gap-1.5 text-xs text-[color:var(--muted)]">
              <span className="rounded bg-[rgba(0,0,0,0.04)] px-1.5 py-0.5">
                {selectedModel.provider}
              </span>
              <span className="rounded bg-[rgba(0,0,0,0.04)] px-1.5 py-0.5">
                temp: {selectedModel.temperature}
              </span>
              <span className="rounded bg-[rgba(0,0,0,0.04)] px-1.5 py-0.5">
                max tokens: {selectedModel.maxTokens}
              </span>
            </div>
          )}
          <a
            href="/settings/models"
            className="mt-1.5 inline-flex items-center gap-1 text-xs text-[color:var(--accent)] hover:underline"
          >
            <ExternalLink className="h-3 w-3" />
            Manage Models
          </a>
        </div>

        {/* 系统提示词 */}
        <div>
          <label className="mb-1 flex items-center gap-1.5 text-xs font-medium text-[color:var(--muted)]">
            <SlidersHorizontal className="h-3.5 w-3.5" />
            System Prompt
          </label>
          <textarea
            value={systemPrompt}
            onChange={(e) => setSystemPrompt(e.target.value)}
            rows={6}
            className="w-full resize-none rounded-md border border-[color:var(--line)] bg-white px-3 py-2 text-sm outline-none focus:border-[color:var(--accent)] font-mono"
            placeholder="Enter system prompt..."
          />
        </div>
      </div>

      {/* 保存按钮 */}
      <div className="border-t border-[color:var(--line)] p-4">
        <button
          onClick={handleSave}
          disabled={saving}
          className="w-full rounded-md bg-[color:var(--accent)] px-3 py-2.5 text-sm font-medium text-white hover:opacity-90 transition-opacity disabled:opacity-50"
        >
          {saving ? "Saving..." : "Save Configuration"}
        </button>
      </div>
    </div>
  );
}
