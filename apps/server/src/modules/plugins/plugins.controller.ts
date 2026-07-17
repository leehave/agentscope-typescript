import { Body, Controller, Get, Inject, Param, Patch, Post } from "@nestjs/common";
import type { PluginCatalogResponse } from "@island-agent/shared";
import { RunActionDto } from "./dto/run-action.dto.js";
import { PluginRegistryService } from "./plugin-registry.service.js";

@Controller("plugins")
export class PluginsController {
  constructor(
    @Inject(PluginRegistryService)
    private readonly pluginRegistry: PluginRegistryService,
  ) {}

  @Get()
  getCatalog(): Promise<PluginCatalogResponse> {
    return this.pluginRegistry.getCatalog();
  }

  @Patch(":pluginId/enabled")
  setEnabled(
    @Param("pluginId") pluginId: string,
    @Body("enabled") enabled: boolean,
  ) {
    return this.pluginRegistry.setEnabled(pluginId, Boolean(enabled));
  }

  @Get("extensions/:extensionId/data")
  getExtensionData(@Param("extensionId") extensionId: string) {
    return this.pluginRegistry.getExtensionData(extensionId);
  }

  @Post(":pluginId/actions/:actionId/run")
  runAction(
    @Param("pluginId") pluginId: string,
    @Param("actionId") actionId: string,
    @Body() body: RunActionDto,
  ) {
    return this.pluginRegistry.runAction(pluginId, actionId, body);
  }
}
