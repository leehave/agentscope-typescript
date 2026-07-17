import type { AgentToolManifest } from "@island-agent/shared";

export interface ToolExecutionContext {
  userId: string;
  sessionId: string;
  abortSignal?: AbortSignal;
}

export interface AgentTool {
  manifest: AgentToolManifest;
  execute(args: Record<string, unknown>, context: ToolExecutionContext): Promise<unknown>;
}
