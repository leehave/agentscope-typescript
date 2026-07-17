import { createParamDecorator, ExecutionContext } from "@nestjs/common";
import type { Request } from "express";

export interface RequestUser {
  id: string;
}

export const CurrentRequestUser = createParamDecorator(
  (_data: unknown, context: ExecutionContext): RequestUser => {
    const request = context.switchToHttp().getRequest<Request>();
    const id = request.header("x-user-id") || "local-user";
    return { id };
  },
);
