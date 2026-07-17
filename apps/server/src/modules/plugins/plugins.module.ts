import { Module } from "@nestjs/common";
import { PluginsController } from "./plugins.controller.js";
import { PluginRegistryService } from "./plugin-registry.service.js";

@Module({
  controllers: [PluginsController],
  providers: [PluginRegistryService],
  exports: [PluginRegistryService],
})
export class PluginsModule {}
