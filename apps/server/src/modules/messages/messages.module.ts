import { Module } from "@nestjs/common";
import { SessionsModule } from "../sessions/sessions.module.js";
import { MessageRepository } from "./message.repository.js";
import { MessagesController } from "./messages.controller.js";

@Module({
  imports: [SessionsModule],
  controllers: [MessagesController],
  providers: [MessageRepository],
  exports: [MessageRepository],
})
export class MessagesModule {}
