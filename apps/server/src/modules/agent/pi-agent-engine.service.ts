import { Inject, Injectable, Logger } from "@nestjs/common";
import type { AgentMessage as IslandAgentMessage, AgentModelConfig, AgentSession, AgentStreamEvent } from "@island-agent/shared";
import {
  Agent as PiAgent,
  type AgentEvent,
  type AgentTool,
} from "@earendil-works/pi-agent-core";
import type {
  Model,
  Api,
  Context,
  UserMessage,
  ToolResultMessage,
  SimpleStreamOptions,
  AssistantMessageEventStream,
  AssistantMessage,
} from "@earendil-works/pi-ai";
import { PiProviderService } from "../pi-provider/pi-provider.service.js";
import { MessageRepository } from "../messages/message.repository.js";
import { ModelRepository } from "../models/model.repository.js";
import { SessionRepository } from "../sessions/session.repository.js";
import { ToolRegistryService, type ServerToolContext } from "../tools/tool-registry.service.js";
import { toAgentTool } from "../pi-provider/tool-adapter.js";
import { createId } from "../../common/utils/id.js";

@Injectable()
export class PiAgentEngineService {
  private readonly logger = new Logger(PiAgentEngineService.name);

  constructor(
    @Inject(PiProviderService) private readonly piProvider: PiProviderService,
    @Inject(ModelRepository) private readonly models: ModelRepository,
    @Inject(MessageRepository) private readonly messages: MessageRepository,
    @Inject(SessionRepository) private readonly sessions: SessionRepository,
    @Inject(ToolRegistryService) private readonly toolRegistry: ToolRegistryService,
  ) {}

  async *run(params: {
    userId: string;
    session: AgentSession;
    userMessage: IslandAgentMessage;
    abortSignal?: AbortSignal;
  }): AsyncGenerator<AgentStreamEvent> {
    const modelConfig = await this.resolveModel(params.session.modelId);
    const piModel = this.piProvider.resolveModel(modelConfig);

    if (!piModel) {
      yield* this.localStreamFallback(params, modelConfig);
      return;
    }

    const apiKey = await this.resolveApiKey(modelConfig);

    const toolContext: ServerToolContext = {
      userId: params.userId,
      sessionId: params.session.id,
    };

    const agentTools = this.toolRegistry.listServerTools().map(
      (tool) => toAgentTool(tool, () => toolContext),
    );

    const history = this.buildHistory(params.session);

    const streamFn = (model: Model<Api>, context: Context, options?: SimpleStreamOptions) => {
      const merged: SimpleStreamOptions = {
        temperature: modelConfig.temperature,
        maxTokens: modelConfig.maxTokens,
        ...options,
      };
      if (apiKey) merged.apiKey = apiKey;
      return this.piProvider.stream(model, context, merged);
    };

    const agent = new PiAgent({
      initialState: {
        systemPrompt: params.session.systemPrompt,
        model: piModel,
        thinkingLevel: modelConfig.thinkingEnabled ? (modelConfig.reasoningEffort as any || "medium") : "off",
        tools: agentTools,
        messages: history,
      },
      streamFn,
      toolExecution: "parallel",
    });

    const eventQueue: AgentStreamEvent[] = [];
    let resolveEvent: (() => void) | null = null;
    let agentDone = false;
    let agentError: Error | undefined;

    const pushEvent = (event: AgentStreamEvent) => {
      eventQueue.push(event);
      if (resolveEvent) {
        resolveEvent();
        resolveEvent = null;
      }
    };

    const waitForEvent = (): Promise<void> => {
      if (eventQueue.length > 0 || agentDone) return Promise.resolve();
      return new Promise<void>((resolve) => { resolveEvent = resolve; });
    };

    let currentAssistantId: string | null = null;

    agent.subscribe(async (event: AgentEvent, signal: AbortSignal) => {
      if (signal.aborted) return;

      switch (event.type) {
        case "message_start": {
          const msg = event.message;
          if (msg.role === "assistant") {
            const assistant = this.messages.create({
              sessionId: params.session.id,
              role: "assistant",
              content: "",
              metadata: { modelId: modelConfig.id, model: modelConfig.model },
            });
            currentAssistantId = assistant.id;
            pushEvent({ type: "message.created", message: assistant });
          }
          break;
        }

        case "message_update": {
          const piEvent = event.assistantMessageEvent;
          if (piEvent.type === "text_delta" && currentAssistantId) {
            this.messages.appendContent(currentAssistantId, piEvent.delta);
            pushEvent({ type: "message.delta", messageId: currentAssistantId, delta: piEvent.delta });
          }
          break;
        }

        case "message_end": {
          break;
        }

        case "tool_execution_start": {
          const callId = event.toolCallId || createId("call");
          pushEvent({
            type: "tool.call",
            callId,
            name: event.toolName,
            arguments: event.args as Record<string, unknown>,
          });
          break;
        }

        case "tool_execution_end": {
          const callId = event.toolCallId || createId("call");
          const result = event.result;
          const serialized = stringifyToolResult(result);
          this.messages.create({
            sessionId: params.session.id,
            role: "tool",
            content: serialized,
            toolName: event.toolName,
            toolCallId: callId,
            metadata: {},
          });
          pushEvent({
            type: "tool.result",
            callId,
            name: event.toolName,
            result,
          });
          break;
        }

        case "turn_end": {
          if (currentAssistantId) {
            const fullMsg = this.messages.require(currentAssistantId);
            const toolResults = event.toolResults;
            if (toolResults.length > 0) {
              const summary = toolResults
                .map((tr) => formatToolSummary(tr.toolName, tr.content.map((c: any) => c.text).join("")))
                .join("\n\n");
              const delta = `${fullMsg.content ? "\n\n" : ""}${summary}`;
              this.messages.appendContent(currentAssistantId, delta);
              pushEvent({ type: "message.delta", messageId: currentAssistantId, delta });
            }
          }
          break;
        }

        case "agent_end": {
          if (currentAssistantId) {
            const finalMsg = this.messages.require(currentAssistantId);
            pushEvent({ type: "message.completed", message: finalMsg });
          }
          this.sessions.touch(params.session.id);
          pushEvent({ type: "done", reason: "stop" });
          agentDone = true;
          if (resolveEvent) {
            resolveEvent();
            resolveEvent = null;
          }
          break;
        }
      }
    });

    const promptPromise = agent.prompt(params.userMessage.content);

    if (params.abortSignal) {
      const onAbort = () => { agent.abort(); };
      params.abortSignal.addEventListener("abort", onAbort, { once: true });
      promptPromise.finally(() => params.abortSignal?.removeEventListener("abort", onAbort));
    }

    promptPromise.catch((error: unknown) => {
      agentError = error instanceof Error ? error : new Error(String(error));
      agentDone = true;
      if (resolveEvent) {
        resolveEvent();
        resolveEvent = null;
      }
    });

    while (!agentDone || eventQueue.length > 0) {
      if (eventQueue.length > 0) {
        yield eventQueue.shift()!;
        continue;
      }
      await waitForEvent();
    }

    if (agentError != null) {
      const isAbort = params.abortSignal?.aborted;
      this.logger.error(`Agent error: ${agentError.message}`);
      if (!isAbort) {
        yield { type: "error", code: "AGENT_FAILED", message: agentError.message };
      }
      yield { type: "done", reason: isAbort ? "cancelled" : "error" };
    }
  }

  private async *localStreamFallback(
    params: { session: AgentSession; userMessage: IslandAgentMessage; abortSignal?: AbortSignal },
    modelConfig: AgentModelConfig,
  ): AsyncGenerator<AgentStreamEvent> {
    const assistant = this.messages.create({
      sessionId: params.session.id,
      role: "assistant",
      content: "",
      metadata: { modelId: modelConfig.id, model: "local-fallback" },
    });
    yield { type: "message.created", message: assistant };

    const content = params.userMessage.content.trim();
    const lowered = content.toLowerCase();

    let answer: string;
    if (lowered.includes("time") || content.includes("时间") || content.includes("几点")) {
      yield {
        type: "tool.call",
        callId: createId("call"),
        name: "clock_now",
        arguments: {},
      };
      const result = { iso: new Date().toISOString(), locale: new Date().toLocaleString() };
      yield { type: "tool.result", callId: createId("call"), name: "clock_now", result };
      answer = `当前时间：${result.locale}`;
    } else {
      answer = [
        "我已经收到你的请求。",
        "当前运行在本地确定性模型上；配置 API Key 后会自动切到远程模型。",
        `你刚才说：${content || "（空消息）"}`,
      ].join("\n\n");
    }

    for (const token of chunkText(answer, 18)) {
      params.abortSignal?.throwIfAborted();
      this.messages.appendContent(assistant.id, token);
      yield { type: "message.delta", messageId: assistant.id, delta: token };
    }

    this.sessions.touch(params.session.id);
    const finalMessage = this.messages.require(assistant.id);
    yield { type: "message.completed", message: finalMessage };
    yield { type: "done", reason: "stop" };
  }

  private async resolveModel(modelId: string): Promise<AgentModelConfig> {
    const model = await this.models.findById(modelId);
    if (!model || !model.enabled) {
      return this.models.getDefault();
    }
    return model;
  }

  private buildHistory(session: AgentSession): any[] {
    const history = this.messages.listBySession(session.id).slice(-30);
    const piMessages: any[] = [];

    for (const msg of history) {
      if (msg.role === "user") {
        piMessages.push({
          role: "user",
          content: msg.content,
          timestamp: Date.parse(msg.createdAt),
        });
      } else if (msg.role === "assistant") {
        piMessages.push({
          role: "assistant",
          content: [{ type: "text" as const, text: msg.content }],
          api: "openai-completions" as Api,
          provider: "openai" as const,
          model: "",
          usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
          stopReason: "stop",
          timestamp: Date.parse(msg.createdAt),
        });
      } else if (msg.role === "tool") {
        piMessages.push({
          role: "toolResult",
          toolCallId: msg.toolCallId ?? "",
          toolName: msg.toolName ?? "",
          content: [{ type: "text" as const, text: msg.content }],
          isError: false,
          timestamp: Date.parse(msg.createdAt),
        });
      }
    }

    return piMessages;
  }

  private async resolveApiKey(modelConfig: AgentModelConfig): Promise<string | undefined> {
    if (modelConfig.apiKeyEnv) {
      const raw = modelConfig.apiKeyEnv;
      if (raw.startsWith("sk-") || raw.startsWith("sk_") || raw.length > 40) return raw;
      const fromEnv = process.env[raw];
      if (fromEnv) return fromEnv;
    }

    const cred = await this.piProvider.getCredential(modelConfig.provider);
    return cred?.key;
  }
}

function stringifyToolResult(result: unknown): string {
  if (typeof result === "string") return result;
  return JSON.stringify(result, null, 2);
}

function formatToolSummary(toolName: string, result: unknown): string {
  if (toolName === "inspect_plugins" && isRecord(result)) {
    const plugins = Array.isArray(result.plugins) ? result.plugins : [];
    const names = plugins
      .map((p: unknown) => isRecord(p) ? `${String(p.name ?? p.id)}:${String(p.status ?? "unknown")}` : "")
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

function chunkText(value: string, size: number): string[] {
  const chunks: string[] = [];
  for (let i = 0; i < value.length; i += size) {
    chunks.push(value.slice(i, i + size));
  }
  return chunks;
}
