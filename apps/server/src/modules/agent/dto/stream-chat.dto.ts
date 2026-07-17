import { IsObject, IsOptional, IsString } from "class-validator";

export class StreamChatDto {
  @IsOptional()
  @IsString()
  sessionId?: string;

  @IsString()
  content!: string;

  @IsOptional()
  @IsString()
  modelId?: string;

  @IsOptional()
  @IsString()
  systemPrompt?: string;

  @IsOptional()
  @IsObject()
  metadata?: Record<string, unknown>;
}
