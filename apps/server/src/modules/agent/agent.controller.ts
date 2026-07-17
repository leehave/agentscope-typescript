import { Body, Controller, Get, Header, Inject, Param, Post, Res } from "@nestjs/common";
import type { Response } from "express";
import type { AgentStreamEvent } from "@island-agent/shared";
import { CurrentRequestUser, type RequestUser } from "../../common/request-user.js";
import { AgentService } from "./agent.service.js";
import { StreamChatDto } from "./dto/stream-chat.dto.js";

@Controller("agent")
export class AgentController {
  constructor(@Inject(AgentService) private readonly agent: AgentService) {}

  @Post("stream")
  @Header("X-Accel-Buffering", "no")
  async stream(
    @Body() body: StreamChatDto,
    @CurrentRequestUser() user: RequestUser,
    @Res() response: Response,
  ) {
    response.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    response.setHeader("Cache-Control", "no-cache, no-transform");
    response.setHeader("Connection", "keep-alive");

    try {
      for await (const event of this.agent.streamChat(user.id, body)) {
        writeSse(response, event);
        if (event.type === "done") {
          response.end();
          return;
        }
      }
      writeSse(response, { type: "done", reason: "stop" });
      response.end();
    } catch (error) {
      writeSse(response, {
        type: "error",
        code: "STREAM_FAILED",
        message: error instanceof Error ? error.message : "Stream failed",
      });
      writeSse(response, { type: "done", reason: "error" });
      response.end();
    }
  }

  @Post("run")
  run(@Body() body: StreamChatDto, @CurrentRequestUser() user: RequestUser) {
    return this.agent.runChat(user.id, body);
  }

  @Post("stream/:sessionId/stop")
  stop(@Param("sessionId") sessionId: string) {
    return this.agent.stop(sessionId);
  }

  @Get("stream/:sessionId/status")
  status(@Param("sessionId") sessionId: string) {
    return this.agent.status(sessionId);
  }
}

function writeSse(response: Response, event: AgentStreamEvent): void {
  response.write(`event: ${event.type}\n`);
  response.write(`data: ${JSON.stringify(event)}\n\n`);
}
