import { ConflictException, Inject, Injectable } from "@nestjs/common";
import type { AgentMessage, AgentRunResponse, AgentSession, AgentStreamEvent } from "@island-agent/shared";
import { MessageRepository } from "../messages/message.repository.js";
import { ModelRepository } from "../models/model.repository.js";
import { SessionsService } from "../sessions/sessions.service.js";
import { PiAgentEngineService } from "./pi-agent-engine.service.js";
import { StreamChatDto } from "./dto/stream-chat.dto.js";
import { SessionStreamManagerService } from "./session-stream-manager.service.js";

@Injectable()
export class AgentService {
  constructor(
    @Inject(PiAgentEngineService) private readonly engine: PiAgentEngineService,
    @Inject(MessageRepository) private readonly messages: MessageRepository,
    @Inject(ModelRepository) private readonly models: ModelRepository,
    @Inject(SessionsService) private readonly sessions: SessionsService,
    @Inject(SessionStreamManagerService) private readonly streams: SessionStreamManagerService,
  ) {}

  async *streamChat(userId: string, dto: StreamChatDto): AsyncGenerator<AgentStreamEvent> {
    let session: AgentSession;
    if (dto.sessionId) {
      session = this.sessions.getOwned(dto.sessionId, userId);
    } else {
      const defaultModel = await this.models.getDefault();
      session = await this.sessions.create(userId, {
        title: deriveTitle(dto.content),
        modelId: dto.modelId ?? defaultModel.id,
        ...(dto.systemPrompt ? { systemPrompt: dto.systemPrompt } : {}),
        ...(dto.metadata ? { metadata: dto.metadata } : {}),
      });
    }

    yield { type: "session", session };

    const activeRun = this.streams.start(session.id, userId);
    if (!activeRun) {
      throw new ConflictException("Session is already running");
    }

    try {
      const userMessage = this.messages.create({
        sessionId: session.id,
        role: "user",
        content: dto.content,
        ...(dto.metadata ? { metadata: dto.metadata } : {}),
      });
      yield { type: "message.created", message: userMessage };

      yield* this.engine.run({
        userId,
        session,
        userMessage,
        abortSignal: activeRun.abortController.signal,
      });
    } catch (error) {
      const isAbort = activeRun.abortController.signal.aborted;
      yield {
        type: "error",
        code: isAbort ? "AGENT_CANCELLED" : "AGENT_FAILED",
        message: error instanceof Error ? error.message : "Agent failed",
      };
      yield { type: "done", reason: isAbort ? "cancelled" : "error" };
    } finally {
      this.streams.finish(session.id);
    }
  }

  async runChat(userId: string, dto: StreamChatDto): Promise<AgentRunResponse> {
    const events: AgentStreamEvent[] = [];
    let session: AgentSession | undefined;
    let assistantMessage: AgentMessage | undefined;

    for await (const event of this.streamChat(userId, dto)) {
      events.push(event);
      if (event.type === "session") {
        session = event.session;
      }
      if (event.type === "message.completed") {
        assistantMessage = event.message;
      }
    }

    if (!session) {
      throw new Error("Agent run did not create or load a session");
    }

    return {
      session,
      events,
      ...(assistantMessage ? { assistantMessage } : {}),
    };
  }

  stop(sessionId: string) {
    return { success: this.streams.stop(sessionId) };
  }

  status(sessionId: string) {
    return this.streams.status(sessionId);
  }
}

function deriveTitle(content: string): string {
  const normalized = content.replace(/\s+/g, " ").trim();
  return normalized.length > 36 ? `${normalized.slice(0, 36)}...` : normalized || "New session";
}
