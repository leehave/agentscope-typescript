import { Module } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import { AgentModule } from "./modules/agent/agent.module.js";
import { MessagesModule } from "./modules/messages/messages.module.js";
import { ModelsModule } from "./modules/models/models.module.js";
import { PluginsModule } from "./modules/plugins/plugins.module.js";
import { SessionsModule } from "./modules/sessions/sessions.module.js";
import { ToolsModule } from "./modules/tools/tools.module.js";

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    PluginsModule,
    ModelsModule,
    SessionsModule,
    MessagesModule,
    ToolsModule,
    AgentModule,
  ],
})
export class AppModule {}
