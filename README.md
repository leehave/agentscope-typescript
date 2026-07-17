# island-agent

TypeScript implementation of [AgentScope](https://github.com/modelscope/agentscope) — a flexible, event-driven multi-agent platform. Ported from the Python original (~28k lines of Python to ~25k lines of TypeScript across 179 files).

```ts
import { createApp, InMemoryMessageBus, Agent } from 'island-agent';
import { OpenAIChatModel } from 'island-agent/model';

const model = new OpenAIChatModel({
  config: { apiKey: process.env.OPENAI_API_KEY },
});

const agent = new Agent({ name: 'assistant', model, toolkit });
const reply = await agent.reply('Hello!');
```

## Architecture

### Layer Overview

```mermaid
graph TB
    subgraph App["Application Layer"]
        CHAT[ChatService]
        SES[SessionService]
        KBS[KnowledgeBaseService]
        RAS[ResourceAccessService]
        STO[StorageBase]
        BUS[MessageBus]
        POL[AccessPolicy]
        MWF[MiddlewareFactory]
        TKF[ToolFactory]
    end

    subgraph Agent["Agent Layer"]
        AGT[Agent - ReAct Loop]
        MID[Middleware Chain - Onion Pattern]
        PER[Permission Engine]
        STA[AgentState / TaskContext]
    end

    subgraph Workspace["Workspace Layer"]
        WSB[WorkspaceBase]
        LOC[LocalWorkspace]
        DCK[DockerWorkspace]
        E2B[E2BWorkspace]
        MCP[MCP Client]
        SKL[Skill Loader]
    end

    subgraph Model["Model / TTS / Embedding Layer"]
        CHT[ChatModelBase]
        OAI[OpenAI / Anthropic / Gemini / DashScope / DeepSeek / Moonshot / Ollama / xAI]
        EMD[EmbeddingModelBase]
        OAE[OpenAI / DashScope / Gemini / Ollama Embeddings]
        TTS[TTSModelBase]
        TTS_O[OpenAI TTS / DashScope TTS / CosyVoice / Realtime]
        CRT[CredentialBase]
        CFY[CredentialFactory]
        FMT[Formatters - per provider]
    end

    subgraph RAG["RAG Layer"]
        PSR[ParserBase]
        CHK[ChunkerBase]
        VDB[VectorStoreBase - Qdrant]
        KNB[KnowledgeBase]
    end

    subgraph Core["Core Types & Utilities"]
        MSG[Msg / MessageBlock]
        EVT[AgentEvent / EventFactory]
        TYP[Type Definitions]
        CBL[ContentBlock System]
        JSON[JSON Repair / ID Gen / Logging]
        EXC[Exception System]
    end

    AGT --> MID
    AGT --> PER
    AGT --> STA
    MID --> CHT
    MID --> WSB
    MID --> KNB
    AGT --> MSG
    AGT --> EVT
    AGT --> TYP

    CHT --> OAI
    OAI --> CRT
    OAI --> FMT
    EMD --> OAE
    EMD --> CRT
    TTS --> TTS_O
    TTS_O --> CRT

    WSB --> LOC
    WSB --> DCK
    WSB --> E2B
    WSB --> MCP
    WSB --> SKL

    KNB --> PSR
    KNB --> CHK
    KNB --> VDB
    KNB --> EMD

    App --> AGT
    App --> WSB
    App --> STO
    App --> BUS
    App --> POL

    MWF --> MID
    TKF --> AGT

    CRT --> CFY
    CRT --> CHT
    CRT --> TTS
    CRT --> EMD
```

### Agent ReAct Loop

The agent executes a **Reasoning-Acting (ReAct)** loop: call the LLM, parse tool calls, execute tools, repeat until a final answer is produced or max iterations are reached. Every phase emits granular events for real-time streaming.

```mermaid
sequenceDiagram
    participant C as Caller
    participant A as Agent
    participant M as Middleware Chain
    participant L as LLM
    participant T as Tool System
    participant P as Permission Engine

    C->>A: reply(input)
    A->>M: onReply
    activate M
    loop For each iteration (1..max_iters)
        A->>M: onReasoning
        M->>L: onModelCall
        L-->>M: ChatResponse (text | tool_calls)
        M-->>A: events

        alt Tool calls present
            A->>P: check permission
            P-->>A: Decision
            A->>M: onActing (for each tool)
            M->>T: execute tool
            T-->>M: ToolChunk / ToolResult
            M-->>A: events
        else Text response
            A-->>C: AssistantMsg
        end

        A->>A: check next action (continue / stop / error)
    end
    deactivate M
    A-->>C: final Msg
```

### Middleware Onion Pattern

Middlewares wrap the agent's core methods in layers. Each middleware can intercept and augment `onReply`, `onReasoning`, `onActing`, `onModelCall`, and `onCompressContext` (before/after pattern), plus `onSystemPrompt` (sequential transform pattern).

```mermaid
graph LR
    subgraph Onion["Onion Pattern (nested wraps)"]
        direction TB
        M1[BudgetControl<br/>Middleware]
        M2[RAG<br/>Middleware]
        M3[TTS<br/>Middleware]
        M4[Tracing<br/>Middleware]
        M5[LongTerm Memory<br/>Middleware]
    end

    AGT[Agent Core] --> M1
    M1 --> M2
    M2 --> M3
    M3 --> M4
    M4 --> M5
    M5 --> INNER[(Inner<br/>Implementation)]

    SYS[System Prompt] -.->|onSystemPrompt<br/>sequential pipeline| M1
    M1 -.-> M2
    M2 -.-> M3
    M3 -.-> M4
    M4 -.-> M5
```

### Event Lifecycle

Every agent action emits fine-grained events for streaming UIs, logging, and tracing.

```mermaid
graph TD
    REPLY_START --> MODEL_CALL_START
    MODEL_CALL_START --> MODEL_CALL_END

    MODEL_CALL_END --> |has text| TEXT_BLOCK_START
    TEXT_BLOCK_START --> TEXT_BLOCK_DELTA
    TEXT_BLOCK_DELTA --> TEXT_BLOCK_END

    MODEL_CALL_END --> |has thinking| THINKING_BLOCK_START
    THINKING_BLOCK_START --> THINKING_BLOCK_DELTA
    THINKING_BLOCK_DELTA --> THINKING_BLOCK_END

    MODEL_CALL_END --> |has tool calls| TOOL_CALL_START
    TOOL_CALL_START --> TOOL_CALL_DELTA
    TOOL_CALL_DELTA --> TOOL_CALL_END

    TOOL_CALL_END --> TOOL_RESULT_START
    TOOL_RESULT_START --> TOOL_RESULT_TEXT_DELTA
    TOOL_RESULT_TEXT_DELTA --> TOOL_RESULT_DATA_DELTA
    TOOL_RESULT_DATA_DELTA --> TOOL_RESULT_END

    TEXT_BLOCK_END --> REPLY_END
    TOOL_RESULT_END --> |next iteration| MODEL_CALL_START
    TOOL_RESULT_END --> REPLY_END

    REPLY_START --> |max iters exceeded| EXCEED_MAX_ITERS
    EXCEED_MAX_ITERS --> REPLY_END

    TOOL_CALL_START --> |permission: ask| REQUIRE_USER_CONFIRM
    REQUIRE_USER_CONFIRM --> USER_CONFIRM_RESULT
    USER_CONFIRM_RESULT --> TOOL_RESULT_START

    TOOL_CALL_START --> |external execution| REQUIRE_EXTERNAL_EXECUTION
    REQUIRE_EXTERNAL_EXECUTION --> EXTERNAL_EXECUTION_RESULT
    EXTERNAL_EXECUTION_RESULT --> TOOL_RESULT_START

    style REPLY_START fill:#4a9,color:#fff
    style REPLY_END fill:#4a9,color:#fff
```

### Content Block System

Messages carry typed content blocks. The system supports text, tool calls, tool results, data (images/files), thinking, and hint blocks — each with a discriminated `type` field.

```mermaid
classDiagram
    class Msg {
        +string id
        +string name
        +AgentRole role
        +string replyTo
        +ContentBlock[] content
        +getText() string
        +getToolCalls() ToolCallBlock[]
        +getToolResults() ToolResultBlock[]
    }

    class ContentBlock {
        <<interface>>
        +"text" | "data" | "tool_call" | "tool_result" | "thinking" | "hint" type
        +string id
    }

    class TextBlock {
        +"text" type
        +string text
    }

    class DataBlock {
        +"data" type
        +string name
        +Base64Source | URLSource source
    }

    class ToolCallBlock {
        +"tool_call" type
        +string name
        +string input
        +ToolCallState state
    }

    class ToolResultBlock {
        +"tool_result" type
        +string name
        +string | ContentBlock[] output
        +ToolResultState state
    }

    class ThinkingBlock {
        +"thinking" type
        +string thinking
        +string signature
    }

    class HintBlock {
        +"hint" type
        +string | ContentBlock[] hint
    }

    Msg *-- ContentBlock
    ContentBlock <|-- TextBlock
    ContentBlock <|-- DataBlock
    ContentBlock <|-- ToolCallBlock
    ContentBlock <|-- ToolResultBlock
    ContentBlock <|-- ThinkingBlock
    ContentBlock <|-- HintBlock
```

### Provider System

The credential layer discovers model/TTS/embedding classes via static methods, enabling a clean registry pattern without circular dependencies.

```mermaid
graph TD
    CF[CredentialFactory]
    CF --> AC[AnthropicCredential]
    CF --> DC[DashScopeCredential]
    CF --> DK[DeepSeekCredential]
    CF --> GC[GeminiCredential]
    CF --> MC[MoonshotCredential]
    CF --> OC[OllamaCredential]
    CF --> OA[OpenAICredential]
    CF --> XC[XAICredential]

    AC -.->|getChatModelClass| AM[AnthropicChatModel]
    DC -.->|getChatModelClass| DM[DashScopeChatModel]
    DC -.->|getTTSModelClasses| DT[DashScopeTTSModel]
    DC -.->|getTTSModelClasses| CT[CosyVoiceModel]
    DC -.->|getTTSModelClasses| RT[RealtimeModel]
    DC -.->|getEmbeddingModelClass| DE[DashScopeEmbedding]
    OA -.->|getChatModelClass| OM[OpenAIChatModel]
    OA -.->|getTTSModelClasses| OT[OpenAITTSModel]
    OA -.->|getEmbeddingModelClass| OE[OpenAIEmbedding]

    AM --> AF[AnthropicFormatter]
    DM --> DF[DashScopeFormatter]
    OM --> OF[OpenAIFormatter]
```

### Module Dependency Graph

```mermaid
graph TD
    TYPES[types/] --> MSG[message/]
    TYPES --> EVT[event/]
    TYPES --> MID[middleware/]
    TYPES --> MDL[model/]
    TYPES --> PER[permission/]
    TYPES --> RAG[rag/]

    UTILS[utils/] --> MSG
    UTILS --> EVT
    UTILS --> AGT[agent/]
    UTILS --> CRT[credential/]
    UTILS --> WKS[workspace/]

    MSG --> EVT
    MSG --> AGT

    EVT --> AGT

    MID --> AGT
    MID --> MDL
    MID --> WKS
    MID --> RAG

    MDL --> CRT
    MDL --> FMT[formatter/]
    MDL --> AGT

    CRT --> MDL
    CRT --> EMD[embedding/]
    CRT --> TTS[tts/]

    AGT --> PER
    AGT --> TOOL[tool/]
    AGT --> STA[state/]

    WKS --> MCP[mcp/]
    WKS --> SKL[skill/]
    WKS --> TOOL

    TOOL --> PER

    RAG --> EMD
    RAG --> MSG

    APP[app/] --> STA
    APP --> CRT
    APP --> AGT
    APP --> WKS

    EXC[exception/] --> AGT
```

## Module Reference

| Module | Description | Files | Key Exports |
|--------|-------------|-------|-------------|
| `types/` | Core type definitions | 8 | `Msg`, `AgentEvent`, `ContentBlock`, `ToolChoice` |
| `_utils/` | Shared utility base classes | 4 | `DictMixin`, `buildStreamingWavHeader`, `getTimestamp` |
| `utils/` | General utilities | 4 | `generateId`, `jsonLoadsWithRepair`, `logger` |
| `message/` | Message system | 3 | `Msg`, `UserMsg`, `AssistantMsg`, `SystemMsg`, validated content blocks |
| `event/` | Event factory | 2 | 34 event constructors, `EventType` enum, `ReplyEndReason` |
| `state/` | Agent state management | 3 | `AgentState`, `TaskContext`, `ToolContext`, `Task` |
| `model/` | LLM model providers | 10 | `ChatModelBase`, `ChatResponse`, 9 chat model implementations |
| `formatter/` | Per-provider message formatters | 11 | 8 formatter pairs (chat + multi-agent), response formatters |
| `credential/` | API key / endpoint configuration | 11 | `CredentialBase`, 8 provider credentials, `CredentialFactory` |
| `embedding/` | Embedding model providers | 10 | `EmbeddingModelBase`, 4 provider implementations, `FileEmbeddingCache` |
| `tts/` | Text-to-speech models | 9 | `TTSModelBase`, OpenAI TTS, DashScope HTTP, CosyVoice WS, Realtime WS |
| `tool/` | Tool system | 12 | `ToolBase`, `Toolkit`, `ToolGroup`, 8 built-in tools (Bash, Read, Write, Edit, Grep, Glob, Meta, SkillViewer) |
| `permission/` | Permission engine | 6 | `PermissionEngine`, `PermissionRule`, `PermissionDecision`, `PermissionContext` |
| `middleware/` | Middleware system | 13 | `MiddlewareBase`, `BudgetControl`, `RAG`, `TTS`, `Tracing`, `LongTermMemory` |
| `agent/` | Agent core | 3 | `Agent` (~1800 lines ReAct loop), `ContextConfig`, `ReActConfig` |
| `workspace/` | Workspace backends | 7 | `WorkspaceBase`, `LocalWorkspace`, `DockerWorkspace`, `E2BWorkspace` |
| `rag/` | RAG pipeline | 6 | `ChunkerBase`, `ParserBase`, `VectorStoreBase` (Qdrant), `KnowledgeBase` |
| `mcp/` | MCP client integration | 2 | `MCPClient` (Stdio/HTTP), `MCPConfig` |
| `skill/` | Skill management | 3 | `Skill`, `SkillLoader` |
| `exception/` | Custom exceptions | 3 | `AgentOrientedException`, `DeveloperOrientedException`, tool errors |
| `app/` | Application framework | 29 | `createApp()`, `AppContext`, `StorageBase`, `MessageBus`, `InMemoryMessageBus`, 5 service interfaces |

### Built-in Tools

| Tool | File | Description |
|------|------|-------------|
| `Bash` | `tool/builtin/bash.ts` | Execute shell commands (with permission guard) |
| `Read` | `tool/builtin/read.ts` | Read file contents |
| `Write` | `tool/builtin/write.ts` | Write content to files |
| `Edit` | `tool/builtin/edit.ts` | Edit text in file (string replacement) |
| `Grep` | `tool/builtin/grep.ts` | Search file contents with regex |
| `Glob` | `tool/builtin/glob.ts` | Find files by pattern |
| `Meta` | `tool/builtin/meta.ts` | Query agent metadata |
| `SkillViewer` | `tool/builtin/skill-viewer.ts` | List and read installed skills |

### Supported LLM Providers

| Provider | Model Class | Credential Class | Formatter |
|----------|-----------|-----------------|-----------|
| OpenAI | `OpenAIChatModel` | `OpenAICredential` | `OpenAIChatFormatter` |
| Anthropic | `AnthropicChatModel` | `AnthropicCredential` | `AnthropicChatFormatter` |
| Google Gemini | `GeminiChatModel` | `GeminiCredential` | `GeminiChatFormatter` |
| DashScope (阿里云) | `DashScopeChatModel` | `DashScopeCredential` | `DashScopeChatFormatter` |
| DeepSeek | `DeepSeekChatModel` | `DeepSeekCredential` | `DeepSeekChatFormatter` |
| Moonshot (月之暗面) | `MoonshotChatModel` | `MoonshotCredential` | `MoonshotChatFormatter` |
| Ollama (local) | `OllamaChatModel` | `OllamaCredential` | `OllamaChatFormatter` |
| xAI (Grok) | `XAIChatModel` | `XAICredential` | `XAIChatFormatter` |

### Supported Embedding Providers

| Provider | Embedding Class | Credential Class |
|----------|---------------|-----------------|
| OpenAI | `OpenAIEmbeddingModel` | `OpenAICredential` |
| DashScope | `DashScopeEmbeddingModel` | `DashScopeCredential` |
| Google Gemini | `GeminiEmbeddingModel` | `GeminiCredential` |
| Ollama | `OllamaEmbeddingModel` | `OllamaCredential` |

### Supported TTS Providers

| Provider | TTS Class | Description |
|----------|-----------|-------------|
| OpenAI | `OpenAITTSModel` | OpenAI Audio Speech API |
| DashScope HTTP | `DashScopeTTSModel` | Standard HTTP text-to-speech |
| DashScope CosyVoice | `CosyVoiceModel` | WebSocket streaming speech synthesis |
| DashScope Realtime | `RealtimeModel` | WebSocket streaming with real-time text input |

## File Map

```
src/
├── _utils/               # Shared base utilities
│   ├── _mixin.ts         # DictMixin
│   ├── _audio.ts         # WAV header builder
│   ├── _common.ts        # Timestamp, token/byte estimation
│   └── index.ts
├── _version.ts
├── agent/
│   ├── agent.ts          # Agent ReAct loop (1830 lines)
│   ├── config.ts         # ContextConfig, ReActConfig, ModelConfig
│   └── utils.ts          # ToolCallBatch helper
├── app/                  # Application framework (29 files)
│   ├── _app.ts           # createApp() factory
│   ├── _bus_ops.ts       # publishSessionEvent, enqueueRunTrigger
│   ├── _lifespan.ts      # startApp/stopApp
│   ├── _types.ts         # SubAgentTemplate, EventProjector
│   ├── deps.ts           # AppContext, requireUserId
│   ├── storage/          # Storage interface + 9 model records
│   ├── message_bus/      # MessageBus interface + InMemoryMessageBus
│   ├── access/           # ResourceAccessPolicyBase + DenyAll
│   ├── _service/         # ChatService, SessionService, KBService, etc.
│   ├── _manager/         # BackgroundTaskManager, ChatRunRegistry
│   ├── workspace_manager/ # WorkspaceManagerBase interface
│   └── index.ts
├── credential/           # 8 credential providers + factory
├── embedding/            # 4 embedding providers + file cache
├── event/                # Event factory (34 event constructors)
├── exception/            # Custom exception classes
├── formatter/            # 8 per-provider formatter pairs
├── mcp/                  # MCP client (Stdio + HTTP)
├── message/              # Msg class + validated content blocks
├── middleware/           # 6 middleware implementations
│   ├── base.ts           # MiddlewareBase (onion pattern)
│   ├── budget.ts         # ReplyBudgetControlMiddleware
│   ├── rag.ts            # RAGMiddleware
│   ├── tts.ts            # TTSMiddleware
│   ├── tracing/          # TracingMiddleware (OpenTelemetry compatible)
│   └── longterm-memory/  # AgenticMemory, Mem0, ReMe
├── model/                # 9 LLM providers
├── permission/           # Permission engine
├── rag/                  # RAG pipeline
│   ├── chunker.ts        # ApproxTokenChunker
│   ├── document.ts       # Section, Chunk
│   ├── knowledge.ts      # KnowledgeBase
│   ├── parser/           # TextParser
│   └── vdb/              # VectorStoreBase + QdrantStore
├── skill/                # Skill interface + loader
├── state/                # AgentState, TaskContext, Task
├── tool/                 # Tool system + 8 built-in tools
│   ├── base.ts           # ToolBase, ToolMiddlewareBase
│   ├── toolkit.ts        # Toolkit
│   ├── tool-group.ts     # ToolGroup
│   ├── types.ts          # RegisteredTool, ToolFunction
│   ├── response.ts       # ToolChunk, ToolResponse
│   ├── constants.ts      # Tool metadata
│   └── builtin/          # Bash, Read, Write, Edit, Grep, Glob, Meta, SkillViewer
├── tts/                  # TTS models
│   ├── _openai/          # OpenAITTSModel
│   └── _dashscope/       # HTTP, CosyVoice WS, Realtime WS
├── types/                # Core type definitions
├── utils/                # ID gen, JSON repair, logging
├── workspace/            # Local, Docker, E2B backends
└── index.ts              # Public API barrel
```

## Installation

```bash
npm install island-agent
# or
pnpm add island-agent
```

Dependencies (auto-installed):

- **LLM SDKs**: `openai`, `@anthropic-ai/sdk`, `@google/genai`
- **Vector DB**: `@qdrant/js-client-rest`
- **Sandboxes**: `dockerode`, `@e2b/sdk`, `e2b`
- **Utilities**: `nanoid`, `jsonrepair`, `zod`, `ws`

## Quick Start

### Single Agent

```ts
import { Agent } from 'island-agent';
import { OpenAIChatModel } from 'island-agent/model';
import { Toolkit } from 'island-agent/tool';
import { Bash, Read, Write } from 'island-agent/tool/builtin';
import { LocalWorkspace } from 'island-agent/workspace';

const model = new OpenAIChatModel({
  config: { apiKey: 'sk-...' },
  model: 'gpt-4o',
});

const workspace = new LocalWorkspace({ workdir: './agent-workspace' });
await workspace.initialize();

const toolkit = new Toolkit();
toolkit.add(new Bash({ cwd: workspace.workdir }));
toolkit.add(new Read());
toolkit.add(new Write());

const agent = new Agent({
  name: 'coder',
  model,
  toolkit,
  workspace,
});

const reply = await agent.reply('Create a hello world script');
console.log(reply.getText());
```

### Streaming Reply

```ts
const stream = agent.replyStream('Write a poem');
for await (const event of stream) {
  switch (event.type) {
    case 'TEXT_BLOCK_DELTA':
      process.stdout.write(event.text);
      break;
    case 'TOOL_CALL_START':
      console.log(`\n[Tool: ${event.toolName}]`);
      break;
    case 'TOOL_RESULT_END':
      console.log(`\n[Tool result: ${event.state}]`);
      break;
  }
}
```

### With Middleware

```ts
import { ReplyBudgetControlMiddleware } from 'island-agent/middleware';

const agent = new Agent({
  name: 'budgeted',
  model,
  toolkit,
  middlewares: [
    new ReplyBudgetControlMiddleware({
      maxTokens: 5000,
      minTokens: 100,
    }),
  ],
});
```

### With RAG

```ts
import { RAGMiddleware } from 'island-agent/middleware';
import { KnowledgeBase, ApproxTokenChunker, TextParser, QdrantStore } from 'island-agent/rag';
import { OpenAIEmbeddingModel } from 'island-agent/embedding';

const kb = new KnowledgeBase({
  store: new QdrantStore({ url: 'http://localhost:6333' }),
  embedding: new OpenAIEmbeddingModel({ config: { apiKey: 'sk-...' } }),
  chunker: new ApproxTokenChunker({ maxTokens: 512 }),
  parser: new TextParser(),
});

const agent = new Agent({
  name: 'rag-agent',
  model,
  toolkit,
  middlewares: [
    new RAGMiddleware({ knowledgeBase: kb }),
  ],
});
```

### Application Framework

```ts
import { createApp, InMemoryMessageBus } from 'island-agent/app';
import { LocalWorkspace } from 'island-agent/workspace';

const app = createApp({
  storage: new MyStorage(),     // implements StorageBase
  messageBus: new InMemoryMessageBus(),
  workspaceManager: new LocalWorkspace({ workdir: '/tmp/workspace' }),
});

console.log(app.chatService);       // ChatService interface
console.log(app.sessionService);    // SessionService interface
console.log(app.messageBus);        // MessageBus interface

await startApp(app);
// ... run your HTTP server here ...
await stopApp(app);
```

## Configuration

### Agent Config

| Property | Type | Default | Description |
|----------|------|---------|-------------|
| `name` | `string` | `'agent'` | Agent display name |
| `sysPrompt` | `string` | default system prompt | System prompt for the agent |
| `model` | `ChatModelBase` | required | LLM model instance |
| `toolkit` | `Toolkit` | `new Toolkit()` | Available tools |
| `middlewares` | `MiddlewareBase[]` | `[]` | Middleware chain |
| `workspace` | `WorkspaceBase` | `undefined` | Workspace for file operations |
| `permissionEngine` | `PermissionEngine` | default loose mode | Permission/trust policy |
| `maxIterations` | `number` | `20` | Max ReAct loop iterations |
| `compressContext` | `ContextConfig` | `undefined` | Context compression settings |

### Context Config

| Property | Type | Default | Description |
|----------|------|---------|-------------|
| `maxTokens` | `number` | `50000` | Max accumulated token count before compression |
| `strategy` | `'summarize'` or `'drop'` | `'summarize'` | Compression strategy |

## Development

```bash
npm run build        # TypeScript compilation
npm test             # Run test suite (31 tests)
npm run test:watch   # Watch mode
npm run typecheck    # tsc --noEmit
```

### Project Structure

```bash
island-agent/
├── src/               # TypeScript source (25,479 lines, 179 files)
│   ├── agent/         # Agent core (1830 lines)
│   ├── app/           # Application framework (29 files, ~1600 lines)
│   ├── model/         # 9 LLM providers
│   ├── middleware/    # 6 middleware implementations (13 files)
│   ├── tool/          # Tool system + 8 built-in tools
│   ├── workspace/     # 3 workspace backends
│   ├── rag/           # RAG pipeline (chunker, parser, vector DB)
│   ├── credential/    # 8 credential providers + factory
│   ├── embedding/     # 4 embedding providers + file cache
│   ├── tts/           # 4 TTS models (OpenAI + 3 DashScope variants)
│   ├── formatter/     # 8 per-provider formatters
│   └── ...
├── tests/             # Test suite (31 tests, 5 files)
├── dist/              # Compiled output
├── package.json
└── tsconfig.json
```

### Testing

```bash
# Unit tests
npm test

# With coverage
npx vitest run --coverage

# Integration tests
npx vitest run tests/e2e.test.ts
```

## Architecture Principles

1. **Provider Pattern** — Model, Credential, Embedding, and TTS share a uniform abstract-base-class hierarchy. Each provider is a self-contained directory with its own formatter.
2. **Onion Middleware** — Middleware wraps the agent's reply/reasoning/acting/model-call phases in nested layers. Each hook is optional; `isImplemented()` detects overrides at runtime.
3. **Event-Driven Streaming** — Every agent action emits granular events (34 event types). The streaming API (`replyStream`) yields both events and final messages.
4. **Content Block Composition** — Message content is an array of discriminated-union content blocks. The block system supports text, tool calls, tool results, data (multimodal), thinking, and hints.
5. **No Web Framework Dependency** — `createApp()` returns an `AppContext` object, not an HTTP server. Users wire it into Express/Fastify/Node `http` as they prefer.
6. **TypeScript 5+** — Modern syntax with strict mode, ES2022 target, and ESM modules. No `any` in public API surfaces.

## License

Apache 2.0 — same as the original AgentScope project.

## Credits

Port of [AgentScope](https://github.com/modelscope/agentscope) by Alibaba DAMO Academy.
