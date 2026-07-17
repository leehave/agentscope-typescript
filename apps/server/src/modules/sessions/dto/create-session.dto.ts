import { IsObject, IsOptional, IsString } from "class-validator";

export class CreateSessionDto {
  @IsOptional()
  @IsString()
  title?: string;

  @IsOptional()
  @IsString()
  modelId?: string;

  @IsOptional()
  @IsString()
  systemPrompt?: string;

  @IsOptional()
  @IsString()
  workspacePath?: string;

  @IsOptional()
  @IsObject()
  metadata?: Record<string, unknown>;
}
