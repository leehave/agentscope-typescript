"use client";

import { useEffect, useState } from "react";
import { MessageSquare, Plus, Trash2 } from "lucide-react";
import type { AgentSession } from "@island-agent/shared";
import { listSessions, listModels } from "@/lib/api";

interface SessionListProps {
  activeSessionId: string | null;
  onSelect: (session: AgentSession) => void;
  onNew: () => void;
}

export function SessionList({ activeSessionId, onSelect, onNew }: SessionListProps) {
  const [sessions, setSessions] = useState<AgentSession[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  async function refresh() {
    setLoading(true);
    setError(null);
    try {
      const result = await listSessions();
      setSessions(result.items);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load sessions");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void refresh();
  }, []);

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between px-4 py-3 border-b border-[color:var(--line)]">
        <h2 className="text-sm font-semibold uppercase tracking-wider text-[color:var(--muted)]">
          Sessions
        </h2>
        <button
          onClick={onNew}
          className="grid h-8 w-8 place-items-center rounded-md border border-[color:var(--line)] bg-[color:var(--panel)] hover:bg-[color:var(--panel-strong)] transition-colors"
          title="New chat"
        >
          <Plus className="h-4 w-4" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-2 space-y-1">
        {loading ? (
          <div className="px-3 py-2 text-sm text-[color:var(--muted)]">Loading...</div>
        ) : error ? (
          <div className="px-3 py-2 text-sm text-[color:var(--danger)]">{error}</div>
        ) : sessions.length === 0 ? (
          <div className="px-3 py-6 text-center text-sm text-[color:var(--muted)]">
            No sessions yet. Start a new chat.
          </div>
        ) : (
          sessions.map((session) => (
            <button
              key={session.id}
              onClick={() => onSelect(session)}
              className={`w-full rounded-md px-3 py-2.5 text-left transition-colors ${
                activeSessionId === session.id
                  ? "bg-[color:var(--panel-strong)]"
                  : "hover:bg-[rgba(255,255,255,0.58)]"
              }`}
            >
              <div className="flex items-start gap-2">
                <MessageSquare className="mt-0.5 h-4 w-4 shrink-0 text-[color:var(--muted)]" />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-medium">{session.title}</div>
                  <div className="mt-0.5 text-xs text-[color:var(--muted)]">
                    {formatDate(session.updatedAt)}
                  </div>
                </div>
              </div>
            </button>
          ))
        )}
      </div>
    </div>
  );
}

function formatDate(iso: string): string {
  const date = new Date(iso);
  const now = new Date();
  const diff = now.getTime() - date.getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  return date.toLocaleDateString();
}
