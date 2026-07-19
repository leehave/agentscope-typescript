"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Loader2, Settings } from "lucide-react";
import Link from "next/link";
import type { AgentMessage, AgentSession, AgentStreamEvent } from "@island-agent/shared";
import { listMessages, listSessions, streamChat, stopAgentStream, getAgentStreamStatus } from "@/lib/api";
import { SessionList } from "./session-list";
import { ChatMessage } from "./chat-message";
import { ChatInput } from "./chat-input";
import { AgentConfigPanel } from "./agent-config-panel";

interface StreamingState {
  replyId: string;
  textBlockId: string;
  streamingText: string;
  toolCalls: Map<string, { name: string; input: string; resultStarted: boolean; resultText: string }>;
}

export function ChatLayout() {
  const [sessions, setSessions] = useState<AgentSession[]>([]);
  const [activeSession, setActiveSession] = useState<AgentSession | null>(null);
  const [messages, setMessages] = useState<AgentMessage[]>([]);
  const [isStreaming, setIsStreaming] = useState(false);
  const [streamingState, setStreamingState] = useState<StreamingState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [messagesLoading, setMessagesLoading] = useState(false);

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const abortRef = useRef<AbortController | null>(null);

  // 有新消息时自动滚动到底部
  const scrollToBottom = useCallback(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, []);

  useEffect(() => {
    scrollToBottom();
  }, [messages, streamingState?.streamingText, scrollToBottom]);

  // 组件挂载时加载会话列表
  useEffect(() => {
    listSessions()
      .then((result) => {
        setSessions(result.items);
        if (result.items.length > 0 && !activeSession) {
          handleSelectSession(result.items[0]!);
        }
      })
      .catch(() => {});
  }, []);

  // 当会话切换时加载对应的消息列表
  async function loadSessionMessages(sessionId: string) {
    setMessagesLoading(true);
    try {
      const result = await listMessages(sessionId);
      setMessages(result.items);
    } catch {
      // 忽略消息列表加载错误
    } finally {
      setMessagesLoading(false);
    }
  }

  async function handleSelectSession(session: AgentSession) {
    setActiveSession(session);
    setError(null);
    await loadSessionMessages(session.id);

    // 检查该会话是否已经在其他标签页/窗口中运行
    try {
      const status = await getAgentStreamStatus(session.id);
      if (status.isRunning) {
        setError("This session is currently running in another tab/window.");
      }
    } catch {
      // 忽略状态查询错误
    }
  }

  function handleNewSession() {
    setActiveSession(null);
    setMessages([]);
    setError(null);
    setStreamingState(null);
  }

  // 刷新会话列表以获取最新数据
  useEffect(() => {
    if (!activeSession) return;
    listSessions()
      .then((result) => setSessions(result.items))
      .catch(() => {});
  }, [activeSession?.id]);

  async function handleSend(content: string, attachments?: File[]) {
    setError(null);
    const abortController = new AbortController();
    abortRef.current = abortController;

    // 立即将用户消息添加到界面显示
    const userMsg: AgentMessage = {
      id: `temp-${Date.now()}`,
      sessionId: activeSession?.id ?? "",
      role: "user",
      content,
      metadata: {},
      createdAt: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, userMsg]);

    setIsStreaming(true);
    setStreamingState(null);

    let currentSession = activeSession;
    try {
      for await (const event of streamChat({
        content,
        sessionId: activeSession?.id,
        abortSignal: abortController.signal,
      })) {
        // 处理会话事件（新建或更新）
        if (event.type === "session") {
          currentSession = event.session;
          setActiveSession(event.session);
          setSessions((prev) => {
            const exists = prev.find((s) => s.id === event.session.id);
            if (exists) {
              return prev.map((s) => s.id === event.session.id ? event.session : s);
            }
            return [event.session, ...prev];
          });
        }

        // 处理流式文本生成事件
        if (event.type === "text_block.start") {
          setStreamingState((prev) => ({
            replyId: event.replyId,
            textBlockId: event.blockId,
            streamingText: "",
            toolCalls: prev?.toolCalls ?? new Map(),
          }));
        }

        if (event.type === "text_block.delta") {
          setStreamingState((prev) => prev ? {
            ...prev,
            streamingText: prev.streamingText + event.delta,
          } : prev);
        }

        if (event.type === "text_block.end") {
          // 文本块生成完成
        }

        // 处理工具调用事件
        if (event.type === "tool_call.start") {
          setStreamingState((prev) => {
            const toolCalls = prev?.toolCalls ?? new Map();
            toolCalls.set(event.toolCallId, {
              name: event.toolCallName,
              input: "",
              resultStarted: false,
              resultText: "",
            });
            return prev ? { ...prev, toolCalls: new Map(toolCalls) } : {
              replyId: "",
              textBlockId: "",
              streamingText: "",
              toolCalls: new Map(toolCalls),
            };
          });
        }

        if (event.type === "tool_call.delta") {
          setStreamingState((prev) => {
            if (!prev) return prev;
            const toolCalls = new Map(prev.toolCalls);
            const existing = toolCalls.get(event.toolCallId);
            if (existing) {
              existing.input += event.delta;
              toolCalls.set(event.toolCallId, existing);
            }
            return { ...prev, toolCalls };
          });
        }

        if (event.type === "tool_result.start") {
          setStreamingState((prev) => {
            if (!prev) return prev;
            const toolCalls = new Map(prev.toolCalls);
            const existing = toolCalls.get(event.toolCallId);
            if (existing) {
              existing.resultStarted = true;
              toolCalls.set(event.toolCallId, existing);
            }
            return { ...prev, toolCalls };
          });
        }

        if (event.type === "tool_result.delta") {
          setStreamingState((prev) => {
            if (!prev) return prev;
            const toolCalls = new Map(prev.toolCalls);
            const existing = toolCalls.get(event.toolCallId);
            if (existing) {
              existing.resultText += event.delta;
              toolCalls.set(event.toolCallId, existing);
            }
            return { ...prev, toolCalls };
          });
        }

        // 处理消息完成事件：将完整消息添加到消息列表
        if (event.type === "message.completed") {
          setMessages((prev) => [...prev, event.message]);
          setStreamingState(null);
        }

        // 处理流式通信中的错误事件
        if (event.type === "error") {
          setError(event.message);
        }
      }
    } catch (err: unknown) {
      if (err instanceof DOMException && err.name === "AbortError") {
        // 用户主动停止，不需要作为错误处理
      } else {
        setError(err instanceof Error ? err.message : "Stream failed");
      }
    } finally {
      setIsStreaming(false);
      setStreamingState(null);
      abortRef.current = null;

      // 从服务器重新加载消息列表以获取实际保存的完整消息数据
      if (currentSession) {
        await loadSessionMessages(currentSession.id);
      }
    }
  }

  function handleStop() {
    if (abortRef.current) {
      abortRef.current.abort();
    }
    if (activeSession) {
      stopAgentStream(activeSession.id).catch(() => {});
    }
  }

  return (
    <div className="flex h-screen bg-[color:var(--background)]">
      {/* 左侧边栏：会话列表 */}
      <div className="w-[260px] shrink-0 border-r border-[color:var(--line)] flex flex-col">
        <div className="px-4 py-3 border-b border-[color:var(--line)] flex items-center justify-between">
          <div>
            <div className="text-[11px] uppercase tracking-[0.18em] text-[color:var(--muted)]">
              Island Agent
            </div>
            <h1 className="mt-1 text-lg font-semibold tracking-normal">Chat</h1>
          </div>
          <Link
            href="/settings/models"
            className="rounded-md p-1.5 text-[color:var(--muted)] hover:bg-[color:var(--panel-strong)] hover:text-[color:var(--foreground)] transition-colors"
            title="Settings"
          >
            <Settings className="h-4 w-4" />
          </Link>
        </div>
        <div className="flex-1 overflow-hidden">
          <SessionList
            activeSessionId={activeSession?.id ?? null}
            onSelect={handleSelectSession}
            onNew={handleNewSession}
          />
        </div>
      </div>

      {/* 中间区域：聊天面板 */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* 头部信息 */}
        <div className="border-b border-[color:var(--line)] px-6 py-3">
          <div className="text-sm font-medium truncate">
            {activeSession ? activeSession.title : "New Session"}
          </div>
          <div className="text-xs text-[color:var(--muted)]">
            {activeSession
              ? `${activeSession.modelId} · Created ${new Date(activeSession.createdAt).toLocaleDateString()}`
              : "Start a conversation"}
          </div>
        </div>

        {/* 消息列表 */}
        <div className="flex-1 overflow-y-auto">
          {messagesLoading ? (
            <div className="flex items-center justify-center py-20">
              <Loader2 className="h-6 w-6 animate-spin text-[color:var(--muted)]" />
            </div>
          ) : messages.length === 0 && !isStreaming ? (
            <div className="flex flex-col items-center justify-center py-20 px-6 text-center">
              <div className="mb-4 rounded-full bg-[color:var(--panel-strong)] p-4">
                <svg className="h-8 w-8 text-[color:var(--accent)]" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M8 10h.01M12 10h.01M16 10h.01M9 16H5a2 2 0 01-2-2V6a2 2 0 012-2h14a2 2 0 012 2v8a2 2 0 01-2 2h-5l-5 5v-5z" />
                </svg>
              </div>
              <h3 className="text-lg font-semibold text-[color:var(--foreground)]">
                {activeSession ? "Start a conversation" : "Welcome to Island Agent"}
              </h3>
              <p className="mt-2 text-sm text-[color:var(--muted)] max-w-md">
                {activeSession
                  ? "Send a message to begin. The agent can use tools, search code, and more."
                  : "Select a session from the sidebar or create a new one to get started."}
              </p>
            </div>
          ) : (
            <>
              {messages.map((msg) => (
                <ChatMessage key={msg.id} message={msg} />
              ))}

              {/* 流式消息 */}
              {isStreaming && streamingState && (
                <div className="flex gap-3 px-4 py-3">
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[color:var(--panel-strong)] text-[color:var(--accent)]">
                    <Loader2 className="h-4 w-4 animate-spin" />
                  </div>
                  <div className="min-w-0 max-w-[75%]">
                    <div className="mb-1 text-xs font-medium text-[color:var(--muted)]">
                      Assistant
                    </div>
                    <div className="rounded-lg rounded-tl-sm border border-[color:var(--line)] bg-[color:var(--panel)] px-4 py-2.5 text-sm leading-relaxed whitespace-pre-wrap break-words">
                      {streamingState.streamingText || (
                        <span className="inline-flex items-center gap-1.5 text-[color:var(--muted)]">
                          <span className="h-2 w-2 animate-pulse rounded-full bg-[color:var(--accent)]" />
                          Thinking...
                        </span>
                      )}
                      {streamingState.streamingText && (
                        <span className="inline-block w-0.5 h-4 ml-0.5 bg-[color:var(--accent)] animate-pulse align-text-bottom" />
                      )}
                    </div>

                    {/* 流式工具调用 */}
                    {streamingState.toolCalls.size > 0 && (
                      <div className="mt-2 space-y-1">
                        {Array.from(streamingState.toolCalls.entries()).map(([id, tc]) => (
                          <div key={id}>
                            <div className="rounded-md border border-[color:var(--line)] bg-[color:var(--panel)] px-3 py-2 text-sm">
                              <div className="flex items-center gap-2">
                                <Loader2 className="h-3.5 w-3.5 animate-spin text-[color:var(--accent)]" />
                                <span className="font-medium">{tc.name}</span>
                              </div>
                              {tc.input && (
                                <pre className="mt-1 text-xs text-[color:var(--muted)] whitespace-pre-wrap break-all font-mono">
                                  {formatToolInput(tc.input)}
                                </pre>
                              )}
                            </div>
                            {tc.resultStarted && (
                              <div className="mt-1 ml-2 pl-3 border-l-2 border-[color:var(--accent)]">
                                <pre className="text-xs text-[color:var(--muted)] whitespace-pre-wrap break-all font-mono max-h-32 overflow-y-auto">
                                  {tc.resultText || "Loading..."}
                                </pre>
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* 错误消息 */}
              {error && (
                <div className="mx-4 my-3 rounded-md border border-[rgba(184,66,66,0.28)] bg-[rgba(184,66,66,0.07)] px-4 py-3 text-sm text-[color:var(--danger)]">
                  {error}
                </div>
              )}

              <div ref={messagesEndRef} />
            </>
          )}
        </div>

        {/* 输入区域 */}
        <ChatInput
          onSend={(content, attachments) => void handleSend(content, attachments)}
          onStop={handleStop}
          isStreaming={isStreaming}
          disabled={false}
        />
      </div>

      {/* 右侧边栏：配置面板 */}
      <div className="w-[300px] shrink-0 border-l border-[color:var(--line)] flex flex-col">
        <AgentConfigPanel
          session={activeSession}
          onSessionUpdated={(session) => {
            setActiveSession(session);
            setSessions((prev) => prev.map((s) => s.id === session.id ? session : s));
          }}
        />
      </div>
    </div>
  );
}

function formatToolInput(raw: string): string {
  try {
    return JSON.stringify(JSON.parse(raw), null, 2);
  } catch {
    return raw;
  }
}
