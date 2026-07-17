import { Module } from "@nestjs/common";
import { PluginsModule } from "../plugins/plugins.module.js";
import { ToolRegistryService } from "./tool-registry.service.js";
import { ToolsController } from "./tools.controller.js";

@Module({
  imports: [PluginsModule],
  controllers: [ToolsController],
  providers: [ToolRegistryService],
  exports: [ToolRegistryService],
})
export class ToolsModule {}
