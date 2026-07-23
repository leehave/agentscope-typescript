import { Module } from "@nestjs/common";
import { PiProviderModule } from "../pi-provider/pi-provider.module.js";
import { ModelRepository } from "./model.repository.js";
import { ModelsController } from "./models.controller.js";

@Module({
  imports: [PiProviderModule],
  controllers: [ModelsController],
  providers: [ModelRepository],
  exports: [ModelRepository],
})
export class ModelsModule {}
