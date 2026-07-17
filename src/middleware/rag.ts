/**
 * RAGMiddleware — knowledge-base search integrated into the agent loop.
 * Port of agentscope.middleware._rag
 *
 * Two modes:
 * - "agentic": exposes a search_knowledge tool for the agent to call.
 * - "static": automatically injects search results on the first reasoning
 *   step of each reply.
 */

import { EventType } from '../types/event.js';
import type { HintBlockEvent } from '../types/event.js';
import type { TextBlock, DataBlock } from '../types/content-block.js';
import { ToolResultState } from '../types/content-block.js';
import { ToolChunk } from '../tool/response.js';
import { ToolBase } from '../tool/base.js';
import { MiddlewareBase, type Agent } from './base.js';
import type { Msg } from '../message/msg.js';
import { AssistantMsg } from '../message/msg.js';
import type { AgentEvent } from '../types/event.js';

// ─── Logger ──────────────────────────────────────────────────

const logger = {
  warn: (msg: string, ...args: unknown[]) => {
    console.warn(`[island-agent] ${msg}`, ...args);
  },
  exception: (msg: string, ...args: unknown[]) => {
    console.error(`[island-agent] ${msg}`, ...args);
  },
};

// ─── Type stubs (defined fully in later phases) ──────────────

/** Minimal KnowledgeBase stub (Phase 13 defines the full type). */
export interface KnowledgeBase {
  name: string;
  description: string;
  search(
    queries: (string | TextBlock | DataBlock)[],
    topK: number,
    scoreThreshold?: number | null,
  ): Promise<VectorSearchResult[]>;
}

/** Minimal search result stub (Phase 13). */
export interface VectorSearchResult {
  score: number;
  chunk: {
    source: string;
    content: TextBlock | DataBlock;
  };
}

/** Minimal permission stub (Phase 8). */
export interface PermissionDecision {
  behavior: 'allow' | 'deny' | 'ask';
  message: string;
}

// ─── Constants ───────────────────────────────────────────────

const _DEFAULT_HINT_TEMPLATE = [
  '<system-reminder>The following content is retrieved from the ',
  'knowledge base(s) and may be helpful for the current ',
  'request:\n<content>{context}</content></system-reminder>',
].join('');

const _HINT_SOURCE = JSON.stringify({
  label: 'KnowledgeBase',
  sublabel: '',
});

// ─── SearchParams ────────────────────────────────────────────

export interface SearchParams {
  /** The query string to search knowledge bases with. */
  query: string;
  /**
   * Optional subset of knowledge bases to query, by name.
   * When omitted, every equipped knowledge base is searched.
   */
  knowledgeBases?: string[] | null;
}

// ─── SearchConfig (tunable parameters for RAGMiddleware) ────

export interface RAGConfig {
  /** "agentic" (default) or "static" */
  mode?: 'agentic' | 'static';
  /** Max chunks returned per search (1-50, default 5) */
  topK?: number;
  /** Min similarity score; null disables filtering */
  scoreThreshold?: number | null;
  /** Emit HintBlockEvent in static mode (default true) */
  emitHintEvent?: boolean;
  /** Persist hint in agent context (default false) */
  persistHint?: boolean;
  /** Hint template with {context} placeholder */
  hintTemplate?: string;
}

// ─── _SearchKnowledgeTool ────────────────────────────────────

export class SearchKnowledgeTool extends ToolBase {
  readonly _knowledgeBases: KnowledgeBase[];
  readonly _topK: number;
  readonly _scoreThreshold: number | null;

  constructor(
    knowledgeBases: KnowledgeBase[],
    topK: number,
    scoreThreshold: number | null,
  ) {
    super();
    this._knowledgeBases = knowledgeBases;
    this._topK = topK;
    this._scoreThreshold = scoreThreshold;
    this.name = 'search_knowledge';
    this.description = this._buildDescription();
    this.isReadOnly = true;
    this.isConcurrencySafe = true;
  }

  private _buildDescription(): string {
    const lines: string[] = [
      'Search the agent\'s equipped knowledge bases by semantic similarity.',
      '',
      '## Equipped Knowledge Bases',
    ];
    if (this._knowledgeBases.length > 0) {
      lines.push(
        `The agent has ${this._knowledgeBases.length} knowledge base(s):`,
      );
      for (const kb of this._knowledgeBases) {
        lines.push(`- **${kb.name}**: ${kb.description}`);
      }
    } else {
      lines.push('No knowledge bases are currently equipped.');
    }
    return lines.join('\n');
  }

  override async checkPermissions(
    _toolInput: Record<string, unknown>,
    _context: unknown,
  ): Promise<PermissionDecision> {
    return { behavior: 'allow', message: 'Knowledge-base search is read-only.' };
  }

  override async call(
    kwargs: Record<string, unknown>,
  ): Promise<ToolChunk> {
    const query = kwargs['query'] as string | undefined;
    const knowledgeBases = kwargs['knowledgeBases'] as string[] | null | undefined;

    if (!query) {
      return new ToolChunk({
        content: [{ type: 'text', text: 'No query provided.', id: '' }],
        state: ToolResultState.ERROR,
        isLast: true,
      });
    }

    let targets: KnowledgeBase[];
    if (knowledgeBases == null) {
      targets = [...this._knowledgeBases];
    } else {
      const wanted = new Set(knowledgeBases);
      targets = this._knowledgeBases.filter((kb) => wanted.has(kb.name));
    }

    if (targets.length === 0) {
      return new ToolChunk({
        content: [{ type: 'text', text: 'No relevant content found.', id: '' }],
        state: ToolResultState.SUCCESS,
        isLast: true,
      });
    }

    try {
      const results = await searchAcross(
        targets,
        [query],
        this._topK,
        this._scoreThreshold,
      );
      const blocks = formatResults(results);
      if (blocks.length === 0) {
        return new ToolChunk({
          content: [{ type: 'text', text: 'No relevant content found.', id: '' }],
          state: ToolResultState.SUCCESS,
          isLast: true,
        });
      }
      return new ToolChunk({
        content: blocks,
        state: ToolResultState.SUCCESS,
        isLast: true,
      });
    } catch (e) {
      logger.exception('search_knowledge failed.');
      return new ToolChunk({
        content: [{ type: 'text', text: `Search failed: ${e}`, id: '' }],
        state: ToolResultState.ERROR,
        isLast: true,
      });
    }
  }
}

// ─── Shared helpers ─────────────────────────────────────────

/**
 * Search every knowledge base concurrently and merge the results.
 */
export async function searchAcross(
  knowledgeBases: KnowledgeBase[],
  queries: (string | TextBlock | DataBlock)[],
  topK: number,
  scoreThreshold: number | null,
): Promise<VectorSearchResult[]> {
  if (queries.length === 0 || knowledgeBases.length === 0) {
    return [];
  }

  const perKB = await Promise.all(
    knowledgeBases.map((kb) =>
      kb.search(queries, topK, scoreThreshold ?? undefined),
    ),
  );

  const merged: VectorSearchResult[] = [];
  for (const results of perKB) {
    merged.push(...results);
  }
  merged.sort((a, b) => b.score - a.score);
  return merged.slice(0, topK);
}

/**
 * Render search results as a numbered, cited list of blocks.
 */
export function formatResults(
  results: VectorSearchResult[],
): (TextBlock | DataBlock)[] {
  const entries: (TextBlock | DataBlock)[] = [];
  const last = results.length;

  for (let i = 0; i < results.length; i++) {
    const result = results[i];
    const index = i + 1;
    const prefix = `[${index}] (source: ${result.chunk.source})\n`;

    // Deep clone the content block
    const block = { ...result.chunk.content };
    block.id = block.id; // preserve id

    if (block.type === 'text') {
      entries.push({
        type: 'text',
        text: prefix + (block as TextBlock).text,
        id: '', // fresh id
      } as TextBlock);
    } else {
      entries.push({ type: 'text', text: prefix, id: '' } as TextBlock);
      entries.push({ ...block } as DataBlock);
    }

    if (index !== last) {
      entries.push({ type: 'text', text: '\n\n', id: '' } as TextBlock);
    }
  }

  // Coalesce adjacent text blocks
  const merged: (TextBlock | DataBlock)[] = [];
  for (const entry of entries) {
    if (
      entry.type === 'text'
      && merged.length > 0
      && merged[merged.length - 1].type === 'text'
    ) {
      const lastText = merged[merged.length - 1] as TextBlock;
      lastText.text += (entry as TextBlock).text;
    } else {
      merged.push(entry);
    }
  }
  return merged;
}

/**
 * Wrap formatted search results in a hint template.
 */
export function wrapHint(
  template: string,
  blocks: (TextBlock | DataBlock)[],
): string | (TextBlock | DataBlock)[] {
  if (blocks.every((b) => b.type === 'text')) {
    const joined = (blocks as TextBlock[]).map((b) => b.text).join('\n');
    return template.replace('{context}', joined);
  }

  // Mixed (text + data blocks) — split template
  const [prefix, end] = template.split('{context}', 2);
  const wrapped: (TextBlock | DataBlock)[] = [...blocks];

  if (prefix && wrapped.length > 0) {
    if (wrapped[0].type === 'text') {
      (wrapped[0] as TextBlock).text = prefix + (wrapped[0] as TextBlock).text;
    } else {
      wrapped.unshift({ type: 'text', text: prefix, id: '' });
    }
  }
  if (end) {
    const last = wrapped[wrapped.length - 1];
    if (last.type === 'text') {
      (last as TextBlock).text += end;
    } else {
      wrapped.push({ type: 'text', text: end, id: '' });
    }
  }
  return wrapped;
}

// ─── RAGMiddleware ───────────────────────────────────────────

export class RAGMiddleware extends MiddlewareBase {
  readonly _knowledgeBases: KnowledgeBase[];
  readonly _config: Required<RAGConfig>;
  _cachedInputs: (TextBlock | DataBlock)[] | null = null;

  constructor(
    knowledgeBases: KnowledgeBase[],
    config?: RAGConfig,
  ) {
    super();
    this._knowledgeBases = knowledgeBases;
    this._config = {
      mode: config?.mode ?? 'agentic',
      topK: config?.topK ?? 5,
      scoreThreshold: config?.scoreThreshold ?? null,
      emitHintEvent: config?.emitHintEvent ?? true,
      persistHint: config?.persistHint ?? false,
      hintTemplate: config?.hintTemplate ?? _DEFAULT_HINT_TEMPLATE,
    };
  }

  // ── listTools ─────────────────────────────────────────────

  override async listTools(): Promise<ToolBase[]> {
    if (this._config.mode === 'agentic') {
      return [
        new SearchKnowledgeTool(
          this._knowledgeBases,
          this._config.topK,
          this._config.scoreThreshold,
        ),
      ];
    }
    return [];
  }

  // ── onReply ───────────────────────────────────────────────

  override async *onReply(
    agent: Agent,
    inputKwargs: Record<string, unknown>,
    nextHandler: (inputKwargs: Record<string, unknown>) => AsyncGenerator<unknown, void, unknown>,
  ): AsyncGenerator<Msg | AgentEvent, void, unknown> {
    // Cache inputs for static-mode search (onReasoning runs after the
    // agent has consumed the inputs, so they're gone from context).
    const inputs = inputKwargs['inputs'];

    if (inputs != null) {
      const msgs: { name: string; content: (TextBlock | DataBlock)[] }[] = [];
      if (Array.isArray(inputs)) {
        for (const m of inputs as { name: string; content: unknown[] }[]) {
          if (m.name && Array.isArray(m.content)) {
            msgs.push(m as { name: string; content: (TextBlock | DataBlock)[] });
          }
        }
      } else if (typeof inputs === 'object' && inputs !== null) {
        const m = inputs as { name: string; content: unknown[] };
        if (m.name && Array.isArray(m.content)) {
          msgs.push(m as { name: string; content: (TextBlock | DataBlock)[] });
        }
      }

      const blocks: (TextBlock | DataBlock)[] = [];
      for (const msg of msgs) {
        if (!msg.content || msg.content.length === 0) continue;
        const speaker = `${msg.name}: `;
        const firstBlock = { ...msg.content[0] };
        if (firstBlock.type === 'text') {
          (firstBlock as TextBlock).text = speaker + (firstBlock as TextBlock).text;
        } else {
          blocks.push({ type: 'text', text: speaker, id: '' } as TextBlock);
        }
        blocks.push(firstBlock as TextBlock | DataBlock);
        for (let i = 1; i < msg.content.length; i++) {
          blocks.push({ ...msg.content[i] } as TextBlock | DataBlock);
        }
      }
      this._cachedInputs = blocks.length > 0 ? blocks : null;
    }

    try {
      for await (const evt of nextHandler(inputKwargs)) {
        yield evt as Msg | AgentEvent;
      }
    } finally {
      this._cachedInputs = null;
    }
  }

  // ── onReasoning ───────────────────────────────────────────

  override async *onReasoning(
    agent: Agent,
    inputKwargs: Record<string, unknown>,
    nextHandler: (inputKwargs: Record<string, unknown>) => AsyncGenerator<unknown, void, unknown>,
  ): AsyncGenerator<unknown, void, unknown> {
    let hint: { id: string; hint: string | (TextBlock | DataBlock)[]; source: string | null } | null = null;

    if (
      this._config.mode === 'static'
      && agent.state.curIter === 0
      && this._cachedInputs != null
    ) {
      let results: VectorSearchResult[] = [];
      try {
        results = await searchAcross(
          this._knowledgeBases,
          this._cachedInputs,
          this._config.topK,
          this._config.scoreThreshold,
        );
      } catch (e) {
        logger.exception('Knowledge-base search failed; proceeding without matched context.');
      }

      const blocks = formatResults(results);
      if (blocks.length > 0) {
        const hintContent = wrapHint(this._config.hintTemplate, blocks);
        const hintId = `hint_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
        hint = {
          id: hintId,
          hint: hintContent,
          source: _HINT_SOURCE,
        };

        // Inject into agent context
        const hintBlock: import('../types/content-block.js').HintBlock = {
          type: 'hint',
          hint: hintContent,
          id: hintId,
          source: _HINT_SOURCE,
        };
        agent.state.context.push(
          AssistantMsg(agent.name, [hintBlock], { id: agent.state.replyId }),
        );

        if (this._config.emitHintEvent) {
          yield {
            type: EventType.HINT_BLOCK,
            replyId: agent.state.replyId,
            blockId: hintId,
            source: _HINT_SOURCE,
            hint: hintContent,
            id: '',
            createdAt: new Date().toISOString(),
            metadata: {},
          } as HintBlockEvent;
        }
      }
    }

    try {
      for await (const evt of nextHandler(inputKwargs)) {
        yield evt;
      }
    } finally {
      // Remove injected hint if persistHint is false
      if (hint != null && !this._config.persistHint) {
        for (let i = agent.state.context.length - 1; i >= 0; i--) {
          const msg = agent.state.context[i];
          if (msg.id !== agent.state.replyId) continue;
          msg.content = msg.content.filter((b: any) => b.id !== hint!.id);
          break;
        }
      }
    }
  }
}
