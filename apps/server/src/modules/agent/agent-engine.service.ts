import { Inject, Injectable, Logger } from "@nestjs/common";
import type { AgentMessage, AgentModelConfig, AgentSession, AgentStreamEvent } from "@island-agent/shared";
import { createId } from "../../common/utils/id.js";
import { LlmGatewayService } from "../llm/llm-gateway.service.js";
import { toLlmMessage, type LlmMessage } from "../llm/llm.types.js";
import { MessageRepository } from "../messages/message.repository.js";
import { ModelRepository } from "../models/model.repository.js";
import { SessionRepository } from "../sessions/session.repository.js";
import { ToolRegistryService } from "../tools/tool-registry.service.js";

@Injectable()
export class AgentEngineService {
  private readonly logger = new Logger(AgentEngineService.name);

  constructor(
    @Inject(LlmGatewayService) private readonly llm: LlmGatewayService,
    @Inject(ModelRepository) private readonly models: ModelRepository,
    @Inject(MessageRepository) private readonly messages: MessageRepository,
    @Inject(SessionRepository) private readonly sessions: SessionRepository,
    @Inject(ToolRegistryService) private readonly tools: ToolRegistryService,
  ) {}

  async *run(params: {
    userId: string;
    session: AgentSession;
    userMessage: AgentMessage;
    abortSignal?: AbortSignal;
  }): AsyncGenerator<AgentStreamEvent> {
    const model = this.resolveModel(params.session.modelId);
    const assistant = this.messages.create({
      sessionId: params.session.id,
      role: "assistant",
      content: "",
      metadata: { modelId: model.id, model: model.model },
    });
    yield { type: "message.created", message: assistant };

    let assistantMessage = assistant;
    const toolSummaries: string[] = [];

    for await (const chunk of this.llm.stream({
      model,
      messages: this.buildMessages(params.session),
      tools: this.tools.list(),
      ...(params.abortSignal ? { abortSignal: params.abortSignal } : {}),
    })) {
      params.abortSignal?.throwIfAborted();

      if (chunk.type === "text") {
        assistantMessage = this.messages.appendContent(assistantMessage.id, chunk.delta);
        yield { type: "message.delta", messageId: assistantMessage.id, delta: chunk.delta };
      }

      if (chunk.type === "tool_call") {
        const callId = chunk.call.id || createId("call");
        yield {
          type: "tool.call",
          callId,
          name: chunk.call.name,
          arguments: chunk.call.arguments,
        };
        const result = await this.tools.execute(chunk.call.name, chunk.call.arguments, {
          userId: params.userId,
          sessionId: params.session.id,
          ...(params.abortSignal ? { abortSignal: params.abortSignal } : {}),
        });
        const serialized = stringifyToolResult(result);
        this.messages.create({
          sessionId: params.session.id,
          role: "tool",
          content: serialized,
          toolName: chunk.call.name,
          toolCallId: callId,
          metadata: { arguments: chunk.call.arguments },
        });
        toolSummaries.push(formatToolSummary(chunk.call.name, result));
        yield {
          type: "tool.result",
          callId,
          name: chunk.call.name,
          result,
        };
      }
    }

    if (toolSummaries.length > 0) {
      const delta = `${assistantMessage.content ? "\n\n" : ""}${toolSummaries.join("\n\n")}`;
      assistantMessage = this.messages.appendContent(assistantMessage.id, delta);
      yield { type: "message.delta", messageId: assistantMessage.id, delta };
    }

    this.sessions.touch(params.session.id);
    yield { type: "message.completed", message: assistantMessage };
    yield { type: "done", reason: "stop" };
  }

  private resolveModel(modelId: string): AgentModelConfig {
    const model = this.models.findById(modelId);
    if (!model || !model.enabled) {
      return this.models.getDefault();
    }
    return model;
  }

  private buildMessages(session: AgentSession): LlmMessage[] {
    const history = this.messages.listBySession(session.id).slice(-30).map(toLlmMessage);
    return [
      { role: "system", content: session.systemPrompt },
      ...history,
    ];
  }
}

function stringifyToolResult(result: unknown): string {
  if (typeof result === "string") {
    return result;
  }
  return JSON.stringify(result, null, 2);
}

function formatToolSummary(toolName: string, result: unknown): string {
  if (toolName === "inspect_plugins" && isRecord(result)) {
    const plugins = Array.isArray(result.plugins) ? result.plugins : [];
    const names = plugins
      .map((plugin) => isRecord(plugin) ? `${String(plugin.name ?? plugin.id)}:${String(plugin.status ?? "unknown")}` : "")
      .filter(Boolean)
      .join(", ");
    return `工具 ${toolName} 返回：当前共有 ${plugins.length} 个插件。${names ? `状态为 ${names}。` : ""}`;
  }

  const serialized = stringifyToolResult(result);
  const compact = serialized.length > 1200 ? `${serialized.slice(0, 1200)}...` : serialized;
  return `工具 ${toolName} 返回：\n${compact}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
