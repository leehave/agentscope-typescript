import { Module } from "@nestjs/common";
import { PiProviderService } from "./pi-provider.service.js";

@Module({
  providers: [PiProviderService],
  exports: [PiProviderService],
})
export class PiProviderModule {}
