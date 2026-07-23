import { Module } from "@nestjs/common";
import { PiProviderModule } from "../pi-provider/pi-provider.module.js";
import { MessagesModule } from "../messages/messages.module.js";
import { ModelsModule } from "../models/models.module.js";
import { SessionsModule } from "../sessions/sessions.module.js";
import { ToolsModule } from "../tools/tools.module.js";
import { AgentController } from "./agent.controller.js";
import { PiAgentEngineService } from "./pi-agent-engine.service.js";
import { AgentService } from "./agent.service.js";
import { SessionStreamManagerService } from "./session-stream-manager.service.js";

@Module({
  imports: [PiProviderModule, ModelsModule, SessionsModule, MessagesModule, ToolsModule],
  controllers: [AgentController],
  providers: [PiAgentEngineService, AgentService, SessionStreamManagerService],
})
export class AgentModule {}
