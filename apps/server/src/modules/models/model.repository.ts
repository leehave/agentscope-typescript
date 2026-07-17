import { Injectable } from "@nestjs/common";
import type { AgentModelConfig } from "@island-agent/shared";
import { createId } from "../../common/utils/id.js";

@Injectable()
export class ModelRepository {
  private readonly models = new Map<string, AgentModelConfig>();

  constructor() {
    const localModel: AgentModelConfig = {
      id: "model_local_default",
      name: "Local Deterministic Agent",
      provider: "local",
      model: "local-agent",
      temperature: 0.2,
      maxTokens: 1200,
      enabled: true,
    };
    const openaiCompatible: AgentModelConfig = {
      id: "model_openai_compatible",
      name: "OpenAI Compatible",
      provider: "openai-compatible",
      model: process.env.OPENAI_MODEL || "gpt-4.1-mini",
      baseUrl: process.env.OPENAI_BASE_URL || "https://api.openai.com/v1",
      apiKeyEnv: "OPENAI_API_KEY",
      temperature: 0.3,
      maxTokens: 1800,
      enabled: Boolean(process.env.OPENAI_API_KEY),
    };
    [localModel, openaiCompatible].forEach((model) => this.models.set(model.id, model));
  }

  list(): AgentModelConfig[] {
    return Array.from(this.models.values());
  }

  findById(id: string): AgentModelConfig | undefined {
    return this.models.get(id);
  }

  getDefault(): AgentModelConfig {
    return this.list().find((model) => model.enabled && model.provider !== "local")
      ?? this.models.get("model_local_default")!;
  }

  upsert(input: Partial<AgentModelConfig> & Pick<AgentModelConfig, "name" | "provider" | "model">): AgentModelConfig {
    const id = input.id ?? createId("model");
    const previous = this.models.get(id);
    const next: AgentModelConfig = {
      id,
      name: input.name,
      provider: input.provider,
      model: input.model,
      temperature: input.temperature ?? previous?.temperature ?? 0.3,
      maxTokens: input.maxTokens ?? previous?.maxTokens ?? 1800,
      enabled: input.enabled ?? previous?.enabled ?? true,
      ...(input.baseUrl ? { baseUrl: input.baseUrl } : previous?.baseUrl ? { baseUrl: previous.baseUrl } : {}),
      ...(input.apiKeyEnv ? { apiKeyEnv: input.apiKeyEnv } : previous?.apiKeyEnv ? { apiKeyEnv: previous.apiKeyEnv } : {}),
    };
    this.models.set(id, next);
    return next;
  }
}
