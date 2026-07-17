import { Module } from "@nestjs/common";
import { ModelRepository } from "./model.repository.js";
import { ModelsController } from "./models.controller.js";

@Module({
  controllers: [ModelsController],
  providers: [ModelRepository],
  exports: [ModelRepository],
})
export class ModelsModule {}
