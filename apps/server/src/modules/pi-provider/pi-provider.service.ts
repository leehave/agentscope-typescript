import { Inject, Injectable, Logger, OnModuleInit } from "@nestjs/common";
import type { AgentModelConfig } from "@island-agent/shared";
import {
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
} from "@earendil-works/pi-ai";
import { builtinModels } from "@earendil-works/pi-ai/providers/all";
import { PrismaService } from "../../common/database/prisma.service.js";
import { DbCredentialStore } from "./db-credential-store.js";

export type { AssistantMessageEvent, AssistantMessage, Model, Message, Context, PiTool };

@Injectable()
export class PiProviderService implements OnModuleInit {
  private readonly logger = new Logger(PiProviderService.name);
  private models!: MutableModels;
  private readonly credentialStore: DbCredentialStore;

  constructor(@Inject(PrismaService) private readonly db: PrismaService) {
    this.credentialStore = new DbCredentialStore(db);
  }

  onModuleInit() {
    this.models = builtinModels({ credentials: this.credentialStore });
    this.logger.log("pi-ai Models collection initialized with built-in providers");
  }

  getModelsCollection(): MutableModels {
    return this.models;
  }

  getCredentialStore(): DbCredentialStore {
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

}
