/**
 * Agent state classes.
 * Port of agentscope.state._state
 */

import { stat } from 'node:fs/promises';
import { generateId } from '../utils/id.js';
import { Task } from './task.js';
import { Msg } from '../message/msg.js';
import {
  TextBlock,
  DataBlock,
  ToolCallBlock,
  ToolResultBlock,
  HintBlock,
  ToolCallState,
  ToolResultState,
} from '../types/content-block.js';
import { PermissionContext } from '../permission/context.js';

// ─── ReadCacheEntry ──────────────────────────────────────────

/**
 * A cached file entry for tool file operations.
 */
export interface ReadCacheEntry {
  /** The lines of the file content. */
  lines: string[];
  /** The modification timestamp (mtimeMs). */
  updatedAt: number;
  /** The size in KB. */
  bytes: number;
  /** The absolute file path. */
  filePath: string;
}

// ─── ToolContext ─────────────────────────────────────────────

/**
 * Tool context, e.g. tool cache for read/write/edit operations.
 */
export class ToolContext {
  /** The maximum number of cached files. */
  maxCacheFiles: number;

  /** The maximum size of the accumulated read file cache (KB). */
  maxCacheBytes: number;

  /** The cache for Read/Write/Edit file tools. */
  readFileCache: ReadCacheEntry[];

  /** The names of the activated tool groups. */
  activatedGroups: string[];

  constructor(opts?: {
    maxCacheFiles?: number;
    maxCacheBytes?: number;
    readFileCache?: ReadCacheEntry[];
    activatedGroups?: string[];
  }) {
    this.maxCacheFiles = opts?.maxCacheFiles ?? 100;
    this.maxCacheBytes = opts?.maxCacheBytes ?? 25000;
    this.readFileCache = opts?.readFileCache ?? [];
    this.activatedGroups = opts?.activatedGroups ?? [];
  }

  /**
   * Get cached file content if still valid.
   */
  async getCache(filePath: string): Promise<ReadCacheEntry | null> {
    for (const entry of this.readFileCache) {
      if (entry.filePath === filePath) {
        try {
          const stats = await stat(filePath);
          if (stats.mtimeMs === entry.updatedAt) {
            return entry;
          } else {
            // Cache is outdated, remove it
            const idx = this.readFileCache.indexOf(entry);
            if (idx >= 0) this.readFileCache.splice(idx, 1);
            return null;
          }
        } catch {
          // File might not exist anymore
          const idx = this.readFileCache.indexOf(entry);
          if (idx >= 0) this.readFileCache.splice(idx, 1);
          return null;
        }
      }
    }
    return null;
  }

  /**
   * Cache file content with LRU eviction.
   */
  async cacheFile(filePath: string, lines: string[]): Promise<void> {
    let updatedAt: number;
    try {
      const stats = await stat(filePath);
      updatedAt = stats.mtimeMs;
    } catch {
      // Cannot get mtime, skip caching
      return;
    }

    // Calculate size in KB
    const newEntryBytes =
      lines.reduce((sum, line) => sum + Buffer.byteLength(line, 'utf-8'), 0) /
      1024;

    // Remove existing cache for this file if present
    this.readFileCache = this.readFileCache.filter(
      (entry) => entry.filePath !== filePath,
    );

    // Evict the oldest entries if exceeding maxCacheFiles
    while (this.readFileCache.length >= this.maxCacheFiles) {
      this.readFileCache.shift();
    }

    // Evict the oldest entries if exceeding maxCacheBytes
    let currentSize = this.readFileCache.reduce(
      (sum, entry) => sum + entry.bytes,
      0,
    );
    while (
      this.readFileCache.length > 0 &&
      currentSize + newEntryBytes > this.maxCacheBytes
    ) {
      const removed = this.readFileCache.shift()!;
      currentSize -= removed.bytes;
    }

    // Add new entry to the end (most recent)
    this.readFileCache.push({
      lines,
      updatedAt,
      bytes: newEntryBytes,
      filePath,
    });
  }

  /**
   * Drop read caches whose paths are not in reservedFilePaths.
   */
  async cleanFileCache(
    reservedFilePaths?: Set<string>,
  ): Promise<void> {
    reservedFilePaths = reservedFilePaths ?? new Set();
    this.readFileCache = this.readFileCache.filter((entry) =>
      reservedFilePaths!.has(entry.filePath),
    );
  }
}

// ─── TaskContext ─────────────────────────────────────────────

/**
 * The task context, holding a list of tasks.
 */
export class TaskContext {
  /** The list of tasks. */
  tasks: Task[];

  constructor(opts?: { tasks?: Task[] }) {
    this.tasks = opts?.tasks ?? [];
  }
}

// ─── AgentState ──────────────────────────────────────────────

/**
 * The agent state that should be saved and loaded from storage.
 */
export class AgentState {
  /** The session id of the agent. */
  sessionId: string;

  /** The compressed summary of the context. */
  summary: string | (TextBlock | DataBlock)[];

  /** The uncompressed conversation context. */
  context: Msg[];

  /** The id of the current reply. */
  replyId: string;

  /** The current iteration of the agent's reasoning-acting loop. */
  curIter: number;

  /** The permission context. */
  permissionContext: PermissionContext;

  /** The tool context (caches etc.). */
  toolContext: ToolContext;

  /** The tasks context. */
  tasksContext: TaskContext;

  /** The middleware context for cross-reply data storage. */
  middleContext: Record<string, unknown>;

  constructor(opts?: {
    sessionId?: string;
    summary?: string | (TextBlock | DataBlock)[];
    context?: Msg[];
    replyId?: string;
    curIter?: number;
    permissionContext?: PermissionContext;
    toolContext?: ToolContext;
    tasksContext?: TaskContext;
    middleContext?: Record<string, unknown>;
  }) {
    this.sessionId = opts?.sessionId ?? generateId();
    this.summary = opts?.summary ?? '';
    this.context = opts?.context ?? [];
    this.replyId = opts?.replyId ?? generateId();
    this.curIter = opts?.curIter ?? 0;
    this.permissionContext = opts?.permissionContext ?? new PermissionContext();
    this.toolContext = opts?.toolContext ?? new ToolContext();
    this.tasksContext = opts?.tasksContext ?? new TaskContext();
    this.middleContext = opts?.middleContext ?? {};
  }

  /**
   * Append the given blocks to the agent's own message with the current
   * replyId. If such message doesn't exist, a new assistant message is created.
   */
  appendContext(
    name: string,
    blocks: (TextBlock | DataBlock | HintBlock | ToolCallBlock | ToolResultBlock)[],
  ): void {
    if (
      this.context.length > 0 &&
      this.context[this.context.length - 1].role === 'assistant' &&
      this.context[this.context.length - 1].name === name &&
      this.context[this.context.length - 1].id === this.replyId
    ) {
      // Append to latest message
      this.context[this.context.length - 1].content.push(...blocks);
    } else {
      // Create a new assistant message
      this.context.push(
        new Msg({
          id: this.replyId,
          role: 'assistant',
          name,
          content: blocks,
        }),
      );
    }
  }

  /**
   * Whether the tail assistant message has any tool call still
   * awaiting an outside response.
   */
  hasAwaitingToolCalls(name: string): boolean {
    if (this.context.length === 0) return false;
    const lastMsg = this.context[this.context.length - 1];
    if (lastMsg.role !== 'assistant' || lastMsg.name !== name) return false;

    const resultIds = new Set<string>();
    for (const block of lastMsg.content) {
      if (block.type === 'tool_result') {
        const tr = block as ToolResultBlock;
        resultIds.add(tr.id);
      }
    }

    for (const block of lastMsg.content) {
      if (block.type === 'tool_call') {
        const tc = block as ToolCallBlock;
        if (
          tc.state === ToolCallState.ASKING ||
          (tc.state === ToolCallState.SUBMITTED && !resultIds.has(tc.id))
        ) {
          return true;
        }
      }
    }
    return false;
  }
}
