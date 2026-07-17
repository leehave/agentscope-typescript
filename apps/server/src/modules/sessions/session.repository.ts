import { Injectable } from "@nestjs/common";
import type { AgentSession } from "@island-agent/shared";
import { createId, nowIso } from "../../common/utils/id.js";

export interface CreateSessionInput {
  userId: string;
  title?: string;
  modelId: string;
  systemPrompt?: string;
  workspacePath?: string;
  metadata?: Record<string, unknown>;
}

@Injectable()
export class SessionRepository {
  private readonly sessions = new Map<string, AgentSession>();

  listByUser(userId: string): AgentSession[] {
    return Array.from(this.sessions.values())
      .filter((session) => session.userId === userId)
      .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
  }

  findById(id: string): AgentSession | undefined {
    return this.sessions.get(id);
  }

  create(input: CreateSessionInput): AgentSession {
    const timestamp = nowIso();
    const session: AgentSession = {
      id: createId("ses"),
      userId: input.userId,
      title: input.title?.trim() || "Untitled session",
      modelId: input.modelId,
      systemPrompt: input.systemPrompt?.trim() || defaultSystemPrompt(),
      metadata: input.metadata ?? {},
      createdAt: timestamp,
      updatedAt: timestamp,
      ...(input.workspacePath ? { workspacePath: input.workspacePath } : {}),
    };
    this.sessions.set(session.id, session);
    return session;
  }

  touch(id: string): AgentSession {
    const session = this.require(id);
    const next = { ...session, updatedAt: nowIso() };
    this.sessions.set(id, next);
    return next;
  }

  updateTitle(id: string, title: string): AgentSession {
    const session = this.require(id);
    const next = { ...session, title: title.trim() || session.title, updatedAt: nowIso() };
    this.sessions.set(id, next);
    return next;
  }

  update(id: string, patch: Partial<Pick<AgentSession, "title" | "systemPrompt" | "modelId" | "metadata">>): AgentSession {
    const session = this.require(id);
    const next: AgentSession = {
      ...session,
      ...(patch.title ? { title: patch.title.trim() || session.title } : {}),
      ...(patch.systemPrompt ? { systemPrompt: patch.systemPrompt } : {}),
      ...(patch.modelId ? { modelId: patch.modelId } : {}),
      ...(patch.metadata ? { metadata: { ...session.metadata, ...patch.metadata } } : {}),
      updatedAt: nowIso(),
    };
    this.sessions.set(id, next);
    return next;
  }

  require(id: string): AgentSession {
    const session = this.findById(id);
    if (!session) {
      throw new Error(`Session not found: ${id}`);
    }
    return session;
  }
}

function defaultSystemPrompt(): string {
  return [
    "You are Island Agent, a careful senior engineering assistant.",
    "Prefer concise, executable answers. Use tools when they materially improve correctness.",
    "When a tool is needed in local mode, emit a command like [[tool:tool_name {\"key\":\"value\"}]].",
  ].join("\n");
}
