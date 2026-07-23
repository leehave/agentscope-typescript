import { Body, Controller, Get, Inject, Param, Post } from "@nestjs/common";
import { PiProviderService } from "../pi-provider/pi-provider.service.js";
import { ModelRepository } from "./model.repository.js";
import { UpsertModelDto } from "./dto/upsert-model.dto.js";

@Controller("models")
export class ModelsController {
  constructor(
    @Inject(ModelRepository) private readonly models: ModelRepository,
    @Inject(PiProviderService) private readonly piProvider: PiProviderService,
  ) {}

  @Get()
  async list() {
    return { items: await this.models.list() };
  }

  @Get("default")
  async getDefault() {
    return this.models.getDefault();
  }

  @Post()
  async upsert(@Body() body: UpsertModelDto) {
    return this.models.upsert(body);
  }

  @Get("providers")
  listProviders() {
    return this.piProvider.listProviders().map((p) => ({
      id: p.id,
      name: p.name,
      baseUrl: p.baseUrl,
    }));
  }

  @Get("providers/:providerId/models")
  listProviderModels(@Param("providerId") providerId: string) {
    return this.piProvider.listProviderModels(providerId);
  }

  @Post("credentials/:providerId")
  async setCredential(
    @Param("providerId") providerId: string,
    @Body() body: { apiKey: string },
  ) {
    await this.piProvider.setCredential(providerId, body.apiKey);
    return { ok: true };
  }

  @Get("credentials/:providerId")
  async getCredential(@Param("providerId") providerId: string) {
    const cred = await this.piProvider.getCredential(providerId);
    return {
      hasKey: cred?.key != null,
      keyPrefix: cred?.key?.slice(0, 5) ?? null,
    };
  }
}
