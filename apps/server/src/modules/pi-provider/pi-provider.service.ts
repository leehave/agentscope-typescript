import { Injectable, Logger, OnModuleInit } from "@nestjs/common";
import type { AgentModelConfig, PiProviderId } from "@island-agent/shared";
import {
  createModels,
  InMemoryCredentialStore,
  type MutableModels,
  type Model,
  type Api,
  type Context,
  type SimpleStreamOptions,
  type AssistantMessageEventStream,
  type AssistantMessageEvent,
  type AssistantMessage,
  type Message,
  type Tool as PiTool,
  type ApiKeyCredential,
  envApiKeyAuth,
} from "@earendil-works/pi-ai";
import { builtinModels, getBuiltinModel, getBuiltinModels, getBuiltinProviders } from "@earendil-works/pi-ai/providers/all";

export type { AssistantMessageEvent, AssistantMessage, Model, Message, Context, PiTool };

@Injectable()
export class PiProviderService implements OnModuleInit {
  private readonly logger = new Logger(PiProviderService.name);
  private models!: MutableModels;
  private readonly credentialStore = new InMemoryCredentialStore();

  onModuleInit() {
    this.models = builtinModels({ credentials: this.credentialStore });
    this.seedCredentials();
    this.logger.log("pi-ai Models collection initialized with built-in providers");
  }

  getModelsCollection(): MutableModels {
    return this.models;
  }

  getCredentialStore(): InMemoryCredentialStore {
    return this.credentialStore;
  }

  resolveModel(config: AgentModelConfig): Model<Api> | null {
    if (config.provider === "local") return null;

    const provider = config.provider as string;
    const modelId = config.model;

    const builtin = this.models.getModel(provider, modelId);
    if (builtin) return builtin;

    const byProvider = this.models.getModels(provider);
    const match = byProvider.find((m) => m.id === modelId || m.name === modelId);
    if (match) return match;

    this.logger.warn(`Model ${provider}/${modelId} not found in pi-ai catalog; will use custom streamFn`);
    return null;
  }

  stream(
    model: Model<Api>,
    context: Context,
    options?: SimpleStreamOptions,
  ): AssistantMessageEventStream {
    return this.models.streamSimple(model, context, options);
  }

  complete(
    model: Model<Api>,
    context: Context,
    options?: SimpleStreamOptions,
  ): Promise<AssistantMessage> {
    return this.models.completeSimple(model, context, options);
  }

  listAvailableModels(providerId?: string): Promise<readonly Model<Api>[]> {
    return this.models.getAvailable(providerId);
  }

  listProviderModels(providerId: string): readonly Model<Api>[] {
    return this.models.getModels(providerId);
  }

  listProviders() {
    return this.models.getProviders();
  }

  async setCredential(providerId: string, apiKey: string): Promise<void> {
    await this.credentialStore.modify(providerId, async () => ({
      type: "api_key" as const,
      key: apiKey,
    }));
  }

  async getCredential(providerId: string): Promise<ApiKeyCredential | undefined> {
    const cred = await this.credentialStore.read(providerId);
    if (cred && cred.type === "api_key") return cred;
    return undefined;
  }

  private seedCredentials() {
    const envMap: Record<string, string[]> = {
      openai: ["OPENAI_API_KEY"],
      anthropic: ["ANTHROPIC_API_KEY"],
      deepseek: ["DEEPSEEK_API_KEY"],
      google: ["GOOGLE_API_KEY", "GEMINI_API_KEY"],
      xai: ["XAI_API_KEY"],
      groq: ["GROQ_API_KEY"],
      moonshotai: ["MOONSHOT_API_KEY"],
      "moonshotai-cn": ["MOONSHOT_API_KEY"],
      mistral: ["MISTRAL_API_KEY"],
      openrouter: ["OPENROUTER_API_KEY"],
    };

    for (const [providerId, envVars] of Object.entries(envMap)) {
      for (const envVar of envVars) {
        const value = process.env[envVar];
        if (value) {
          this.credentialStore.modify(providerId, async () => ({
            type: "api_key" as const,
            key: value,
          }));
          this.logger.log(`Seeded credential for ${providerId} from ${envVar}`);
          break;
        }
      }
    }
  }
}
