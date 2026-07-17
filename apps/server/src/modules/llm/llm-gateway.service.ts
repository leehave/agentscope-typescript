import { Injectable, Logger } from "@nestjs/common";
import { createId } from "../../common/utils/id.js";
import type { LlmStreamChunk, LlmStreamRequest } from "./llm.types.js";

const TOOL_PATTERN = /\[\[tool:([a-zA-Z0-9_-]+)\s+(\{.*?\})\]\]/s;

@Injectable()
export class LlmGatewayService {
  private readonly logger = new Logger(LlmGatewayService.name);

  async *stream(request: LlmStreamRequest): AsyncGenerator<LlmStreamChunk> {
    if (request.model.provider === "openai-compatible") {
      const apiKey = request.model.apiKeyEnv ? process.env[request.model.apiKeyEnv] : process.env.OPENAI_API_KEY;
      if (apiKey && request.model.baseUrl) {
        yield* this.openAiCompatibleStream(request, apiKey);
        return;
      }
      this.logger.warn(`Model ${request.model.id} is missing API credentials; falling back to local mode.`);
    }

    yield* this.localStream(request);
  }

  private async *localStream(request: LlmStreamRequest): AsyncGenerator<LlmStreamChunk> {
    const lastMessage = [...request.messages].reverse()[0];
    if (lastMessage?.role === "tool") {
      const answer = `工具结果已返回：\n\n${lastMessage.content}`;
      for (const token of chunkText(answer, 18)) {
        request.abortSignal?.throwIfAborted();
        yield { type: "text", delta: token };
        await sleep(10);
      }
      yield { type: "done" };
      return;
    }

    const lastUser = [...request.messages].reverse().find((message) => message.role === "user");
    const content = lastUser?.content.trim() || "";
    const lowered = content.toLowerCase();

    if (lowered.includes("time") || content.includes("时间")) {
      yield {
        type: "tool_call",
        call: {
          id: createId("call"),
          name: "clock_now",
          arguments: {},
        },
      };
      yield { type: "done" };
      return;
    }

    if (lowered.includes("plugin") || content.includes("插件")) {
      yield {
        type: "tool_call",
        call: {
          id: createId("call"),
          name: "inspect_plugins",
          arguments: {},
        },
      };
      yield { type: "done" };
      return;
    }

    const answer = [
      "我已经收到你的请求。",
      "当前运行在本地确定性模型上；配置 `OPENAI_API_KEY` 后会自动切到 OpenAI-compatible 流式模型。",
      `你刚才说：${content || "（空消息）"}`,
    ].join("\n\n");

    for (const token of chunkText(answer, 18)) {
      request.abortSignal?.throwIfAborted();
      yield { type: "text", delta: token };
      await sleep(10);
    }
    yield { type: "done" };
  }

  private async *openAiCompatibleStream(
    request: LlmStreamRequest,
    apiKey: string,
  ): AsyncGenerator<LlmStreamChunk> {
    const body = {
      model: request.model.model,
      temperature: request.model.temperature,
      max_tokens: request.model.maxTokens,
      stream: true,
      messages: request.messages.map((message) => ({
        role: message.role === "tool" ? "tool" : message.role,
        content: message.content,
        ...(message.name && message.role === "tool" ? { name: message.name } : {}),
        ...(message.toolCallId && message.role === "tool" ? { tool_call_id: message.toolCallId } : {}),
      })),
      tools: request.tools.map((tool) => ({
        type: "function",
        function: {
          name: tool.name,
          description: tool.description,
          parameters: {
            type: "object",
            properties: Object.fromEntries(
              Object.entries(tool.parameters).map(([name, schema]) => [
                name,
                {
                  type: schema.type,
                  description: schema.description,
                  ...(schema.enum ? { enum: schema.enum } : {}),
                },
              ]),
            ),
            required: Object.entries(tool.parameters)
              .filter(([, schema]) => schema.required)
              .map(([name]) => name),
          },
        },
      })),
    };

    const response = await fetch(`${request.model.baseUrl!.replace(/\/$/, "")}/chat/completions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
      ...(request.abortSignal ? { signal: request.abortSignal } : {}),
    });

    if (!response.ok || !response.body) {
      const details = await response.text().catch(() => "");
      throw new Error(`LLM request failed: ${response.status} ${details}`);
    }

    const decoder = new TextDecoder();
    const toolBuffers = new Map<number, { id: string; name: string; args: string }>();
    let buffer = "";

    for await (const rawChunk of response.body as unknown as AsyncIterable<Uint8Array>) {
      buffer += decoder.decode(rawChunk, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith("data:")) continue;
        const data = trimmed.slice(5).trim();
        if (data === "[DONE]") {
          for (const call of flushToolBuffers(toolBuffers)) {
            yield { type: "tool_call", call };
          }
          yield { type: "done" };
          return;
        }

        const parsed = JSON.parse(data) as OpenAiStreamPayload;
        const delta = parsed.choices?.[0]?.delta;
        const text = delta?.content;
        if (text) {
          yield { type: "text", delta: text };
        }

        for (const toolCall of delta?.tool_calls ?? []) {
          const index = toolCall.index ?? 0;
          const existing = toolBuffers.get(index) ?? { id: createId("call"), name: "", args: "" };
          toolBuffers.set(index, {
            id: toolCall.id ?? existing.id,
            name: toolCall.function?.name ?? existing.name,
            args: existing.args + (toolCall.function?.arguments ?? ""),
          });
        }
      }
    }

    for (const call of flushToolBuffers(toolBuffers)) {
      yield { type: "tool_call", call };
    }
    yield { type: "done" };
  }
}

interface OpenAiStreamPayload {
  choices?: Array<{
    delta?: {
      content?: string;
      tool_calls?: Array<{
        index?: number;
        id?: string;
        function?: {
          name?: string;
          arguments?: string;
        };
      }>;
    };
  }>;
}

function flushToolBuffers(toolBuffers: Map<number, { id: string; name: string; args: string }>) {
  return Array.from(toolBuffers.values())
    .filter((entry) => entry.name)
    .map((entry) => ({
      id: entry.id,
      name: entry.name,
      arguments: parseArgs(entry.args),
    }));
}

function parseArgs(raw: string): Record<string, unknown> {
  if (!raw.trim()) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {};
  } catch {
    const match = TOOL_PATTERN.exec(raw);
    if (!match?.[2]) return {};
    return JSON.parse(match[2]) as Record<string, unknown>;
  }
}

function chunkText(value: string, size: number): string[] {
  const chunks: string[] = [];
  for (let index = 0; index < value.length; index += size) {
    chunks.push(value.slice(index, index + size));
  }
  return chunks;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
