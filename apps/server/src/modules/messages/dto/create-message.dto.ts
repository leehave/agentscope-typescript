import { IsIn, IsObject, IsOptional, IsString } from "class-validator";
import type { ChatRole } from "@island-agent/shared";

export class CreateMessageDto {
  @IsIn(["user", "assistant", "tool", "system"])
  role!: ChatRole;

  @IsString()
  content!: string;

  @IsOptional()
  @IsString()
  toolName?: string;

  @IsOptional()
  @IsString()
  toolCallId?: string;

  @IsOptional()
  @IsObject()
  metadata?: Record<string, unknown>;
}
