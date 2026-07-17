import { Injectable } from "@nestjs/common";
import type { AgentMessage, ChatRole } from "@island-agent/shared";
import { createId, nowIso } from "../../common/utils/id.js";

export interface CreateMessageInput {
  sessionId: string;
  role: ChatRole;
  content: string;
  toolName?: string;
  toolCallId?: string;
  metadata?: Record<string, unknown>;
}

@Injectable()
export class MessageRepository {
  private readonly messages = new Map<string, AgentMessage>();

  listBySession(sessionId: string): AgentMessage[] {
    return Array.from(this.messages.values())
      .filter((message) => message.sessionId === sessionId)
      .sort((left, right) => left.createdAt.localeCompare(right.createdAt));
  }

  create(input: CreateMessageInput): AgentMessage {
    const message: AgentMessage = {
      id: createId("msg"),
      sessionId: input.sessionId,
      role: input.role,
      content: input.content,
      metadata: input.metadata ?? {},
      createdAt: nowIso(),
      ...(input.toolName ? { toolName: input.toolName } : {}),
      ...(input.toolCallId ? { toolCallId: input.toolCallId } : {}),
    };
    this.messages.set(message.id, message);
    return message;
  }

  appendContent(messageId: string, delta: string): AgentMessage {
    const current = this.require(messageId);
    const next = { ...current, content: current.content + delta };
    this.messages.set(messageId, next);
    return next;
  }

  replaceContent(messageId: string, content: string): AgentMessage {
    const current = this.require(messageId);
    const next = { ...current, content };
    this.messages.set(messageId, next);
    return next;
  }

  require(messageId: string): AgentMessage {
    const message = this.messages.get(messageId);
    if (!message) {
      throw new Error(`Message not found: ${messageId}`);
    }
    return message;
  }
}
