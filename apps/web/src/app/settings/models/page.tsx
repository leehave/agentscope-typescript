"use client";

import { useCallback, useEffect, useState } from "react";
import { ChevronDown, ChevronRight, Cpu, Plus, Star } from "lucide-react";
import type { AgentModelConfig, PiProviderId } from "@island-agent/shared";
import { listModels, upsertModel } from "@/lib/api";

const EMPTY_FORM = {
  name: "",
  provider: "openai" as PiProviderId,
  model: "",
  baseUrl: "",
  apiKeyEnv: "",
  temperature: 0.3,
  maxTokens: 1800,
  enabled: true,
  topP: undefined as number | undefined,
  topK: undefined as number | undefined,
  thinkingEnabled: false,
  thinkingBudget: undefined as number | undefined,
  reasoningEffort: undefined as string | undefined,
  parallelToolCalls: true,
  voice: "",
  isDefault: false,
};

type ModelForm = typeof EMPTY_FORM;

export default function ModelsPage() {
  const [models, setModels] = useState<AgentModelConfig[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [form, setForm] = useState<ModelForm>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [message, setMessage] = useState<{ type: "success" | "error"; text: string } | null>(null);

  const loadModels = useCallback(() => {
    listModels()
      .then((res) => setModels(res.items))
      .catch(() => {});
  }, []);

  useEffect(() => {
    loadModels();
  }, [loadModels]);

  function handleSelectModel(model: AgentModelConfig) {
    setSelectedId(model.id);
    setForm({
      name: model.name,
      provider: model.provider,
      model: model.model,
      baseUrl: model.baseUrl ?? "",
      apiKeyEnv: model.apiKeyEnv ?? "",
      temperature: model.temperature,
      maxTokens: model.maxTokens,
      enabled: model.enabled,
      topP: model.topP,
      topK: model.topK,
      thinkingEnabled: model.thinkingEnabled ?? false,
      thinkingBudget: model.thinkingBudget,
      reasoningEffort: model.reasoningEffort,
      parallelToolCalls: model.parallelToolCalls ?? true,
      voice: model.voice ?? "",
      isDefault: model.isDefault ?? false,
    });
    setMessage(null);
  }

  function handleNew() {
    setSelectedId(null);
    setForm({ ...EMPTY_FORM });
    setMessage(null);
  }

  async function handleSave() {
    setSaving(true);
    setMessage(null);
    try {
      const payload: Record<string, unknown> = {
        name: form.name,
        provider: form.provider,
        model: form.model,
        temperature: form.temperature,
        maxTokens: form.maxTokens,
        enabled: form.enabled,
      };
      if (selectedId) payload.id = selectedId;
      if (form.baseUrl) payload.baseUrl = form.baseUrl;
      if (form.apiKeyEnv) payload.apiKeyEnv = form.apiKeyEnv;
      if (form.topP !== undefined) payload.topP = form.topP;
      if (form.topK !== undefined) payload.topK = form.topK;
      payload.thinkingEnabled = form.thinkingEnabled;
      if (form.thinkingBudget !== undefined) payload.thinkingBudget = form.thinkingBudget;
      if (form.reasoningEffort) payload.reasoningEffort = form.reasoningEffort;
      payload.parallelToolCalls = form.parallelToolCalls;
      if (form.voice) payload.voice = form.voice;
      payload.isDefault = form.isDefault;

      await upsertModel(payload as unknown as AgentModelConfig & { name: string; provider: string; model: string });
      setMessage({ type: "success", text: "Model saved." });
      loadModels();
    } catch {
      setMessage({ type: "error", text: "Failed to save model." });
    } finally {
      setSaving(false);
    }
  }

  function updateField<K extends keyof ModelForm>(key: K, value: ModelForm[K]) {
    setForm((prev) => ({ ...prev, [key]: value }));
  }

  const selectedModel = models.find((m) => m.id === selectedId);

  return (
    <div className="flex h-full">
      {/* 模型列表侧边栏 */}
      <div className="w-[260px] shrink-0 border-r border-[color:var(--line)] flex flex-col">
        <div className="px-4 py-3 border-b border-[color:var(--line)] flex items-center justify-between">
          <h2 className="text-sm font-semibold uppercase tracking-wider text-[color:var(--muted)]">Models</h2>
          <button
            onClick={handleNew}
            className="flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-[color:var(--accent)] hover:bg-[color:var(--panel-strong)] transition-colors"
          >
            <Plus className="h-3.5 w-3.5" />
            Add
          </button>
        </div>
        <div className="flex-1 overflow-y-auto p-2 space-y-1">
          {models.map((model) => (
            <button
              key={model.id}
              onClick={() => handleSelectModel(model)}
              className={`w-full rounded-md px-3 py-2 text-left text-sm transition-colors ${
                selectedId === model.id
                  ? "bg-[color:var(--accent)] text-white"
                  : "hover:bg-[color:var(--panel-strong)]"
              }`}
            >
              <div className="font-medium truncate flex items-center gap-1">
                {model.name}
                {model.isDefault && (
                  <Star className="h-3 w-3 shrink-0 fill-yellow-400 text-yellow-400" />
                )}
              </div>
              <div className={`text-xs truncate ${selectedId === model.id ? "text-white/70" : "text-[color:var(--muted)]"}`}>
                {model.provider} &middot; {model.model}
              </div>
              {!model.enabled && (
                <span className="inline-block mt-1 rounded bg-[rgba(0,0,0,0.08)] px-1.5 py-0.5 text-[10px] uppercase tracking-wider">
                  Disabled
                </span>
              )}
            </button>
          ))}
          {models.length === 0 && (
            <p className="px-3 py-4 text-sm text-center text-[color:var(--muted)]">No models configured.</p>
          )}
        </div>
      </div>

      {/* 编辑器 */}
      <div className="flex-1 overflow-y-auto">
        <div className="max-w-2xl p-6 space-y-6">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-full bg-[color:var(--panel-strong)]">
              <Cpu className="h-5 w-5 text-[color:var(--accent)]" />
            </div>
            <div>
              <h2 className="text-lg font-semibold">{selectedModel ? selectedModel.name : "New Model"}</h2>
              <p className="text-sm text-[color:var(--muted)]">Configure model parameters and credentials.</p>
            </div>
          </div>

          {/* 消息提示 */}
          {message && (
            <div
              className={`rounded-md px-4 py-3 text-sm ${
                message.type === "success"
                  ? "border border-[rgba(29,118,111,0.28)] bg-[rgba(29,118,111,0.07)] text-[color:var(--accent)]"
                  : "border border-[rgba(184,66,66,0.28)] bg-[rgba(184,66,66,0.07)] text-[color:var(--danger)]"
              }`}
            >
              {message.text}
            </div>
          )}

          {/* 基本信息 */}
          <section className="space-y-4">
            <h3 className="text-sm font-semibold uppercase tracking-wider text-[color:var(--muted)]">Basic Info</h3>

            <div className="grid grid-cols-2 gap-4">
              <Field label="Name">
                <input
                  type="text"
                  value={form.name}
                  onChange={(e) => updateField("name", e.target.value)}
                  className="input"
                  placeholder="My Model"
                />
              </Field>
              <Field label="Provider">
                <select
                  value={form.provider}
                  onChange={(e) => updateField("provider", e.target.value as PiProviderId)}
                  className="input"
                >
                  <option value="openai">openai</option>
                  <option value="anthropic">anthropic</option>
                  <option value="deepseek">deepseek</option>
                  <option value="google">google</option>
                  <option value="xai">xai</option>
                  <option value="groq">groq</option>
                  <option value="moonshotai">moonshotai</option>
                  <option value="mistral">mistral</option>
                  <option value="openrouter">openrouter</option>
                  <option value="local">local</option>
                </select>
              </Field>
            </div>

            <Field label="Model ID / Name">
              <input
                type="text"
                value={form.model}
                onChange={(e) => updateField("model", e.target.value)}
                className="input"
                placeholder="gpt-4.1-mini"
              />
            </Field>

            <Field label="Base URL">
              <input
                type="text"
                value={form.baseUrl}
                onChange={(e) => updateField("baseUrl", e.target.value)}
                className="input"
                placeholder="https://api.openai.com/v1"
              />
            </Field>

            <Field label="API Key Environment Variable">
              <input
                type="text"
                value={form.apiKeyEnv}
                onChange={(e) => updateField("apiKeyEnv", e.target.value)}
                className="input"
                placeholder="OPENAI_API_KEY"
              />
            </Field>

            {/* 启用和默认开关 */}
            <div className="flex items-center gap-6">
              <label className="flex items-center gap-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.enabled}
                  onChange={(e) => updateField("enabled", e.target.checked)}
                  className="h-4 w-4 rounded accent-[color:var(--accent)]"
                />
                <span className="text-sm">Enabled</span>
              </label>
              <label className="flex items-center gap-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.isDefault}
                  onChange={(e) => updateField("isDefault", e.target.checked)}
                  className="h-4 w-4 rounded accent-[color:var(--accent)]"
                />
                <span className="text-sm flex items-center gap-1">
                  <Star className="h-3.5 w-3.5" />
                  Set as Default
                </span>
              </label>
            </div>
          </section>

          {/* 基本参数 */}
          <section className="space-y-4">
            <h3 className="text-sm font-semibold uppercase tracking-wider text-[color:var(--muted)]">Parameters</h3>

            <div className="grid grid-cols-2 gap-4">
              <Field label="Temperature">
                <input
                  type="number"
                  value={form.temperature}
                  onChange={(e) => updateField("temperature", parseFloat(e.target.value) || 0)}
                  className="input"
                  min={0}
                  max={2}
                  step={0.1}
                />
              </Field>
              <Field label="Max Tokens">
                <input
                  type="number"
                  value={form.maxTokens}
                  onChange={(e) => updateField("maxTokens", parseInt(e.target.value, 10) || 1)}
                  className="input"
                  min={1}
                  max={32000}
                />
              </Field>
            </div>
          </section>

          {/* 高级参数 */}
          <section className="space-y-4">
            <button
              onClick={() => setShowAdvanced(!showAdvanced)}
              className="flex items-center gap-1.5 text-sm font-semibold uppercase tracking-wider text-[color:var(--muted)] hover:text-[color:var(--foreground)] transition-colors"
            >
              {showAdvanced ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
              Advanced
            </button>

            {showAdvanced && (
              <div className="space-y-4 pl-1">
                <div className="grid grid-cols-2 gap-4">
                  <Field label="Top P">
                    <input
                      type="number"
                      value={form.topP ?? ""}
                      onChange={(e) =>
                        updateField("topP", e.target.value ? parseFloat(e.target.value) : undefined)
                      }
                      className="input"
                      min={0}
                      max={1}
                      step={0.05}
                      placeholder="unset"
                    />
                  </Field>
                  <Field label="Top K">
                    <input
                      type="number"
                      value={form.topK ?? ""}
                      onChange={(e) =>
                        updateField("topK", e.target.value ? parseInt(e.target.value, 10) : undefined)
                      }
                      className="input"
                      min={1}
                      placeholder="unset"
                    />
                  </Field>
                </div>

                <div className="grid grid-cols-2 gap-4">
                  <Field label="Reasoning Effort">
                    <select
                      value={form.reasoningEffort ?? ""}
                      onChange={(e) =>
                        updateField("reasoningEffort", e.target.value || undefined)
                      }
                      className="input"
                    >
                      <option value="">unset</option>
                      <option value="none">none</option>
                      <option value="minimal">minimal</option>
                      <option value="low">low</option>
                      <option value="medium">medium</option>
                      <option value="high">high</option>
                    </select>
                  </Field>
                  <Field label="Voice">
                    <input
                      type="text"
                      value={form.voice}
                      onChange={(e) => updateField("voice", e.target.value || "")}
                      className="input"
                      placeholder="alloy / echo / fable..."
                    />
                  </Field>
                </div>

                <div className="grid grid-cols-2 gap-4">
                  <label className="flex items-center gap-3 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={form.thinkingEnabled}
                      onChange={(e) => updateField("thinkingEnabled", e.target.checked)}
                      className="h-4 w-4 rounded accent-[color:var(--accent)]"
                    />
                    <span className="text-sm">Thinking Enabled</span>
                  </label>
                  <label className="flex items-center gap-3 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={form.parallelToolCalls}
                      onChange={(e) => updateField("parallelToolCalls", e.target.checked)}
                      className="h-4 w-4 rounded accent-[color:var(--accent)]"
                    />
                    <span className="text-sm">Parallel Tool Calls</span>
                  </label>
                </div>

                <Field label="Thinking Budget (tokens)">
                  <input
                    type="number"
                    value={form.thinkingBudget ?? ""}
                    onChange={(e) =>
                      updateField("thinkingBudget", e.target.value ? parseInt(e.target.value, 10) : undefined)
                    }
                    className="input"
                    min={1}
                    placeholder="unset (must be &lt; max tokens)"
                  />
                </Field>
              </div>
            )}
          </section>

          {/* 保存按钮 */}
          <div className="flex items-center gap-3 pt-4 border-t border-[color:var(--line)]">
            <button
              onClick={handleSave}
              disabled={saving || !form.name || !form.model}
              className="rounded-md bg-[color:var(--accent)] px-4 py-2.5 text-sm font-medium text-white hover:opacity-90 transition-opacity disabled:opacity-50"
            >
              {saving ? "Saving..." : selectedId ? "Save Changes" : "Create Model"}
            </button>
            {selectedId && (
              <button
                onClick={handleNew}
                className="rounded-md border border-[color:var(--line)] px-4 py-2.5 text-sm font-medium text-[color:var(--muted)] hover:bg-[color:var(--panel-strong)] transition-colors"
              >
                New Model
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-xs font-medium text-[color:var(--muted)]">{label}</span>
      {children}
    </label>
  );
}
