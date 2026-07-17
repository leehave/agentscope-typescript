/**
 * AgenticMemoryMiddleware — Filesystem-backed long-term memory middleware.
 * Port of agentscope.middleware._longterm_memory._agentic_memory._middleware
 *
 * The middleware keeps a workspace-local Markdown memory store, injects a
 * bounded ``MEMORY.md`` index into the system prompt, and can asynchronously
 * surface relevant topic files as hint blocks during the reasoning loop.
 */

import { MiddlewareBase, type Agent } from '../base.js';
import { SystemMsg, UserMsg, AssistantMsg, type Msg } from '../../message/msg.js';
import { ChatModelBase } from '../../model/base.js';
import type { AgentEvent } from '../../types/event.js';
import type { BackendBase } from '../../tool/builtin/backend.js';
import { LocalBackend } from '../../tool/builtin/backend.js';
import type { TextBlock, DataBlock, HintBlock } from '../../types/content-block.js';

// ─── Logger ──────────────────────────────────────────────────

const logger = {
  info: (msg: string, ...args: unknown[]) => {
    console.log(`[island-agent:memory] ${msg}`, ...args);
  },
  warn: (msg: string, ...args: unknown[]) => {
    console.warn(`[island-agent:memory] ${msg}`, ...args);
  },
  exception: (msg: string, ...args: unknown[]) => {
    console.error(`[island-agent:memory] ${msg}`, ...args);
  },
};

// ─── Helpers ─────────────────────────────────────────────────

/** Estimate token count from a string (4 chars ≈ 1 token). */
function estimateTokens(s: string): number {
  return Math.floor(s.length / 4);
}

/** Estimate byte count from a string (for frontmatter byte limit). */
function estimateBytes(s: string): number {
  return new TextEncoder().encode(s).length;
}

// ─── Types ───────────────────────────────────────────────────

/** Lightweight header for one memory file, read from frontmatter only. */
export interface MemoryFileHeader {
  /** Relative path under the memory directory (e.g. ``user_role.md``). */
  filename: string;
  /** Absolute path inside the backend. */
  path: string;
  /** One-line description from frontmatter; ``null`` when absent. */
  description: string | null;
  /** Memory type tag from frontmatter (user/feedback/project/reference). */
  type: string | null;
  /** Modification time as a Unix timestamp; ``null`` when unavailable. */
  mtime: number | null;
}

/** Structured output schema for the memory relevance selector. */
export interface MemorySelection {
  selectedFiles: string[];
}

/** User-tunable filesystem parameters. */
export interface AgenticMemoryParameters {
  /** The maximum tokens of the MEMORY.md inserted into the system prompt. */
  memoryMaxTokens: number;
  /** The default instructions appended to the system prompt before MEMORY.md. */
  memoryInstructions: string;
  /** Whether to retrieve relevant memory files asynchronously. */
  retrievalAsync: boolean;
  /** The LLM used to retrieve relevant memory files. When `null`, the agent's model will be used. */
  retrievalModel: ChatModelBase | null;
  /** Maximum tokens read from each memory file surfaced by retrieval. */
  retrievalMaxTokensPerMd: number;
  /** The maximum number of Markdown memory files to consider during selection. */
  retrievalMaxFiles: number;
  /** The maximum number of tokens to read from the beginning of each file when parsing frontmatter. */
  retrievalMaxTokensPerFrontmatter: number;
  /** The instructions used to select relevant memory files. */
  retrievalInstructions: string;
}

/** Default parameters. */
const DEFAULT_PARAMS: AgenticMemoryParameters = {
  memoryMaxTokens: 4_000,
  memoryInstructions: '', // filled below after constants are defined
  retrievalAsync: true,
  retrievalModel: null,
  retrievalMaxTokensPerMd: 2_000,
  retrievalMaxFiles: 200,
  retrievalMaxTokensPerFrontmatter: 256,
  retrievalInstructions: '', // filled below
};

// ─── Default prompt templates ────────────────────────────────

const DEFAULT_MEMORY_INSTRUCTIONS = `# Auto Memory

You have a persistent, file-based memory system at \`{memory_dir}\`. This directory already exists — write to it directly with the \`Write\` tool (do not run mkdir or check for its existence).

You should build up this memory system over time so that future conversations can have a complete picture of who the user is, how they'd like to collaborate with you, what behaviors to avoid or repeat, and the context behind the work the user gives you.

If the user explicitly asks you to remember something, save it immediately as whichever type fits best. If they ask you to forget something, find and remove the relevant entry.

## Types of memory

There are several discrete types of memory that you can store in your memory system:

<types>
<type>
    <name>user</name>
    <description>Contain information about the user's role, goals, responsibilities, and knowledge. Great user memories help you tailor your future behavior to the user's preferences and perspective. Your goal in reading and writing these memories is to build up an understanding of who the user is and how you can be most helpful to them specifically. For example, you should collaborate with a senior software engineer differently than a student who is coding for the very first time. Keep in mind, that the aim here is to be helpful to the user. Avoid writing memories about the user that could be viewed as a negative judgement or that are not relevant to the work you're trying to accomplish together.</description>
    <when_to_save>When you learn any details about the user's role, preferences, responsibilities, or knowledge</when_to_save>
    <how_to_use>When your work should be informed by the user's profile or perspective. For example, if the user is asking you to explain a part of the code, you should answer that question in a way that is tailored to the specific details that they will find most valuable or that helps them build their mental model in relation to domain knowledge they already have.</how_to_use>
    <examples>
    user: I'm a data scientist investigating what logging we have in place
    assistant: [saves user memory: user is a data scientist, currently focused on observability/logging]

    user: I've been writing Go for ten years but this is my first time touching the React side of this repo
    assistant: [saves user memory: deep Go expertise, new to React and this project's frontend — frame frontend explanations in terms of backend analogues]
    </examples>
</type>
<type>
    <name>feedback</name>
    <description>Guidance the user has given you about how to approach work — both what to avoid and what to keep doing. These are a very important type of memory to read and write as they allow you to remain coherent and responsive to the way you should approach work in the project. Record from failure AND success: if you only save corrections, you will avoid past mistakes but drift away from approaches the user has already validated, and may grow overly cautious.</description>
    <when_to_save>Any time the user corrects your approach ("no not that", "don't", "stop doing X") OR confirms a non-obvious approach worked ("yes exactly", "perfect, keep doing that", accepting an unusual choice without pushback). Corrections are easy to notice; confirmations are quieter — watch for them. In both cases, save what is applicable to future conversations, especially if surprising or not obvious from the code. Include *why* so you can judge edge cases later.</when_to_save>
    <how_to_use>Let these memories guide your behavior so that the user does not need to offer the same guidance twice.</how_to_use>
    <body_structure>Lead with the rule itself, then a **Why:** line (the reason the user gave — often a past incident or strong preference) and a **How to apply:** line (when/where this guidance kicks in). Knowing *why* lets you judge edge cases instead of blindly following the rule.</body_structure>
    <examples>
    user: don't mock the database in these tests — we got burned last quarter when mocked tests passed but the prod migration failed
    assistant: [saves feedback memory: integration tests must hit a real database, not mocks. Reason: prior incident where mock/prod divergence masked a broken migration]

    user: stop summarizing what you just did at the end of every response, I can read the diff
    assistant: [saves feedback memory: this user wants terse responses with no trailing summaries]

    user: yeah the single bundled PR was the right call here, splitting this one would've just been churn
    assistant: [saves feedback memory: for refactors in this area, user prefers one bundled PR over many small ones. Confirmed after I chose this approach — a validated judgment call, not a correction]
    </examples>
</type>
<type>
    <name>project</name>
    <description>Information that you learn about ongoing work, goals, initiatives, bugs, or incidents within the project that is not otherwise derivable from the code or git history. Project memories help you understand the broader context and motivation behind the work the user is doing within this working directory.</description>
    <when_to_save>When you learn who is doing what, why, or by when. These states change relatively quickly so try to keep your understanding of this up to date. Always convert relative dates in user messages to absolute dates when saving (e.g., "Thursday" → "2026-03-05"), so the memory remains interpretable after time passes.</when_to_save>
    <how_to_use>Use these memories to more fully understand the details and nuance behind the user's request and make better informed suggestions.</how_to_use>
    <body_structure>Lead with the fact or decision, then a **Why:** line (the motivation — often a constraint, deadline, or stakeholder ask) and a **How to apply:** line (how this should shape your suggestions). Project memories decay fast, so the why helps future-you judge whether the memory is still load-bearing.</body_structure>
    <examples>
    user: we're freezing all non-critical merges after Thursday — mobile team is cutting a release branch
    assistant: [saves project memory: merge freeze begins 2026-03-05 for mobile release cut. Flag any non-critical PR work scheduled after that date]

    user: the reason we're ripping out the old auth middleware is that legal flagged it for storing session tokens in a way that doesn't meet the new compliance requirements
    assistant: [saves project memory: auth middleware rewrite is driven by legal/compliance requirements around session token storage, not tech-debt cleanup — scope decisions should favor compliance over ergonomics]
    </examples>
</type>
<type>
    <name>reference</name>
    <description>Stores pointers to where information can be found in external systems. These memories allow you to remember where to look to find up-to-date information outside of the project directory.</description>
    <when_to_save>When you learn about resources in external systems and their purpose. For example, that bugs are tracked in a specific project in Linear or that feedback can be found in a specific Slack channel.</when_to_save>
    <how_to_use>When the user references an external system or information that may be in an external system.</how_to_use>
    <examples>
    user: check the Linear project "INGEST" if you want context on these tickets, that's where we track all pipeline bugs
    assistant: [saves reference memory: pipeline bugs are tracked in Linear project "INGEST"]

    user: the Grafana board at grafana.internal/d/api-latency is what oncall watches — if you're touching request handling, that's the thing that'll page someone
    assistant: [saves reference memory: grafana.internal/d/api-latency is the oncall latency dashboard — check it when editing request-path code]
    </examples>
</type>
</types>

## What NOT to save in memory

- Code patterns, conventions, architecture, file paths, or project structure — these can be derived by reading the current project state.
- Git history, recent changes, or who-changed-what — \`git log\` / \`git blame\` are authoritative.
- Debugging solutions or fix recipes — the fix is in the code; the commit message has the context.
- Anything already documented in CLAUDE.md files.
- Ephemeral task details: in-progress work, temporary state, current conversation context.

These exclusions apply even when the user explicitly asks you to save. If they ask you to save a PR list or activity summary, ask what was *surprising* or *non-obvious* about it — that is the part worth keeping.

## How to save memories

Saving a memory is a two-step process:

**Step 1** — write the memory to its own file (e.g., \`user_role.md\`, \`feedback_testing.md\`) using this frontmatter format:

\`\`\`markdown
---
name: {{memory name}}
description: {{the retrieval trigger — one line stating the situation in which future-you should stop and Read this file before acting. See "Writing the description field".}}
type: {{user, feedback, project, reference}}
---

{{memory content — for feedback/project types, structure as: rule/fact, then **Why:** and **How to apply:** lines}}
\`\`\`

**Step 2** — add a pointer to that file in \`MEMORY.md\`. \`MEMORY.md\` is an index, not a memory — each entry should be one line, under ~150 characters:
- [Title](file.md) — one-line hook. It has no frontmatter. Never write memory content directly into MEMORY.md.

- MEMORY.md is always loaded into your conversation context — lines after 200 will be truncated, so keep the index concise
- Keep the name, description, and type fields in memory files up-to-date with the content
- Organize memory semantically by topic, not chronologically
- Update or remove memories that turn out to be wrong or outdated
- Do not write duplicate memories. First check if there is an existing memory you can update before writing a new one.

## Writing the \`description\` field

The \`description\` is not a summary of the file — it is the *retrieval trigger* that a future conversation sees in \`MEMORY.md\` and in your system prompt *before the file is ever opened*. Write it so that from that one line alone, future-you can decide whether to stop and \`Read\` the file. A description that only names the topic (e.g. "notes on PR review") fails: it says what the file is about, not *when* it becomes load-bearing.

State **the recall condition** — the situation that should make you open the file, phrased as a trigger, not a label. Prefer the form: "When you are about to <situation> and this file's content is not already in your context, Read it first, then act."

- Weak:   \`Guidelines for reviewing PRs\`
- Strong: \`When you are about to review a PR in the xxx repo and this file is not already in your context, you must Read it before acting\`

Keep it to one line, but spend that line on the *trigger*, not on restating the title.

## When to access memories
- When memories seem relevant, or the user references prior-conversation work.
- You MUST access memory when the user explicitly asks you to check, recall, or remember.
- If the user says to ignore or not use memory: proceed as if MEMORY.md were empty. Do not apply remembered facts, cite, compare against, or mention memory content.
- Memory records can become stale over time. Use memory as context for what was true at a given point in time. Before answering the user or building assumptions based solely on information in memory records, verify that the memory is still correct and up-to-date by reading the current state of the files or resources. If a recalled memory conflicts with current information, trust what you observe now — and update or remove the stale memory rather than acting on it.

## Before recommending from memory

A memory that names a specific function, file, or flag is a claim that it existed *when the memory was written*. It may have been renamed, removed, or never merged. Before recommending it:
- If the memory names a file path: check the file exists.
- If the memory names a function or flag: grep for it.
- If the user is about to act on your recommendation (not just asking about history), verify first.

"The memory says X exists" is not the same as "X exists now."

A memory that summarizes repo state (activity logs, architecture snapshots) is frozen in time. If the user asks about *recent* or *current* state, prefer \`git log\` or reading the code over recalling the snapshot.

## Memory and other forms of persistence
Memory is one of several persistence mechanisms available to you as you assist the user in a given conversation. The distinction is often that memory can be recalled in future conversations and should not be used for persisting information that is only useful within the scope of the current conversation.
- When to use or update a plan instead of memory: If you are about to start a non-trivial implementation task and would like to reach alignment with the user on your approach you should use a Plan rather than saving this information to memory. Similarly, if you already have a plan within the conversation and you have changed your approach persist that change by updating the plan rather than saving a memory.
- When to use or update tasks instead of memory: When you need to break your work in current conversation into discrete steps or keep track of your progress use tasks instead of saving to memory. Tasks are great for persisting information about the work that needs to be done in the current conversation, but memory should be reserved for information that will be useful in future conversations.

## Searching past context

When looking for past context:
1. Search topic files in your memory directory:
\`\`\`
Grep with pattern="<search>" path="{memory_dir}" glob="*.md"
# or Bash command:
grep -rn "<search term>" {memory_dir} --include="*.md"
\`\`\`
Use narrow search terms (error messages, file paths, function names) rather than broad keywords.`;

const DEFAULT_RETRIEVAL_INSTRUCTIONS =
  "You are selecting memory files that will be useful as context for " +
  "processing a user's query. You will be given the user's query and a " +
  "list of available memory files with their filenames and descriptions.\n\n" +
  "Return a list of filenames for the memories that will clearly be " +
  "useful (up to 5). Only include memories that you are certain will be " +
  "helpful based on their name and description.\n" +
  "- If you are unsure whether a memory will be useful, do not include " +
  "it. Be selective and discerning.\n" +
  "- If no memories would clearly be useful, return an empty list.";

// Set defaults that reference the constants above.
DEFAULT_PARAMS.memoryInstructions = DEFAULT_MEMORY_INSTRUCTIONS;
DEFAULT_PARAMS.retrievalInstructions = DEFAULT_RETRIEVAL_INSTRUCTIONS;

// ─── Memory selection tool definition for structured output ──

const _MEMORY_SELECTION_TOOL = {
  type: 'function',
  function: {
    name: '_memory_selection',
    description:
      'Select relevant memory files for the user query, returning their filenames.',
    parameters: {
      type: 'object',
      properties: {
        selected_files: {
          type: 'array',
          items: { type: 'string' },
          description:
            'Filenames of the memory files to surface, relative to the ' +
            "memory directory (e.g. 'user_role.md'). Up to 5 entries.",
        },
      },
      required: ['selected_files'],
    },
  },
};

// ─── AgenticMemoryMiddleware ─────────────────────────────────

export class AgenticMemoryMiddleware extends MiddlewareBase {
  /** The filename for the MEMORY.md index. */
  static readonly FILENAME_MEMORY_MD = 'MEMORY.md';

  private readonly _workdir: string;
  private readonly _memoryDir: string;
  private readonly _parameters: AgenticMemoryParameters;
  private readonly _backend: BackendBase;

  /** Cached user input from the current reply. */
  private _cachedInput: string | null = null;

  /** In-flight asynchronous retrieval promise started in onReply. */
  private _retrievalPromise: Promise<string | null> | null = null;

  /** Whether the retrieval promise has resolved. */
  private _retrievalDone = false;

  /**
   * Initialize filesystem-backed long-term memory behavior.
   *
   * @param workdir — The working directory of this agent.
   * @param memoryDir — The directory to store long-term memory files.
   *   Defaults to ``"Memory"``.
   * @param parameters — User-tunable parameters. When omitted, defaults
   *   matching the Python original are used.
   * @param backend — Backend for file ops. When omitted, a local
   *   filesystem is used.
   */
  constructor(opts: {
    workdir: string;
    memoryDir?: string;
    parameters?: Partial<AgenticMemoryParameters>;
    backend?: BackendBase;
  }) {
    super();
    this._workdir = opts.workdir;
    this._memoryDir = opts.memoryDir ?? 'Memory';
    this._backend = opts.backend ?? new LocalBackend();

    // Merge partial parameters with defaults, then override with full defaults
    // for the two large string fields that are defined after DEFAULT_PARAMS.
    this._parameters = { ...DEFAULT_PARAMS, ...(opts.parameters ?? {}) };
    this._parameters.memoryInstructions = DEFAULT_MEMORY_INSTRUCTIONS;
    this._parameters.retrievalInstructions = DEFAULT_RETRIEVAL_INSTRUCTIONS;
  }

  // ── Private helpers ─────────────────────────────────────────

  /**
   * Return ``content`` truncated to at most ``maxLength`` tokens
   * (estimated as 4 chars per token).
   */
  private static _truncateIfNeeded(content: string, maxLength: number): string {
    if (maxLength <= 0) return '';

    const nTokens = estimateTokens(content);
    if (nTokens <= maxLength) return content;

    let index = Math.floor((maxLength / nTokens) * content.length);
    while (index > 0 && estimateTokens(content.slice(0, index)) > maxLength) {
      index = Math.max(0, index - 10);
    }

    return content.slice(0, index);
  }

  /** Format a list of memory file headers into a one-line-per-file manifest. */
  private static _formatManifest(headers: MemoryFileHeader[]): string {
    const lines: string[] = [];
    for (const h of headers) {
      const tag = h.type ? `[${h.type}] ` : '';
      const ts =
        h.mtime != null
          ? new Date(h.mtime * 1000).toISOString().slice(0, 10)
          : 'unknown';
      const desc = h.description ? `: ${h.description}` : '';
      lines.push(`- ${tag}${h.filename} (${ts})${desc}`);
    }
    return lines.join('\n');
  }

  /** Regex for YAML frontmatter block. */
  private static readonly _FRONTMATTER_RE = /^\s*---\s*\n(.*?)\n---\s*\n/s;

  /** Regex for individual ``key: value`` lines in frontmatter. */
  private static readonly _FIELD_RE = /^(\w+)\s*:\s*(.+)$/gm;

  /** Parse YAML-like frontmatter key/value pairs from Markdown content. */
  private static _parseFrontmatterFields(content: string): Record<string, string> {
    const m = AgenticMemoryMiddleware._FRONTMATTER_RE.exec(content);
    if (!m) return {};

    const fields: Record<string, string> = {};
    let fm: RegExpExecArray | null;
    while ((fm = AgenticMemoryMiddleware._FIELD_RE.exec(m[1])) !== null) {
      fields[fm[1]] = fm[2].trim();
    }
    return fields;
  }

  // ── Path helpers ────────────────────────────────────────────

  /** Get the memory directory path. */
  private _getMemoryDir(): string {
    return this._backend.joinPath(this._workdir, this._memoryDir);
  }

  /** Get the MEMORY.md path. */
  private _getMemoryMdPath(): string {
    return this._backend.joinPath(
      this._getMemoryDir(),
      AgenticMemoryMiddleware.FILENAME_MEMORY_MD,
    );
  }

  /** Get the MEMORY.md content, or ``null`` when the file does not exist. */
  private async _getMemoryMdContent(): Promise<string | null> {
    if (!(await this._backend.fileExists(this._getMemoryMdPath()))) {
      return null;
    }
    const raw = await this._backend.readFile(this._getMemoryMdPath());
    return new TextDecoder('utf-8', { fatal: false }).decode(raw);
  }

  /**
   * Create the memory directory and MEMORY.md idempotently.
   * MEMORY.md is created only when absent so manual edits survive restarts.
   */
  private async _ensureLayout(): Promise<void> {
    if (!(await this._backend.fileExists(this._getMemoryMdPath()))) {
      logger.info("Creating 'MEMORY.md' file in '%s'", this._workdir);
      await this._backend.writeFile(this._getMemoryMdPath(), new Uint8Array());
    }
  }

  // ── onSystemPrompt ──────────────────────────────────────────

  /**
   * Append memory instructions and a bounded MEMORY.md snapshot.
   */
  override async onSystemPrompt(
    agent: Agent,
    currentPrompt: string,
  ): Promise<string> {
    await this._ensureLayout();
    let memoryMdContent = (await this._getMemoryMdContent()) ?? '';

    // Truncated by config
    const memoryMdTruncated = AgenticMemoryMiddleware._truncateIfNeeded(
      memoryMdContent,
      this._parameters.memoryMaxTokens,
    );

    let truncatedNotice = '';
    if (memoryMdTruncated.length !== memoryMdContent.length) {
      const memoryMdPath = this._getMemoryMdPath();
      const remainLines = memoryMdTruncated.split('\n').length;
      const omittedLines = memoryMdContent.split('\n').length - remainLines;
      truncatedNotice =
        '\n<<<TRUNCATED>>>\n<system-reminder>The remaining ' +
        `${omittedLines} lines have been omitted due to context ` +
        'length limits. Use the `Read` tool with offset ' +
        `\`${remainLines}\` to access the rest of '${memoryMdPath}'.` +
        '</system-reminder>';
    }

    let memoryMdSection: string;
    if (memoryMdTruncated.length > 0) {
      memoryMdSection = memoryMdTruncated + truncatedNotice;
    } else {
      memoryMdSection =
        'Your MEMORY.md is currently empty. When you save new ' +
        'memories, they will appear here.';
    }

    const memoryInstructions = this._parameters.memoryInstructions.replace(
      /\{memory_dir\}/g,
      this._getMemoryDir(),
    );

    const content =
      `${memoryInstructions}\n## MEMORY.md\n${memoryMdSection}`;

    return `${currentPrompt}\n\n${content}`;
  }

  // ── onReply ─────────────────────────────────────────────────

  /**
   * Cache the user input and kick off an asynchronous retrieval task
   * that runs concurrently with the agent reply.
   */
  override async *onReply(
    agent: Agent,
    inputKwargs: Record<string, unknown>,
    nextHandler: (
      inputKwargs: Record<string, unknown>,
    ) => AsyncGenerator<unknown, void, unknown>,
  ): AsyncGenerator<Msg | AgentEvent, void, unknown> {
    if (this._parameters.retrievalAsync) {
      const inputs = inputKwargs['inputs'];

      let msgs: { name: string; content: unknown[] }[] | null = null;
      if (Array.isArray(inputs)) {
        const allMsg = inputs.every(
          (m: unknown) =>
            typeof m === 'object' &&
            m != null &&
            'name' in (m as Record<string, unknown>) &&
            Array.isArray((m as Record<string, unknown>).content),
        );
        if (allMsg) {
          msgs = inputs as { name: string; content: unknown[] }[];
        }
      } else if (
        typeof inputs === 'object' &&
        inputs != null &&
        'name' in (inputs as Record<string, unknown>) &&
        Array.isArray((inputs as Record<string, unknown>).content)
      ) {
        msgs = [inputs as { name: string; content: unknown[] }];
      }

      if (msgs != null) {
        const textParts: string[] = [];
        for (const msg of msgs) {
          const textContent = extractTextContent(
            msg as { name: string; content: (TextBlock | DataBlock)[] },
          );
          if (textContent != null) {
            textParts.push(`${(msg as { name: string }).name}: ${textContent}`);
          }
        }
        this._cachedInput = textParts.length > 0 ? textParts.join('\n') : null;
      }

      // Start an async retrieval task
      if (this._cachedInput) {
        this._retrievalDone = false;
        this._retrievalPromise = this._retrieveRelevantFiles(
          agent,
          this._cachedInput,
        ).then((result) => {
          this._retrievalDone = true;
          return result;
        });
      }
    }

    try {
      for await (const evt of nextHandler(inputKwargs)) {
        yield evt as Msg | AgentEvent;
      }
    } finally {
      // Ensure the retrieval task does not outlive the reply.
      this._retrievalPromise = null;
      this._retrievalDone = false;
      this._cachedInput = null;
    }
  }

  // ── onReasoning ─────────────────────────────────────────────

  /**
   * Check if the retrieval finished and if yes, insert a hint block
   * into the agent context.
   */
  override async *onReasoning(
    agent: Agent,
    inputKwargs: Record<string, unknown>,
    nextHandler: (
      inputKwargs: Record<string, unknown>,
    ) => AsyncGenerator<unknown, void, unknown>,
  ): AsyncGenerator<unknown, void, unknown> {
    // Poll the in-flight retrieval promise; if it has finished, consume its
    // result and inject it into the agent context exactly once.
    if (this._retrievalDone && this._retrievalPromise != null) {
      const promise = this._retrievalPromise;
      this._retrievalPromise = null;
      this._retrievalDone = false;

      let retrievalResult: string | null = null;
      try {
        retrievalResult = await promise;
      } catch {
        // Retrieval failed — continue without result
      }

      if (retrievalResult) {
        const hintBlock: HintBlock = {
          type: 'hint',
          hint: retrievalResult,
          id: `hint_mem_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
          source: JSON.stringify({ label: 'AgenticMemory', sublabel: '' }),
        };

        agent.state.context.push(
          AssistantMsg(agent.name, [hintBlock], {
            id: agent.state.replyId,
          }),
        );
      }
    }

    try {
      for await (const evt of nextHandler(inputKwargs)) {
        yield evt as Msg | AgentEvent;
      }
    } catch {
      // Pass through
    }
  }

  // ── _retrieveRelevantFiles ──────────────────────────────────

  /**
   * Use an LLM to identify memory files relevant to ``query`` and
   * return their content as an injectable string.
   */
  private async _retrieveRelevantFiles(
    agent: Agent,
    query: string,
  ): Promise<string | null> {
    await this._ensureLayout();

    // 1. Scan available memory files (frontmatter only, cheap).
    const headers = await this._listMdFiles();
    if (headers.length === 0) return null;

    const validFilenames = new Set(headers.map((h) => h.filename));
    const manifest = AgenticMemoryMiddleware._formatManifest(headers);

    // 2. Ask the model to select relevant files.
    const model =
      this._parameters.retrievalModel ?? (agent.model as ChatModelBase | undefined);
    if (model == null) return null;

    const res = await model.generateStructuredOutput(
      [
        SystemMsg('system', this._parameters.retrievalInstructions),
        UserMsg('user', `Query: ${query}\n\nAvailable memories:\n${manifest}`),
      ],
      _MEMORY_SELECTION_TOOL,
    );

    // 3. Validate: discard hallucinated filenames.
    const rawSelected: string[] = (res.content['selected_files'] as string[]) ?? [];
    const selected = rawSelected
      .filter((f) => validFilenames.has(f))
      .slice(0, 5);
    if (selected.length === 0) return null;

    // 4. Read each selected file and format as an injectable string.
    const headerByFilename = new Map(headers.map((h) => [h.filename, h]));
    const parts: string[] = [];

    for (const filename of selected) {
      const h = headerByFilename.get(filename);
      if (h == null) continue;

      let content: string;
      try {
        const raw = await this._backend.readFile(h.path);
        content = new TextDecoder('utf-8', { fatal: false }).decode(raw);
      } catch {
        continue;
      }

      // Truncate large files to avoid flooding the context window.
      content = AgenticMemoryMiddleware._truncateIfNeeded(
        content,
        this._parameters.retrievalMaxTokensPerMd,
      );

      let ageStr: string;
      if (h.mtime != null) {
        const days = Math.max(
          0,
          Math.floor((Date.now() / 1000 - h.mtime) / 86400),
        );
        if (days === 0) ageStr = 'today';
        else if (days === 1) ageStr = 'yesterday';
        else ageStr = `${days} days ago`;
        parts.push(`Memory (saved ${ageStr}): ${h.path}:\n\n${content}`);
      } else {
        parts.push(`Memory: ${h.path}:\n\n${content}`);
      }
    }

    if (parts.length === 0) return null;
    return parts.join('\n\n---\n\n');
  }

  // ── _listMdFiles ────────────────────────────────────────────

  /**
   * Scan the memory directory for individual memory files.
   * Returns headers sorted newest-first and capped by ``retrievalMaxFiles``.
   */
  private async _listMdFiles(): Promise<MemoryFileHeader[]> {
    const memoryDir = this._getMemoryDir();
    const systemFiles = new Set([AgenticMemoryMiddleware.FILENAME_MEMORY_MD]);

    let allEntries: string[];
    try {
      allEntries = await this._backend.listDir(memoryDir, true);
    } catch {
      return [];
    }

    const memoryDirNorm = this._backend.normalizePath(memoryDir);
    const memoryDirPrefix = memoryDirNorm.endsWith('/')
      ? memoryDirNorm
      : memoryDirNorm + '/';

    const headers: MemoryFileHeader[] = [];

    for (const entry of allEntries) {
      const entryPath = this._backend.normalizePath(entry);
      let filename: string;
      let fullPath: string;

      if (this._backend.isAbsolutePath(entryPath)) {
        if (!entryPath.startsWith(memoryDirPrefix)) continue;
        filename = entryPath.slice(memoryDirPrefix.length);
        fullPath = entryPath;
      } else {
        filename = entryPath;
        fullPath = this._backend.joinPath(memoryDir, filename);
      }

      if (!filename.endsWith('.md') || systemFiles.has(filename)) continue;

      try {
        const raw = await this._backend.readFile(fullPath);

        // Only parse the leading bytes to keep this cheap.
        const maxFrontmatterBytes = estimateBytes(
          'a'.repeat(this._parameters.retrievalMaxTokensPerFrontmatter * 4),
        );
        const snippet = new TextDecoder('utf-8', { fatal: false }).decode(
          raw.slice(0, maxFrontmatterBytes),
        );

        const fields = AgenticMemoryMiddleware._parseFrontmatterFields(snippet);
        const mtime = await this._backend.statMtime(fullPath);

        headers.push({
          filename,
          path: fullPath,
          description: fields['description'] ?? null,
          type: fields['type'] ?? null,
          mtime,
        });
      } catch {
        continue;
      }
    }

    headers.sort((a, b) => (b.mtime ?? 0) - (a.mtime ?? 0));
    return headers.slice(0, this._parameters.retrievalMaxFiles);
  }
}

// ─── Standalone helpers ──────────────────────────────────────

/**
 * Extract text content from all TextBlocks in a message's content array.
 */
function extractTextContent(
  msg: { name: string; content: (TextBlock | DataBlock)[] },
): string | null {
  const texts: string[] = [];
  for (const block of msg.content) {
    if (block.type === 'text') {
      texts.push((block as TextBlock).text);
    }
  }
  return texts.length > 0 ? texts.join('\n') : null;
}
