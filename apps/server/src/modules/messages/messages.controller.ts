import { Body, Controller, Get, Inject, Param, Post } from "@nestjs/common";
import { CurrentRequestUser, type RequestUser } from "../../common/request-user.js";
import { SessionsService } from "../sessions/sessions.service.js";
import { CreateMessageDto } from "./dto/create-message.dto.js";
import { MessageRepository } from "./message.repository.js";

@Controller("sessions/:sessionId/messages")
export class MessagesController {
  constructor(
    @Inject(MessageRepository) private readonly messages: MessageRepository,
    @Inject(SessionsService) private readonly sessions: SessionsService,
  ) {}

  @Get()
  list(@Param("sessionId") sessionId: string, @CurrentRequestUser() user: RequestUser) {
    this.sessions.getOwned(sessionId, user.id);
    return { items: this.messages.listBySession(sessionId) };
  }

  @Post()
  create(
    @Param("sessionId") sessionId: string,
    @Body() body: CreateMessageDto,
    @CurrentRequestUser() user: RequestUser,
  ) {
    this.sessions.getOwned(sessionId, user.id);
    return this.messages.create({
      sessionId,
      role: body.role,
      content: body.content,
      ...(body.toolName ? { toolName: body.toolName } : {}),
      ...(body.toolCallId ? { toolCallId: body.toolCallId } : {}),
      ...(body.metadata ? { metadata: body.metadata } : {}),
    });
  }
}
