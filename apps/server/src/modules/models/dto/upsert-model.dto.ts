import { IsBoolean, IsIn, IsNumber, IsOptional, IsString, Max, Min } from "class-validator";

export class UpsertModelDto {
  @IsOptional()
  @IsString()
  id?: string;

  @IsString()
  name!: string;

  @IsIn(["openai", "anthropic", "deepseek", "google", "xai", "groq", "moonshotai", "mistral", "openrouter", "local"])
  provider!: string;

  @IsString()
  model!: string;

  @IsOptional()
  @IsString()
  baseUrl?: string;

  @IsOptional()
  @IsString()
  apiKeyEnv?: string;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(2)
  temperature?: number;

  @IsOptional()
  @IsNumber()
  @Min(1)
  @Max(32000)
  maxTokens?: number;

  @IsOptional()
  @IsBoolean()
  enabled?: boolean;
}
