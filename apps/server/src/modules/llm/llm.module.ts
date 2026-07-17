import { Module } from "@nestjs/common";
import { LlmGatewayService } from "./llm-gateway.service.js";

@Module({
  providers: [LlmGatewayService],
  exports: [LlmGatewayService],
})
export class LlmModule {}
