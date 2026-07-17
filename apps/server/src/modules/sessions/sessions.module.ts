import { Module } from "@nestjs/common";
import { ModelsModule } from "../models/models.module.js";
import { SessionRepository } from "./session.repository.js";
import { SessionsController } from "./sessions.controller.js";
import { SessionsService } from "./sessions.service.js";

@Module({
  imports: [ModelsModule],
  controllers: [SessionsController],
  providers: [SessionRepository, SessionsService],
  exports: [SessionRepository, SessionsService],
})
export class SessionsModule {}
