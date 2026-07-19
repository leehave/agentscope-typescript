"use client";

import { Bot, ChevronDown, ChevronRight, Terminal, User, Wrench } from "lucide-react";
import { useState } from "react";
import type { AgentMessage, SerializableToolCallBlock, SerializableToolResultBlock } from "@island-agent/shared";

interface ChatMessageProps {
  message: AgentMessage;
}

export function ChatMessage({ message }: ChatMessageProps) {
  const isUser = message.role === "user";
  const isAssistant = message.role === "assistant";

  // 从消息的元数据或内容中解析工具调用和工具结果
  const toolCalls = parseToolCalls(message);
  const toolResults = parseToolResults(message);

  return (
    <div className={`flex gap-3 px-4 py-3 ${isUser ? "flex-row-reverse" : ""}`}>
      <div
        className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full ${
          isUser
            ? "bg-[color:var(--accent)] text-white"
            : "bg-[color:var(--panel-strong)] text-[color:var(--accent)]"
        }`}
      >
        {isUser ? <User className="h-4 w-4" /> : <Bot className="h-4 w-4" />}
      </div>

      <div className={`min-w-0 max-w-[75%] ${isUser ? "text-right" : ""}`}>
        <div className="mb-1 text-xs font-medium text-[color:var(--muted)]">
          {isUser ? "You" : "Assistant"}
        </div>

        <div
          className={`rounded-lg px-4 py-2.5 text-sm leading-relaxed whitespace-pre-wrap break-words ${
            isUser
              ? "bg-[color:var(--accent)] text-white rounded-tr-sm"
              : "bg-[color:var(--panel)] border border-[color:var(--line)] rounded-tl-sm"
          }`}
        >
          {message.content || "(empty)"}
        </div>

        {toolCalls.length > 0 && (
          <div className="mt-2 space-y-1">
            {toolCalls.map((tc) => (
              <ToolCallCard key={tc.id} toolCall={tc} />
            ))}
          </div>
        )}

        {toolResults.length > 0 && (
          <div className="mt-2 space-y-1">
            {toolResults.map((tr) => (
              <ToolResultCard key={tr.id} toolResult={tr} />
            ))}
          </div>
        )}

        <div className="mt-1 text-xs text-[color:var(--muted)]">
          {formatTime(message.createdAt)}
        </div>
      </div>
    </div>
  );
}

function ToolCallCard({ toolCall }: { toolCall: SerializableToolCallBlock }) {
  const [expanded, setExpanded] = useState(false);

  return (
    <div className="rounded-md border border-[color:var(--line)] bg-[color:var(--panel)] text-sm">
      <button
        onClick={() => setExpanded(!expanded)}
        className="flex w-full items-center gap-2 px-3 py-2 text-left hover:bg-[rgba(0,0,0,0.02)]"
      >
        <Wrench className="h-3.5 w-3.5 text-[color:var(--accent)]" />
        <span className="flex-1 font-medium text-[color:var(--foreground)]">
          {toolCall.name}
        </span>
        {expanded ? (
          <ChevronDown className="h-3.5 w-3.5 text-[color:var(--muted)]" />
        ) : (
          <ChevronRight className="h-3.5 w-3.5 text-[color:var(--muted)]" />
        )}
      </button>
      {expanded && (
        <div className="border-t border-[color:var(--line)] px-3 py-2">
          <pre className="text-xs text-[color:var(--muted)] whitespace-pre-wrap break-all font-mono">
            {formatJson(toolCall.input)}
          </pre>
        </div>
      )}
    </div>
  );
}

function ToolResultCard({ toolResult }: { toolResult: SerializableToolResultBlock }) {
  const [expanded, setExpanded] = useState(false);
  const outputText = typeof toolResult.output === "string"
    ? toolResult.output
    : toolResult.output.map((b) => b.text).join("");

  const truncated = outputText.length > 300 ? outputText.slice(0, 300) + "..." : outputText;

  return (
    <div className="rounded-md border border-[color:var(--line)] bg-[color:var(--panel)] text-sm">
      <button
        onClick={() => setExpanded(!expanded)}
        className="flex w-full items-center gap-2 px-3 py-2 text-left hover:bg-[rgba(0,0,0,0.02)]"
      >
        <Terminal className="h-3.5 w-3.5 text-[color:var(--accent-dark)]" />
        <span className="flex-1 font-medium text-[color:var(--foreground)]">
          Result: {toolResult.name}
        </span>
        <span
          className={`rounded px-1.5 py-0.5 text-xs ${
            toolResult.state === "success"
              ? "bg-[rgba(29,118,111,0.1)] text-[color:var(--accent-dark)]"
              : "bg-[rgba(184,66,66,0.1)] text-[color:var(--danger)]"
          }`}
        >
          {toolResult.state}
        </span>
        {expanded ? (
          <ChevronDown className="h-3.5 w-3.5 text-[color:var(--muted)]" />
        ) : (
          <ChevronRight className="h-3.5 w-3.5 text-[color:var(--muted)]" />
        )}
      </button>
      {expanded && (
        <div className="border-t border-[color:var(--line)] px-3 py-2">
          <pre className="text-xs text-[color:var(--muted)] whitespace-pre-wrap break-all font-mono max-h-48 overflow-y-auto">
            {outputText}
          </pre>
        </div>
      )}
    </div>
  );
}

function parseToolCalls(message: AgentMessage): SerializableToolCallBlock[] {
  const calls: SerializableToolCallBlock[] = [];
  if (message.metadata?.toolCalls && Array.isArray(message.metadata.toolCalls)) {
    for (const tc of message.metadata.toolCalls as Array<{ id: string; name: string; input: string }>) {
      calls.push({ type: "tool_call", id: tc.id, name: tc.name, input: tc.input });
    }
  }
  return calls;
}

function parseToolResults(message: AgentMessage): SerializableToolResultBlock[] {
  const results: SerializableToolResultBlock[] = [];
  if (message.role === "tool") {
    results.push({
      type: "tool_result",
      id: message.toolCallId ?? message.id,
      name: message.toolName ?? "tool",
      output: message.content,
      state: "success",
    });
  }
  return results;
}

function formatJson(raw: string): string {
  try {
    return JSON.stringify(JSON.parse(raw), null, 2);
  } catch {
    return raw;
  }
}

function formatTime(iso: string): string {
  return new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}
