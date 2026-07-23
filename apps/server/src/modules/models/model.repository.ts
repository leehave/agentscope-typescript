import { Inject, Injectable, OnModuleInit } from "@nestjs/common";
import type { AgentModelConfig } from "@island-agent/shared";
import { PrismaService } from "../../common/database/prisma.service.js";

@Injectable()
export class ModelRepository implements OnModuleInit {
  constructor(@Inject(PrismaService) private readonly db: PrismaService) {}

  async onModuleInit() {
    const count = await this.db.modelConfig.count();
    if (count === 0) {
      await this.db.modelConfig.create({
        data: {
          id: "model_local_default",
          name: "Local Deterministic Agent",
          provider: "local",
          model: "local-agent",
          temperature: 0.2,
          maxTokens: 1200,
          enabled: true,
        },
      });
    }
  }

  async list(): Promise<AgentModelConfig[]> {
    const rows = await this.db.modelConfig.findMany({ orderBy: { createdAt: "asc" } });
    return rows.map(toConfig);
  }

  async findById(id: string): Promise<AgentModelConfig | undefined> {
    const row = await this.db.modelConfig.findUnique({ where: { id } });
    return row ? toConfig(row) : undefined;
  }

  async getDefault(): Promise<AgentModelConfig> {
    const explicit = await this.db.modelConfig.findFirst({ where: { enabled: true, isDefault: true } });
    if (explicit) return toConfig(explicit);
    const remote = await this.db.modelConfig.findFirst({ where: { enabled: true, provider: { not: "local" } } });
    if (remote) return toConfig(remote);
    const local = await this.db.modelConfig.findUnique({ where: { id: "model_local_default" } });
    if (local) return toConfig(local);
    throw new Error("No models configured");
  }

  async upsert(input: Partial<AgentModelConfig> & Pick<AgentModelConfig, "name" | "provider" | "model">): Promise<AgentModelConfig> {
    const id = input.id ?? `model_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    const row = await this.db.modelConfig.upsert({
      where: { id },
      create: {
        id,
        name: input.name,
        provider: input.provider,
        model: input.model,
        temperature: input.temperature ?? 0.3,
        maxTokens: input.maxTokens ?? 1800,
        enabled: input.enabled ?? true,
        baseUrl: input.baseUrl ?? null,
        apiKeyEnv: input.apiKeyEnv ?? null,
        topP: input.topP ?? null,
        topK: input.topK ?? null,
        thinkingEnabled: input.thinkingEnabled ?? false,
        thinkingBudget: input.thinkingBudget ?? null,
        reasoningEffort: input.reasoningEffort ?? null,
        parallelToolCalls: input.parallelToolCalls ?? true,
        voice: input.voice ?? null,
        isDefault: input.isDefault ?? false,
      },
      update: {
        name: input.name,
        provider: input.provider,
        model: input.model,
        ...(input.temperature !== undefined ? { temperature: input.temperature } : {}),
        ...(input.maxTokens !== undefined ? { maxTokens: input.maxTokens } : {}),
        ...(input.enabled !== undefined ? { enabled: input.enabled } : {}),
        ...(input.baseUrl !== undefined ? { baseUrl: input.baseUrl || null } : {}),
        ...(input.apiKeyEnv !== undefined ? { apiKeyEnv: input.apiKeyEnv || null } : {}),
        ...(input.topP !== undefined ? { topP: input.topP ?? null } : {}),
        ...(input.topK !== undefined ? { topK: input.topK ?? null } : {}),
        ...(input.thinkingEnabled !== undefined ? { thinkingEnabled: input.thinkingEnabled } : {}),
        ...(input.thinkingBudget !== undefined ? { thinkingBudget: input.thinkingBudget ?? null } : {}),
        ...(input.reasoningEffort !== undefined ? { reasoningEffort: input.reasoningEffort ?? null } : {}),
        ...(input.parallelToolCalls !== undefined ? { parallelToolCalls: input.parallelToolCalls } : {}),
        ...(input.voice !== undefined ? { voice: input.voice ?? null } : {}),
        ...(input.isDefault !== undefined ? { isDefault: input.isDefault } : {}),
      },
    });
    return toConfig(row);
  }

  async remove(id: string): Promise<boolean> {
    try {
      await this.db.modelConfig.delete({ where: { id } });
      return true;
    } catch {
      return false;
    }
  }
}

function toConfig(row: any): AgentModelConfig {
  return {
    id: row.id,
    name: row.name,
    provider: row.provider,
    model: row.model,
    temperature: row.temperature,
    maxTokens: row.maxTokens,
    enabled: row.enabled,
    ...(row.baseUrl ? { baseUrl: row.baseUrl } : {}),
    ...(row.apiKeyEnv ? { apiKeyEnv: row.apiKeyEnv } : {}),
    ...(row.topP != null ? { topP: row.topP } : {}),
    ...(row.topK != null ? { topK: row.topK } : {}),
    ...(row.thinkingEnabled ? { thinkingEnabled: row.thinkingEnabled } : {}),
    ...(row.thinkingBudget != null ? { thinkingBudget: row.thinkingBudget } : {}),
    ...(row.reasoningEffort ? { reasoningEffort: row.reasoningEffort } : {}),
    ...(row.parallelToolCalls != null ? { parallelToolCalls: row.parallelToolCalls } : {}),
    ...(row.voice ? { voice: row.voice } : {}),
    ...(row.isDefault ? { isDefault: row.isDefault } : {}),
  };
}
