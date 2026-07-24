import { Inject, Injectable, Logger } from "@nestjs/common";
import type { AgentMessage as IslandAgentMessage, AgentModelConfig, AgentSession, AgentStreamEvent } from "@island-agent/shared";
import {
  Agent as PiAgent,
  type AgentEvent,
  type AgentTool,
  type ThinkingLevel,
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
  Message,
  TextContent,
  ToolCall,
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
    // Re-read session from DB to ensure latest metadata (e.g. enabledTools)
    const freshSession = await this.sessions.findById(params.session.id);
    const session = freshSession ?? params.session;

    const modelConfig = await this.resolveModel(session.modelId);
    const piModel = this.piProvider.resolveModel(modelConfig);

    if (!piModel) {
      yield* this.localStreamFallback(params, modelConfig, session);
      return;
    }

    const apiKey = await this.resolveApiKey(modelConfig);

    const toolContext: ServerToolContext = {
      userId: params.userId,
      sessionId: session.id,
    };

    const allTools = this.toolRegistry.listServerTools();
    const enabledTools = (session.metadata as Record<string, unknown>)?.enabledTools;
    const toolFilter = Array.isArray(enabledTools) ? new Set(enabledTools as string[]) : null;
    const activeTools = toolFilter ? allTools.filter((t) => toolFilter.has(t.manifest.name)) : allTools;
    this.logger.log(`Tool filter: session.metadata.enabledTools=${JSON.stringify(enabledTools)}, activeTools=[${activeTools.map((t) => t.manifest.name).join(",")}]`);
    const agentTools = activeTools.map(
      (tool) => toAgentTool(tool, () => toolContext),
    );

    const history = await this.buildHistory(session);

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
        systemPrompt: session.systemPrompt,
        model: piModel,
        thinkingLevel: modelConfig.thinkingEnabled ? toThinkingLevel(modelConfig.reasoningEffort) : "off",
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
    const toolCallsAccum: Array<{ id: string; name: string; input: string; result?: string }> = [];

    agent.subscribe(async (event: AgentEvent, signal: AbortSignal) => {
      if (signal.aborted) return;

      switch (event.type) {
        case "message_start": {
          const msg = event.message;
          if (msg.role === "assistant") {
            toolCallsAccum.length = 0;
            const assistant = await this.messages.create({
              sessionId: session.id,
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
            await this.messages.appendContent(currentAssistantId, piEvent.delta);
            pushEvent({ type: "message.delta", messageId: currentAssistantId, delta: piEvent.delta });
          }
          break;
        }

        case "message_end": {
          break;
        }

        case "tool_execution_start": {
          const callId = event.toolCallId || createId("call");
          const input = JSON.stringify(event.args);
          toolCallsAccum.push({ id: callId, name: event.toolName, input });
          if (currentAssistantId) {
            const msg = await this.messages.require(currentAssistantId);
            await this.messages.replaceContent(currentAssistantId, msg.content);
            const updated = await this.messages.require(currentAssistantId);
            (updated.metadata as Record<string, unknown>).toolCalls = [...toolCallsAccum];
          }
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
          const serialized = extractToolText(result);
          await this.messages.create({
            sessionId: session.id,
            role: "tool",
            content: serialized,
            toolName: event.toolName,
            toolCallId: callId,
            metadata: {},
          });
          const tcEntry = toolCallsAccum.find((tc) => tc.id === callId);
          if (tcEntry && currentAssistantId) {
            tcEntry.result = serialized;
            const msg = await this.messages.require(currentAssistantId);
            (msg.metadata as Record<string, unknown>).toolCalls = [...toolCallsAccum];
          }
          pushEvent({
            type: "tool.result",
            callId,
            name: event.toolName,
            result,
          });
          break;
        }

        case "turn_end": {
          break;
        }

        case "agent_end": {
          if (currentAssistantId) {
            const finalMsg = await this.messages.require(currentAssistantId);
            pushEvent({ type: "message.completed", message: finalMsg });
          }
          await this.sessions.touch(session.id);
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
    session: AgentSession,
  ): AsyncGenerator<AgentStreamEvent> {
    const assistant = await this.messages.create({
      sessionId: session.id,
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
      await this.messages.appendContent(assistant.id, token);
      yield { type: "message.delta", messageId: assistant.id, delta: token };
    }

    await this.sessions.touch(session.id);
    const finalMessage = await this.messages.require(assistant.id);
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

  private async buildHistory(session: AgentSession): Promise<Message[]> {
    const history = (await this.messages.listBySession(session.id)).slice(-20);
    const piMessages: Message[] = [];

    // Resolve the session's model to infer provider/api for reconstructed assistant messages
    const modelConfig = await this.resolveModel(session.modelId);
    const piModel = this.piProvider.resolveModel(modelConfig);
    const inferredApi: Api = piModel?.api ?? "openai-completions";
    const inferredProvider: string = modelConfig.provider ?? "openai";
    const inferredModelId: string = modelConfig.model ?? "";

    for (const msg of history) {
      if (msg.role === "user") {
        if (!msg.content) continue;
        piMessages.push({
          role: "user",
          content: msg.content,
          timestamp: Date.parse(msg.createdAt),
        });
      } else if (msg.role === "assistant") {
        if (!msg.content) continue;
        const toolCalls = (msg.metadata as Record<string, unknown>)?.toolCalls as Array<{ id: string; name: string; input: string; result?: string }> | undefined;
        const content: (TextContent | ToolCall)[] = [{ type: "text" as const, text: msg.content }];
        if (Array.isArray(toolCalls)) {
          for (const tc of toolCalls) {
            let args: Record<string, unknown>;
            try { args = JSON.parse(tc.input); } catch { args = {}; }
            content.push({ type: "toolCall" as const, id: tc.id, name: tc.name, arguments: args });
          }
        }
        piMessages.push({
          role: "assistant",
          content,
          api: inferredApi,
          provider: inferredProvider,
          model: inferredModelId,
          usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
          stopReason: "stop",
          timestamp: Date.parse(msg.createdAt),
        });
      } else if (msg.role === "tool") {
        const toolCallId = msg.toolCallId ?? createId("call");
        piMessages.push({
          role: "toolResult",
          toolCallId,
          toolName: msg.toolName ?? "unknown",
          content: [{ type: "text" as const, text: msg.content }],
          isError: false,
          timestamp: Date.parse(msg.createdAt),
        });
      }
    }

    return piMessages;
  }

  private async resolveApiKey(modelConfig: AgentModelConfig): Promise<string | undefined> {
    const cred = await this.piProvider.getCredential(modelConfig.provider);
    return cred?.key;
  }
}

function extractToolText(result: unknown): string {
  if (typeof result === "string") return result;
  if (isAgentToolResult(result)) {
    const texts = result.content
      .filter((c: any) => c.type === "text")
      .map((c: any) => c.text);
    if (texts.length > 0) return texts.join("\n");
  }
  return JSON.stringify(result, null, 2);
}

function isAgentToolResult(value: unknown): value is { content: Array<{ type: string; text?: string }> } {
  return typeof value === "object" && value !== null && "content" in value && Array.isArray((value as Record<string, unknown>).content);
}

const VALID_THINKING_LEVELS = new Set<string>(["off", "minimal", "low", "medium", "high", "xhigh", "max"]);

function toThinkingLevel(value: string | undefined): ThinkingLevel {
  if (value && VALID_THINKING_LEVELS.has(value)) return value as ThinkingLevel;
  return "medium";
}

function chunkText(value: string, size: number): string[] {
  const chunks: string[] = [];
  for (let i = 0; i < value.length; i += size) {
    chunks.push(value.slice(i, i + size));
  }
  return chunks;
}
