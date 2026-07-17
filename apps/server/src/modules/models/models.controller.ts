import { Body, Controller, Get, Inject, Post } from "@nestjs/common";
import { ModelRepository } from "./model.repository.js";
import { UpsertModelDto } from "./dto/upsert-model.dto.js";

@Controller("models")
export class ModelsController {
  constructor(@Inject(ModelRepository) private readonly models: ModelRepository) {}

  @Get()
  list() {
    return { items: this.models.list() };
  }

  @Get("default")
  getDefault() {
    return this.models.getDefault();
  }

  @Post()
  upsert(@Body() body: UpsertModelDto) {
    return this.models.upsert(body);
  }
}
