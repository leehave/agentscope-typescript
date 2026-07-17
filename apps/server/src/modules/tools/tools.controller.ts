import { Body, Controller, Get, Inject, Param, Post } from "@nestjs/common";
import { CurrentRequestUser, type RequestUser } from "../../common/request-user.js";
import { ToolRegistryService } from "./tool-registry.service.js";

@Controller("tools")
export class ToolsController {
  constructor(@Inject(ToolRegistryService) private readonly tools: ToolRegistryService) {}

  @Get()
  list() {
    return { items: this.tools.list() };
  }

  @Post(":toolName/run")
  run(
    @Param("toolName") toolName: string,
    @Body() body: { args?: Record<string, unknown>; sessionId?: string },
    @CurrentRequestUser() user: RequestUser,
  ) {
    return this.tools.execute(toolName, body.args ?? {}, {
      userId: user.id,
      sessionId: body.sessionId ?? "manual",
    });
  }
}
