import { IsObject, IsOptional } from "class-validator";

export class RunActionDto {
  @IsOptional()
  @IsObject()
  payload?: Record<string, unknown>;
}
