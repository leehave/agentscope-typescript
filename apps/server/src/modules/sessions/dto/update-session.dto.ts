import { IsObject, IsOptional, IsString } from "class-validator";

export class UpdateSessionDto {
  @IsOptional()
  @IsString()
  title?: string;

  @IsOptional()
  @IsString()
  systemPrompt?: string;

  @IsOptional()
  @IsString()
  modelId?: string;

  @IsOptional()
  @IsObject()
  metadata?: Record<string, unknown>;
}
