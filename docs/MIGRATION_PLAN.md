# AgentScope → TypeScript 迁移计划

> 总预估: 60K-80K LOC TypeScript
> 阶段数: 14 个可执行的里程碑
> 每个阶段产出: 可运行/可测试的代码

---

## 阶段总览

| # | 阶段 | 产出 | 依赖 |
|---|------|------|------|
| 0 | 项目脚手架 | package.json, tsconfig, 目录结构 | 无 |
| 1 | 类型系统 + 工具函数 | 全量 TS 类型定义、ID 生成、JSON 修复 | 阶段 0 |
| 2 | 消息系统 | Msg, ContentBlock 工厂函数, append_event | 阶段 1 |
| 3 | 事件系统 | 25+ 事件类型、EventType 枚举 | 阶段 1 |
| 4 | Model 系统 | ChatModelBase, ChatResponse, OpenAI provider | 阶段 1, 2, 3 |
| 5 | Tool 系统 | ToolBase, ToolChunk, ToolResponse, ToolMiddleware | 阶段 1 |
| 6 | Toolkit + 内置工具 | Toolkit, ToolGroup, Bash/Read/Write/Edit/Grep/Glob | 阶段 5 |
| 7 | Middleware 系统 | MiddlewareBase (6 hooks), 洋葱链 | 阶段 1, 2, 3 |
| 8 | 权限引擎 | PermissionEngine, PermissionMode, Rule | 阶段 5 |
| 9 | Agent 核心 | AgentState, Agent (ReAct loop, streaming) | 阶段 4, 6, 7, 8 |
| 10 | Workspace 系统 | WorkspaceBase, BackendBase, LocalWorkspace, offload | 阶段 5, 6 |
| 11 | Formatter 系统 | FormatterBase, OpenAI/Anthropic 格式化器 | 阶段 2, 4 |
| 12 | 额外 LLM Provider | Anthropic, Gemini, Ollama, DashScope, DeepSeek, xAI, Moonshot | 阶段 4 |
| 13 | 额外 Workspace 后端 + RAG | Docker/E2B workspace, Document parsing, Vector store | 阶段 10 |
| 14 | Service/App 层 + 集成 | Hono/Express 服务端, WebSocket 流式, 端到端测试 | 全部 |

---

## 详细计划

### 阶段 0: 项目脚手架

文件: package.json, tsconfig.json, .gitignore, vitest.config.ts

内容:
- 初始化 npm 项目
- TypeScript 配置 (strict mode, ESNext target)
- Vitest 测试框架
- ESLint + Prettier
- 目录结构创建
- 核心依赖安装: zod, nanoid, openai (初始只需要这几个)

---

### 阶段 1: 类型系统 + 工具函数

文件:
- src/types/content-block.ts - TextBlock, ThinkingBlock, HintBlock, ToolCallBlock, ToolResultBlock, DataBlock
- src/types/message.ts - Msg, Usage, AgentRole
- src/types/event.ts - EventType enum, 25+ Event 类型定义
- src/types/tool.ts - ToolChoice, Function type, RegisteredTool
- src/types/model.ts - FinishedReason, ChatResponse, StructuredResponse
- src/utils/id.ts - _generate_id, set_id_factory
- src/utils/json.ts - _json_loads_with_repair, _flatten_json_schema

关键点:
- 所有类型用 zod 做运行时校验（替代 Pydantic）
- Discriminated union 用 TypeScript 的 type + switch 类型收窄
- 事件类型用 discriminated union on "type" field

---

### 阶段 2: 消息系统

文件:
- src/message/msg.ts - Msg 类, UserMsg/AssistantMsg/SystemMsg 工厂
- src/message/block.ts - ContentBlock 运行时实现 (Pydantic -> zod)

关键点:
- Msg 的 append_event(event) 方法，支持流式重建
- 内容块的类型校验（user 消息不能有 tool_call 等）
- usage 累计逻辑

---

### 阶段 3: 事件系统

文件:
- src/event/event.ts - 全量事件实现

事件列表 (25 种):

1. ReplyStartEvent / ReplyEndEvent
2. ModelCallStartEvent / ModelCallEndEvent
3. TextBlockStartEvent / TextBlockDeltaEvent / TextBlockEndEvent
4. DataBlockStartEvent / DataBlockDeltaEvent / DataBlockEndEvent
5. ThinkingBlockStartEvent / ThinkingBlockDeltaEvent / ThinkingBlockEndEvent
6. HintBlockEvent
7. ToolCallStartEvent / ToolCallDeltaEvent / ToolCallEndEvent
8. ToolResultStartEvent / ToolResultTextDeltaEvent / ToolResultDataDeltaEvent / ToolResultEndEvent
9. ExceedMaxItersEvent
10. RequireUserConfirmEvent / RequireExternalExecutionEvent
11. UserConfirmResultEvent / UserInterruptEvent / ExternalExecutionResultEvent
12. CustomEvent

---

### 阶段 4: Model 系统

文件:
- src/model/response.ts - ChatResponse, StructuredResponse, FinishedReason, ChatUsage
- src/model/base.ts - ChatModelBase 抽象类
- src/model/openai.ts - OpenAI provider 实现

关键点:
- ChatModelBase 的 __call__ 支持 streaming 和 non-streaming
- generate_structured_output 用 tool_choice 实现
- count_tokens 统一估算方法
- OpenAI provider 调用官方 openai npm 包

---

### 阶段 5: Tool 系统

文件:
- src/tool/base.ts - ToolBase 抽象类, ToolMiddlewareBase, ParamsBase
- src/tool/response.ts - ToolChunk, ToolResponse

关键点:
- call() + __call__() 的 middleware 洋葱链封装
- ToolChunk -> ToolResponse 的积累函数 append_chunk
- check_permissions, match_rule, generate_suggestions
- is_read_only, is_external_tool, is_state_injected, is_mcp 等标志

---

### 阶段 6: Toolkit + 内置工具

文件:
- src/tool/toolkit.ts - Toolkit 类
- src/tool/tool-group.ts - ToolGroup 类
- src/tool/types.ts - RegisteredTool, ToolChoice
- src/tool/builtin/bash.ts - Bash 命令执行
- src/tool/builtin/read.ts - 文件读取
- src/tool/builtin/write.ts - 文件写入
- src/tool/builtin/edit.ts - 文件编辑
- src/tool/builtin/grep.ts - 文本搜索
- src/tool/builtin/glob.ts - 文件搜索
- src/mcp/client.ts - MCP 客户端

关键点:
- MCP 客户端直接用 @modelcontextprotocol/sdk
- 内置工具需要实现完整的 check_permissions
- 工具组激活/停用逻辑

---

### 阶段 7: Middleware 系统

文件:
- src/middleware/base.ts - MiddlewareBase

关键点:
- 6 个 hook 点: on_reply, on_reasoning, on_acting, on_model_call, on_compress_context, on_system_prompt
- is_implemented(hook_name) 检测（TS 版用 typeof method 检测或显式标记）
- 洋葱链执行模式

---

### 阶段 8: 权限引擎

文件:
- src/permission/engine.ts - PermissionEngine
- src/permission/context.ts - PermissionContext
- src/permission/rule.ts - PermissionRule
- src/permission/decision.ts - PermissionDecision
- src/permission/types.ts - PermissionMode, PermissionBehavior

关键点:
- 5 种模式: DEFAULT, ACCEPT_EDITS, EXPLORE, BYPASS, DONT_ASK
- 规则匹配委托给 ToolBase.match_rule
- bypass_immune 规则
- 与 Agent 的集成点

---

### 阶段 9: Agent 核心（最重要的阶段）

文件:
- src/agent/state.ts - AgentState, TaskContext, ToolContext, ReadCacheEntry
- src/agent/config.ts - ModelConfig, ContextConfig, ReActConfig, SummarySchema
- src/agent/agent.ts - Agent 主类

关键点 (Agent 约 2848 行):
- reply() / reply_stream() - 入口
- _reply() - 核心循环: incoming -> reasoning -> acting -> reasoning -> ... -> finish
- _reasoning() - 调用 LLM，处理输出事件
- _acting() - 执行工具调用，处理权限
- _prepare_model_input() - 构造 messages + tools
- _call_model_with_retry() - retry + fallback + middleware wrap
- _convert_chat_response_to_event() - LLM chunk -> AgentEvent
- _convert_tool_chunk_to_event() - 工具结果 -> AgentEvent
- compress_context() - 上下文压缩
- 权限引擎集成
- Middleware 集成
- 中断处理 (UserInterruptEvent)
- 外部执行结果处理 (ExternalExecutionResultEvent)

---

### 阶段 10: Workspace 系统

文件:
- src/workspace/backend.ts - BackendBase 接口
- src/workspace/base.ts - WorkspaceBase 抽象类
- src/workspace/local.ts - LocalWorkspace 实现
- src/skill/base.ts - Skill 类型

关键点:
- BackendBase 定义文件操作、命令执行接口
- WorkspaceBase 的 offload_context / offload_tool_result
- MCP 持久化 (.mcp 文件)
- Skill 发现（SKILL.md 解析）
- LocalWorkspace 用 Node.js fs 实现

---

### 阶段 11: Formatter 系统

文件:
- src/formatter/base.ts - FormatterBase
- src/formatter/openai.ts - OpenAI 格式化器
- src/formatter/anthropic.ts - Anthropic 格式化器（后续可以再加）

关键点:
- format(messages: Msg[]) -> API-specific dict[]
- _group_messages() 将消息分组为 tool_sequence 和 agent_message
- convert_tool_result_to_string() 多模态数据转换
- supported_input_media_types 按媒体类型过滤

---

### 阶段 12: 额外 LLM Provider

文件:
- src/model/anthropic.ts - Anthropic API
- src/model/gemini.ts - Google Gemini API
- src/model/ollama.ts - Ollama API
- src/model/dashscope.ts - 阿里 DashScope API
- src/model/deepseek.ts - DeepSeek API
- src/model/xai.ts - xAI API
- src/model/moonshot.ts - Moonshot API

关键点:
- 每个 provider 实现 _call_api() 和 generate_structured_output()
- 每个用 zod 实现 Parameters schema
- 流式解析逻辑（各厂商不同）
- OpenAI 兼容的可以直接复用 OpenAI provider

---

### 阶段 13: 额外 Workspace 后端 + RAG

文件:
- src/workspace/docker.ts - DockerWorkspace (dockerode)
- src/workspace/e2b.ts - E2BWorkspace
- src/rag/document.ts - Document parsing
- src/rag/knowledge.ts - KnowledgeBase
- src/embedding/ - Embedding 模型

关键点:
- Docker 用 dockerode 库
- E2B 用官方 SDK
- RAG 文档解析用 JS 库 (pdfjs, officeparser 等)
- 向量存储用各自官方 SDK (Qdrant, Milvus, MongoDB)

---

### 阶段 14: Service/App 层 + 集成测试

文件:
- src/app/server.ts - HTTP 服务 (Hono)
- src/app/types.ts - 请求/响应类型
- src/app/routes/ - API 路由
- tests/ - 全量集成测试

关键点:
- Agent 管理 API (创建、配置、运行)
- WebSocket 流式输出 (SSE 或 WebSocket)
- 多 Agent 协作
- 端到端测试

---

## 依赖映射

| Python | TypeScript | 安装 |
|--------|-----------|------|
| pydantic | zod | npm install zod |
| shortuuid / uuid | nanoid | npm install nanoid |
| openai | openai | npm install openai |
| anthropic | @anthropic-ai/sdk | npm install @anthropic-ai/sdk |
| google-genai | @google/genai | npm install @google/genai |
| ollama | ollama | npm install ollama |
| mcp | @modelcontextprotocol/sdk | npm install @modelcontextprotocol/sdk |
| fastapi + uvicorn | hono | npm install hono |
| python-socketio | socket.io | npm install socket.io |
| redis | ioredis | npm install ioredis |
| apscheduler | node-cron | npm install node-cron |
| jinja2 | (模板字符串即可) | 无需安装 |
| httpx | (fetch 原生) | 无需安装 |
| aiofiles | fs/promises (原生) | 无需安装 |
| json5 / json_repair | jsonrepair | npm install jsonrepair |
| jsonschema | zod | (zod 已覆盖) |
| numpy | (核心路径无使用) | 无需安装 |
| docstring_parser | (替换为显式声明) | 无需安装 |

---

## 项目结构

```
island-agent/
├── docs/
│   ├── MIGRATION_PLAN.md
│   └── ARCHITECTURE.md
├── checkpoint.json              # 进度跟踪文件
├── src/
│   ├── index.ts
│   ├── types/
│   │   ├── content-block.ts
│   │   ├── message.ts
│   │   ├── event.ts
│   │   ├── tool.ts
│   │   ├── model.ts
│   │   └── index.ts
│   ├── utils/
│   │   ├── id.ts
│   │   ├── json.ts
│   │   └── index.ts
│   ├── message/
│   │   ├── msg.ts
│   │   ├── block.ts
│   │   └── index.ts
│   ├── event/
│   │   ├── event.ts
│   │   └── index.ts
│   ├── model/
│   │   ├── response.ts
│   │   ├── base.ts
│   │   ├── openai.ts
│   │   └── index.ts
│   ├── tool/
│   │   ├── base.ts
│   │   ├── response.ts
│   │   ├── types.ts
│   │   ├── toolkit.ts
│   │   ├── tool-group.ts
│   │   ├── builtin/
│   │   │   ├── bash.ts
│   │   │   ├── read.ts
│   │   │   ├── write.ts
│   │   │   ├── edit.ts
│   │   │   ├── grep.ts
│   │   │   ├── glob.ts
│   │   │   └── index.ts
│   │   └── index.ts
│   ├── middleware/
│   │   ├── base.ts
│   │   └── index.ts
│   ├── permission/
│   │   ├── engine.ts
│   │   ├── context.ts
│   │   ├── rule.ts
│   │   ├── decision.ts
│   │   ├── types.ts
│   │   └── index.ts
│   ├── agent/
│   │   ├── agent.ts
│   │   ├── state.ts
│   │   ├── config.ts
│   │   └── index.ts
│   ├── workspace/
│   │   ├── backend.ts
│   │   ├── base.ts
│   │   ├── local.ts
│   │   └── index.ts
│   ├── formatter/
│   │   ├── base.ts
│   │   ├── openai.ts
│   │   └── index.ts
│   ├── mcp/
│   │   ├── client.ts
│   │   └── config.ts
│   ├── app/
│   │   ├── server.ts
│   │   └── index.ts
│   ├── rag/
│   │   ├── document.ts
│   │   ├── knowledge.ts
│   │   └── index.ts
│   └── skill/
│       ├── base.ts
│       └── index.ts
├── tests/
├── package.json
├── tsconfig.json
├── .gitignore
├── vitest.config.ts
└── README.md
