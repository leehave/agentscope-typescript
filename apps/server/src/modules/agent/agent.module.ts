import { Module } from "@nestjs/common";
import { LlmModule } from "../llm/llm.module.js";
import { MessagesModule } from "../messages/messages.module.js";
import { ModelsModule } from "../models/models.module.js";
import { SessionsModule } from "../sessions/sessions.module.js";
import { ToolsModule } from "../tools/tools.module.js";
import { AgentController } from "./agent.controller.js";
import { AgentEngineService } from "./agent-engine.service.js";
import { AgentService } from "./agent.service.js";
import { SessionStreamManagerService } from "./session-stream-manager.service.js";

@Module({
  imports: [LlmModule, ModelsModule, SessionsModule, MessagesModule, ToolsModule],
  controllers: [AgentController],
  providers: [AgentEngineService, AgentService, SessionStreamManagerService],
})
export class AgentModule {}
