import { Body, Controller, Get, Inject, Param, Patch, Post } from "@nestjs/common";
import { CurrentRequestUser, type RequestUser } from "../../common/request-user.js";
import { CreateSessionDto } from "./dto/create-session.dto.js";
import { UpdateSessionDto } from "./dto/update-session.dto.js";
import { SessionsService } from "./sessions.service.js";

@Controller("sessions")
export class SessionsController {
  constructor(@Inject(SessionsService) private readonly sessions: SessionsService) {}

  @Get()
  list(@CurrentRequestUser() user: RequestUser) {
    return { items: this.sessions.list(user.id) };
  }

  @Get(":sessionId")
  get(@Param("sessionId") sessionId: string, @CurrentRequestUser() user: RequestUser) {
    return this.sessions.getOwned(sessionId, user.id);
  }

  @Post()
  create(@Body() body: CreateSessionDto, @CurrentRequestUser() user: RequestUser) {
    return this.sessions.create(user.id, body);
  }

  @Patch(":sessionId")
  update(
    @Param("sessionId") sessionId: string,
    @Body() body: UpdateSessionDto,
    @CurrentRequestUser() user: RequestUser,
  ) {
    return this.sessions.update(sessionId, user.id, body);
  }
}
