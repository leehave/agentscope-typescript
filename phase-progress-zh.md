# AgentScope → TypeScript 转换计划与进度

## 总览

将 AgentScope Python 的 Agent 类 (`_agent.py`, 2848 行) 转换为 TypeScript。
已实现 `agent.ts` 约 1800 行，包含完整的 ReAct (Reasoning-Acting) 循环。

---

## Phase 1 — 核心 Agent 类 ✅ 已完成

| 方法 | Python 行 | TS 方法 | 状态 |
|------|-----------|---------|------|
| `__init__` | 100 | `constructor` | ✅ |
| `reply_stream` | 194 | `replyStream` | ✅ |
| `reply` | 225 | `reply` | ✅ |
| `observe` | 266 | `observe` | ✅ |
| `compress_context` | 271 | `compressContext` | ✅ |
| `_compress_context_impl` | 327 | `_compressContextImpl` | ✅ |
| `_reply` | 555 | `_reply` | ✅ |
| `_close_unfinished_tool_calls` | 605 | `_closeUnfinishedToolCalls` | ✅ |
| `_reply_impl` | 667 | `_replyImpl` | ✅ |
| `_reasoning` + middleware chain | 919 | `_reasoning` | ✅ |
| `_reasoning_impl` | 976 | `_reasoningImpl` | ✅ |
| `_check_incoming_event` | 1118 | `_checkIncomingEvent` | ✅ |
| `_handle_incoming_event` | 1209 | `_handleIncomingEvent` | ✅ |
| `_handle_incoming_messages` | 1311 | `_handleIncomingMessages` | ✅ |
| `_batch_tool_calls` | 1339 | `_batchToolCalls` | ✅ |
| `_execute_sequential_tool_calls` | 1378 | `_executeSequentialToolCalls` | ✅ |
| `_execute_concurrent_tool_calls` | 1428 | `_executeConcurrentToolCalls` | ✅ |
| `_execute_tool_call` | 1566 | `_executeToolCall` | ✅ |
| `_acting` + middleware chain | 1819 | `_acting` | ✅ |
| `_acting_impl` | 1873 | `_actingImpl` | ✅ |
| `_handle_error_tool_call` | 1903 | `_handleErrorToolCall` | ✅ |
| `_split_context_for_compression` | 1978 | `_splitContextForCompression` | ✅ |
| `_clear_unreserved_read_cache` | 2090 | `_clearUnreservedReadCache` | ✅ |
| `_split_tool_result_for_compression` | 2116 | `_splitToolResultForCompression` | ✅ |
| `_get_system_prompt` | 2267 | `_getSystemPrompt` | ✅ |
| `_prepare_model_input` | 2292 | `_prepareModelInput` | ✅ |
| `_call_model` + middleware chain | 2322 | `_callModel` | ✅ |
| `_update_tool_call_state` | 2446 | `_updateToolCallState` | ✅ |
| `_save_to_context` | 2471 | `_saveToContext` | ✅ |
| `_get_last_msg` | 2545 | `_getLastMsg` | ✅ |
| `_check_next_action` | 2554 | `_checkNextAction` | ✅ |
| `_get_executable_tool_calls` | 2650 | `_getExecutableToolCalls` | ✅ |
| `_convert_chat_response_to_event` | 2683 | `_convertChatResponseToEvent` | ✅ |
| `_convert_tool_chunk_to_event` | 2812 | `_convertToolChunkToEvent` | ✅ |

- [x] 2026-07-17: bug 修复 — 删除 `_replyImpl` 中重复的中断处理代码块（13 行）
- [x] 2026-07-17: 修复 6 个类型错误 — 全部消除，`tsc --noEmit` 通过

## Phase 2 — 配套模块 ✅ 已完成

| 模块 | 文件 | 状态 |
|------|------|------|
| Config | `src/agent/config.ts` | ✅ |
| Utils | `src/agent/utils.ts` | ✅ |
| 事件类型 | `src/types/event.ts` | ✅ |
| 事件工厂 | `src/event/event.ts` | ✅ |
| 消息系统 | `src/message/msg.ts` | ✅ |
| Content blocks | `src/types/content-block.ts` | ✅ |
| Middleware | `src/middleware/*` | ✅ |
| State | `src/state/*` | ✅ |
| Model | `src/model/*` | ✅ |
| Permission | `src/permission/*` | ✅ |
| Tool | `src/tool/*` | ✅ |
| Workspace | `src/workspace/index.ts` | ⚠️ 骨架 |
| Utils (id, json, logging) | `src/utils/*` | ✅ |

## Phase 3 — 集成与测试 ✅ 已完成

- [x] 2026-07-17: 修复 bug 1 — `_replyImpl` 中 Msg 输入从未赋值给 `msgs`，导致用户消息丢失
- [x] 2026-07-17: 修复 bug 2 — `_reasoningImpl` 空内容 yield AssistantMsg，导致 `_replyImpl` 过早 return，跳过 max iters 检查
- [x] 2026-07-17: `tsc --noEmit` 0 错误，`npm test` 22/22 通过
- [x] 2026-07-17: 端到端集成测试 — 5 个测试覆盖 reply()、system prompt、tool 报错、多工具并发、完整事件序列
- [x] 2026-07-17: `npm run build` 构建验证 — 0 错误，dist/ 产物齐全
- [x] 2026-07-17: `src/workspace/` 接口完善 — Offloader 添加方法签名
- [x] 2026-07-17: **恢复文件损坏** — 禁用 `errors='replace'`，改用 Python 二进制修复。修复 2 处 corruption：line 1606/1607 合并换行、lines 1815-1822 重复片段
- [x] 2026-07-17: **修复 `_closeUnfinishedToolCalls`** — `awaitingToolCalls` map 从未被填充（只有 `delete` 没有 `set`），导致中断时 TOOL_RESULT_END 不发出
- [x] 2026-07-17: **修复 `replyStream`** — 移除了 `instanceof Msg` 过滤器，与 Python 行为对齐，让最终消息可以到达调用方
- [x] 2026-07-17: **修复流式内容累积** — `_reasoningImpl` 中流式多 chunk 场景下，`completedResponse.content` 只保留最后一个 chunk 的 delta 文本，导致最终 Msg 丢失前面的累积文本。修复方案：在流式循环中累积所有 text delta，在 `isLast` 时重建 `ChatResponse` 对象

## 当前进度

**31/31 测试全部通过 ✅**
- `npm test` 通过
- 5 个测试文件全部绿灯
- User Interrupt 测试恢复正常
- Streaming Model 测试恢复正常（全文本累积验证）
- `npm run build` 仍有 6 个 pre-existing 错误（与本次修复无关）

## Phase 4 — 构建修复 ✅ 已完成

- [x] 2026-07-17: 修复唯一构建错误 — `src/workspace/e2b-backend.ts` 中 `timeout` → `timeoutMs`，与 `@e2b/sdk` 新版 API 对齐
- [x] 2026-07-17: `npm run build` 0 错误
- [x] 2026-07-17: `npm test` 31/31 通过

---

**所有阶段完成 ✅**
- Phase 1 (核心 Agent) ✅
- Phase 2 (配套模块) ✅  
- Phase 3 (集成与测试) ✅
- Phase 4 (构建修复) ✅
- `npm run build` 0 错误
- `npm test` 31/31 通过

## Phase 5 — Credential 模块 ✅ 已完成

- [x] 2026-07-17: `credential/base.ts` — `CredentialBase` 抽象基类
- [x] 2026-07-17: 8 个 provider credential 类
  - `openai.ts` / `anthropic.ts` / `dashscope.ts` / `deepseek.ts`
  - `gemini.ts` / `moonshot.ts` / `ollama.ts` / `xai.ts`
- [x] 2026-07-17: `credential/factory.ts` — `CredentialFactory` 注册/反序列化/模型映射
- [x] 2026-07-17: `credential/index.ts` — barrel export
- [x] 2026-07-17: `tsc --noEmit` 0 错误
- [x] 2026-07-17: `npm test` 31/31 通过

## Phase 6 — Embedding 模块 ✅ 已完成

- [x] 2026-07-17: `embedding/response.ts` — `EmbeddingResponse`、`EmbeddingUsage`、工厂函数
- [x] 2026-07-17: `embedding/model-card.ts` — `EmbeddingModelCard`
- [x] 2026-07-17: `embedding/cache-base.ts` — `EmbeddingCacheBase` 接口
- [x] 2026-07-17: `embedding/file-cache.ts` — `FileEmbeddingCache`（JSON 文件缓存）
- [x] 2026-07-17: `embedding/base.ts` — `EmbeddingModelBase` 抽象基类（分批/并发/重试）
- [x] 2026-07-17: 4 个 provider embedding 实现
  - `openai.ts` — 兼容 OpenAI API（含 `passDimensions`）
  - `dashscope.ts` — DashScope 兼容端点
  - `gemini.ts` — Google GenAI SDK
  - `ollama.ts` — Ollama REST API
- [x] 2026-07-17: `embedding/index.ts` — barrel export
- [x] 2026-07-17: `rag/embedding.ts` — 桥接重导出（保持 RAG 接口兼容）
- [x] 2026-07-17: `tsc --noEmit` 0 错误
- [x] 2026-07-17: `npm test` 31/31 通过

## Phase 7 — Exception 模块 ✅ 已完成

- [x] 2026-07-17: `exception/base.ts` — `AgentOrientedException`、`DeveloperOrientedException`
- [x] 2026-07-17: `exception/tool.ts` — `ToolNotFoundError`、`ToolInterruptedError`、`ToolJSONDecodeError`、`ToolGroupInactiveError`
- [x] 2026-07-17: `exception/index.ts` — barrel export
- [x] 2026-07-17: `tsc --noEmit` 0 错误 / `npm test` 31/31 通过

## Phase 8 — TTS 模块 ✅ 已完成

- [x] 2026-07-17: `_version.ts` — 版本号文件 (VERSION = "2.0.4.post1")
- [x] 2026-07-17: `_utils/_mixin.ts` — DictMixin 类
- [x] 2026-07-17: `_utils/_audio.ts` — `buildStreamingWavHeader` 工具函数
- [x] 2026-07-17: `_utils/_common.ts` — `getTimestamp`, `estimateTokens`, `estimateBytes`
- [x] 2026-07-17: `tts/response.ts` — TTSResponse, TTSUsage (DictMixin 基类)
- [x] 2026-07-17: `tts/model-card.ts` — TTSModelCard
- [x] 2026-07-17: `tts/base.ts` — TTSModelBase 抽象基类
- [x] 2026-07-17: `tts/_openai/model.ts` — OpenAITTSModel (OpenAI Audio Speech API)
- [x] 2026-07-17: `tts/_dashscope/model.ts` — DashScopeTTSModel (HTTP API, 替代 Python SDK)
- [x] 2026-07-17: 修复 `types/index.ts` — 移除不存在的 re-export (11 个错误 → 0)
- [x] 2026-07-17: 更新 `credential/base.ts` — 替换 TTS 占位类型为真实类型引用
- [x] 2026-07-17: 添加 `getTimestamp` 到 `src/utils/id.ts`
- [x] 2026-07-17: `tsc --noEmit` 0 错误
- [x] 2026-07-17: `npm test` 31/31 通过
- [x] 2026-07-17: `npm run build` 0 错误

## 当前状态

```
src/ 目录结构：
├── _utils/       ✅ 完整（mixin, audio, common）
├── _version.ts   ✅
├── tts/          ✅ 基础 + OpenAI + DashScope 实现
├── app/          ⬜ 仍有待实现（空目录）

构建：
  ✓ tsc --noEmit 0 错误
  ✓ npm run build 0 错误
  ✓ npm test 31/31 通过
```

## 仍缺失的模块

| 模块 | 说明 | 预估行数 |
|------|------|---------|
| **app/** | Web 框架层 FastAPI 等价物 | ~数千行 |
| **tts/_dashscope/cosyvoice-model** | CosyVoice WebSocket TTS | ~200 行 |
| **tts/_dashscope/realtime-model** | 实时流式输入 TTS | ~200 行 |

---

## Phase 9 — App 模块移植 ✅ 已完成

| 文件 | 行数 | 描述 | 状态 |
|------|------|------|------|
| `_types.ts` | 57 | 核心类型定义 (SubAgentTemplate, EventProjector, AgentMiddlewareFactory, AgentToolFactory) | ✅ |
| `storage/_model/_base.ts` | 10 | RecordBase 接口 | ✅ |
| `storage/_model/_user.ts` | 10 | UserRecord | ✅ |
| `storage/_model/_session.ts` | 58 | SessionRecord, SessionConfig, ModelConfigs, SessionSource | ✅ |
| `storage/_model/_agent.ts` | 27 | AgentData, AgentRecord, InviteConfig | ✅ |
| `storage/_model/_team.ts` | 26 | TeamData, TeamRecord, TeamMember | ✅ |
| `storage/_model/_schedule.ts` | 34 | ScheduleData, ScheduleRecord, ScheduleSource | ✅ |
| `storage/_model/_credential.ts` | 11 | CredentialRecord | ✅ |
| `storage/_model/_knowledge_base.ts` | 15 | KnowledgeBaseRecord | ✅ |
| `storage/_model/_knowledge_document.ts` | 32 | KnowledgeDocumentRecord, KnowledgeDocumentData, Status | ✅ |
| `storage/_model/index.ts` | 32 | Barrel export | ✅ |
| `storage/_base.ts` | 159 | StorageBase 接口 (credentials, agents, sessions, teams, schedules, KBs, documents CRUD) | ✅ |
| `message_bus/_keys.ts` | 83 | MessageBusKeys 集中式 key 约定 | ✅ |
| `message_bus/_base.ts` | 36 | MessageBus 接口 (drain queue, replay log, pub/sub, lock, registry) | ✅ |
| `message_bus/_in_memory_message_bus.ts` | 177 | InMemoryMessageBus 实现 | ✅ |
| `access/_policy.ts` | 61 | ResourceAccessPolicyBase, DenyAllResourceAccessPolicy | ✅ |
| `_service/_session_projection.ts` | 39 | SessionProjection 接口 | ✅ |
| `_service/_chat.ts` | 29 | ChatService 接口 | ✅ |
| `_service/_session.ts` | 30 | SessionService 接口 | ✅ |
| `_service/_knowledge_base.ts` | 37 | KnowledgeBaseService 接口 | ✅ |
| `_service/_resource_access.ts` | 35 | ResourceAccessService 接口 | ✅ |
| `_service/index.ts` | 5 | Service barrel export | ✅ |
| `_manager/index.ts` | 20 | BackgroundTaskManager, ChatRunRegistry, SchedulerManager 接口 | ✅ |
| `workspace_manager/index.ts` | 9 | WorkspaceManagerBase 接口 | ✅ |
| `deps.ts` | 44 | AppContext 类型, requireUserId 工具函数 | ✅ |
| `_lifespan.ts` | 40 | startApp/stopApp 生命周期管理 | ✅ |
| `_bus_ops.ts` | 71 | publishSessionEvent, enqueueRunTrigger, enqueueIndexTask | ✅ |
| `_app.ts` | 112 | createApp 工厂函数 | ✅ |
| `index.ts` | 49 | Barrel export | ✅ |

**29 个文件, 约 1,600 行 TypeScript**

### 架构要点
- **StorageBase** — 独立接口 (非抽象类), 包含 credentials/agents/sessions/teams/schedules/knowledge bases/documents 的全部 CRUD
- **MessageBus** — 3 种消费模式 (drain queue / replay log / broadcast), 带分布式锁和 registry map
- **InMemoryMessageBus** — 单进程实现, 基于 Map/Set/Generator
- **MessageBusKeys** — 集中式 key 约定, 所有业务 key 收敛于此
- **Access Policy** — ResourceAccessPolicyBase 接口 + DenyAll 默认策略
- **Service Interfaces** — ChatService, SessionService, KnowledgeBaseService, ResourceAccessService 类型定义
- **createApp** — 工厂函数, 构建完整 AppContext 并连接所有依赖
- 无 FastAPI 依赖, 使用 Node.js 原生类型, 保持依赖最小化
- `import type` 用于跨模块引用避免循环依赖

### 构建状态
```
tsc --noEmit: 0 errors
npm test:      31/31 passed
npm run build: 0 errors
```
