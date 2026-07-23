import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import type { AgentSession } from "@island-agent/shared";
import { ModelRepository } from "../models/model.repository.js";
import { SessionRepository } from "./session.repository.js";
import { CreateSessionDto } from "./dto/create-session.dto.js";
import { UpdateSessionDto } from "./dto/update-session.dto.js";

@Injectable()
export class SessionsService {
  constructor(
    @Inject(SessionRepository) private readonly sessions: SessionRepository,
    @Inject(ModelRepository) private readonly models: ModelRepository,
  ) {}

  list(userId: string): AgentSession[] {
    return this.sessions.listByUser(userId);
  }

  getOwned(sessionId: string, userId: string): AgentSession {
    const session = this.sessions.findById(sessionId);
    if (!session || session.userId !== userId) {
      throw new NotFoundException("Session not found");
    }
    return session;
  }

  async create(userId: string, dto: CreateSessionDto): Promise<AgentSession> {
    const model = dto.modelId ? await this.models.findById(dto.modelId) : await this.models.getDefault();
    if (!model || !model.enabled) {
      throw new NotFoundException("Model not found or disabled");
    }
    const session = this.sessions.create({
      userId,
      modelId: model.id,
      ...(dto.title ? { title: dto.title } : {}),
      ...(dto.systemPrompt ? { systemPrompt: dto.systemPrompt } : {}),
      ...(dto.workspacePath ? { workspacePath: dto.workspacePath } : {}),
      ...(dto.metadata ? { metadata: dto.metadata } : {}),
    });
    return session;
  }

  touch(sessionId: string, userId: string): AgentSession {
    this.getOwned(sessionId, userId);
    return this.sessions.touch(sessionId);
  }

  async update(sessionId: string, userId: string, dto: UpdateSessionDto): Promise<AgentSession> {
    this.getOwned(sessionId, userId);
    if (dto.modelId) {
      const model = await this.models.findById(dto.modelId);
      if (!model || !model.enabled) {
        throw new NotFoundException("Model not found or disabled");
      }
    }
    return this.sessions.update(sessionId, {
      ...(dto.title ? { title: dto.title } : {}),
      ...(dto.systemPrompt ? { systemPrompt: dto.systemPrompt } : {}),
      ...(dto.modelId ? { modelId: dto.modelId } : {}),
      ...(dto.metadata ? { metadata: dto.metadata } : {}),
    });
  }
}
