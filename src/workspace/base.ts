/**
 * WorkspaceBase — abstract interface and shared backend-driven implementation.
 *
 * A workspace provides:
 * - **Resources** — skills available to the agent.
 * - **Tools** — MCPs and built-in tools for operating on resources.
 * - **Offload** — persistence of compressed context and tool results
 *   for agentic retrieval.
 *
 * Port of agentscope.workspace._base.WorkspaceBase
 */

import * as path from 'node:path';
import * as crypto from 'node:crypto';
import { promises as fsp } from 'node:fs';

import { logger } from '../utils/logging.js';
import { generateId } from '../utils/id.js';
import type { BackendBase } from '../tool/builtin/backend.js';
import { MCPClient } from '../mcp/client.js';
import type { Skill } from '../skill/base.js';
import type { Msg } from '../types/message.js';
import type {
  DataBlock,
  TextBlock,
  ToolResultBlock,
  Base64Source,
} from '../types/content-block.js';
import {
  DEFAULT_DATA_DIR,
  DEFAULT_SKILLS_DIR,
  DEFAULT_SESSIONS_DIR,
  DEFAULT_MCP_FILE,
  parseFrontmatter,
} from './utils.js';

// ── Extract tar shim (reference only — local workspace uses fs directly) ──

// ── WorkspaceBase ────────────────────────────────────────────────

/**
 * Abstract base class for all workspace implementations.
 *
 * Subclasses provide concrete behaviour for one execution backend
 * (local filesystem, Docker container, E2B sandbox). The base class
 * owns:
 *
 * - lifecycle scaffolding (async with protocol, is_alive);
 * - the canonical workspace layout derived from workdir (data/,
 *   skills/, sessions/, .mcp);
 * - shared backend-driven implementations of offload, MCP
 *   persistence and a basic skill manager that subclasses can
 *   override.
 */
export abstract class WorkspaceBase {
  /** Unique identifier for this workspace instance. */
  workspaceId: string;

  /** Agent-visible root directory for workspace file operations. */
  workdir!: string;

  /** If the workspace is still operational. */
  isAlive: boolean = false;

  /** Current execution backend, available through getBackend(). */
  protected _backend: BackendBase | null = null;

  /** MCP clients to seed on first initialize() when persisted file absent. */
  defaultMcps: MCPClient[] = [];

  /** Local skill directories to seed on first initialize(). */
  skillPaths: string[] = [];

  /** Currently registered MCP clients (in-memory authoritative copy). */
  protected _mcps: MCPClient[] = [];

  /** Guards mutation of _mcps and the .mcp file. */
  protected _mcpLock = false;

  /** Guards mutation of the skills/ directory. */
  protected _skillLock = false;

  /**
   * Optional path (backend-side) to the Glob helper script.
   * null means Glob builtin falls back to default behaviour.
   */
  protected get _globHelperPath(): string | null {
    return null;
  }

  constructor(params?: {
    workspaceId?: string;
    defaultMcps?: MCPClient[];
    skillPaths?: string[];
  }) {
    this.workspaceId = params?.workspaceId ?? generateId();
    this.defaultMcps = [...(params?.defaultMcps ?? [])];
    this.skillPaths = [...(params?.skillPaths ?? [])];

    this._mcps = [];
  }

  // ── Derived paths ──────────────────────────────────────────────

  /** ${workdir}/data — offloaded multimodal payloads. */
  protected get _dataDir(): string {
    return this.getBackend().joinPath(this.workdir, DEFAULT_DATA_DIR);
  }

  /** ${workdir}/skills — skill subdirectories. */
  protected get _skillsDir(): string {
    return this.getBackend().joinPath(this.workdir, DEFAULT_SKILLS_DIR);
  }

  /** ${workdir}/sessions — per-session offload files. */
  protected get _sessionsDir(): string {
    return this.getBackend().joinPath(this.workdir, DEFAULT_SESSIONS_DIR);
  }

  /** ${workdir}/.mcp — persisted MCP registrations. */
  protected get _mcpFile(): string {
    return this.getBackend().joinPath(this.workdir, DEFAULT_MCP_FILE);
  }

  /**
   * Whether the workspace storage survives close().
   * Defaults to true. Subclasses override this.
   */
  get isPersistent(): boolean {
    return true;
  }

  // ── Path to file URI ───────────────────────────────────────────

  protected pathToFileUri(filePath: string): string {
    if (filePath.startsWith('/')) {
      return `file://${filePath}`;
    }
    // Windows absolute paths (e.g. C:\Users\...) need special handling
    return `file:///${filePath.replace(/\\/g, '/')}`;
  }

  // ── Lifecycle (developer) ──────────────────────────────────────

  /** Provision resources, connect MCP servers, copy skills. */
  abstract initialize(): Promise<void>;

  /** Release all resources and connections. */
  abstract close(): Promise<void>;

  /**
   * Reset the workspace to a clean state.
   * Closes and removes all registered MCPs, deletes all skills,
   * and wipes per-session state.
   */
  async reset(): Promise<void> {
    // Default no-op — subclasses override.
  }

  /** Return the workspace's active filesystem/execution backend. */
  getBackend(): BackendBase {
    if (this._backend === null) {
      throw new Error(
        `${this.constructor.name} has no active backend. ` +
        'Initialize the workspace before requesting its backend.',
      );
    }
    return this._backend;
  }

  // ── Async context manager ──────────────────────────────────────

  async start(): Promise<this> {
    await this.initialize();
    this.isAlive = true;
    return this;
  }

  async stop(): Promise<void> {
    await this.close();
    this.isAlive = false;
  }

  // ── Instructions ───────────────────────────────────────────────

  /** Workspace-specific system prompt fragment. */
  abstract getInstructions(): Promise<string>;

  // ── For Agent: tool & MCP discovery ────────────────────────────

  /**
   * Built-in tools scoped to this workspace.
   * Returns the six builtin tools (Bash, Edit, Glob, Grep, Read, Write),
   * each bound to the workspace's active backend.
   */
  async listTools(): Promise<any[]> {
    const { Bash, Edit, Glob, Grep, Read, Write } = await import(
      '../tool/builtin/index.js'
    );

    const backend = this.getBackend();
    const globKwargs: Record<string, unknown> = { backend };
    if (this._globHelperPath !== null) {
      globKwargs.globHelperPath = this._globHelperPath;
    }

    return [
      new Bash({ cwd: this.workdir, backend }),
      new Edit({ backend }),
      new Glob({ backend }),
      new Grep({ backend }),
      new Read({ backend }),
      new Write({ backend }),
    ];
  }

  /** Return the currently registered MCP clients. */
  async listMcps(): Promise<MCPClient[]> {
    return [...this._mcps];
  }

  // ── For User: dynamic MCP management ───────────────────────────

  /** Register a new MCP server. */
  abstract addMcp(mcpClient: MCPClient): Promise<void>;

  /** Deregister an MCP server by name. */
  abstract removeMcp(name: string): Promise<void>;

  // ── MCP persistence (shared) ───────────────────────────────────

  /**
   * Persist self._mcps to ${workdir}/.mcp via backend.
   * No-op when isPersistent is false.
   */
  protected async _saveMcpFile(): Promise<void> {
    if (!this.isPersistent) return;
    const backend = this._backend;
    if (backend === null) return;

    const payload = JSON.stringify(
      this._mcps.map(m => ({
        name: m.name,
        isStateful: m.isStateful,
      })),
      null,
      2,
    );

    try {
      await backend.writeFile(this._mcpFile, Buffer.from(payload, 'utf-8'));
    } catch (e) {
      logger.warn(`Failed to save MCP file at ${this._mcpFile}: ${e}`);
    }
  }

  // ── For Agent: offload (shared) ────────────────────────────────

  /**
   * Persist compressed context for agentic retrieval.
   * Appends messages to ${workdir}/sessions/<sessionId>/context.jsonl.
   * Inline base64 DataBlock payloads are extracted into data/ and
   * rewritten as file:// URLs.
   */
  async offloadContext(sessionId: string, msgs: Msg[]): Promise<string> {
    const backend = this.getBackend();
    const base = backend.joinPath(this._sessionsDir, sessionId);
    const outPath = backend.joinPath(base, 'context.jsonl');

    const lines: string[] = [];
    for (const msg of msgs) {
      const copied = { ...msg };
      if (Array.isArray(copied.content)) {
        const newContent: unknown[] = [];
        for (const block of copied.content) {
          if (
            typeof block === 'object' &&
            block !== null &&
            (block as any).type === 'data' &&
            (block as any).source?.type === 'base64'
          ) {
            const offloaded = await this._offloadDataBlock(
              block as DataBlock,
            );
            newContent.push(offloaded);
          } else {
            newContent.push(block);
          }
        }
        copied.content = newContent as any;
      }
      lines.push(JSON.stringify(copied));
    }

    const payload = lines.join('\n') + '\n';

    let existing = Buffer.alloc(0);
    try {
      existing = Buffer.from(await backend.readFile(outPath));
    } catch {
      // File doesn't exist yet — that's fine
    }
    await backend.writeFile(outPath, Buffer.concat([
      existing,
      Buffer.from(payload, 'utf-8'),
    ]));
    return outPath;
  }

  /**
   * Persist a single tool result as a flat text file.
   * Writes ${workdir}/sessions/<sessionId>/tool_result-<id>.txt.
   */
  async offloadToolResult(
    sessionId: string,
    toolResult: ToolResultBlock,
  ): Promise<string> {
    const backend = this.getBackend();
    const base = backend.joinPath(this._sessionsDir, sessionId);
    let outPath = backend.joinPath(base, `tool_result-${toolResult.id}.txt`);

    let index = 1;
    while (await backend.fileExists(outPath)) {
      outPath = backend.joinPath(
        base,
        `tool_result-${toolResult.id}(${index}).txt`,
      );
      index++;
    }

    const parts: string[] = [];
    if (typeof toolResult.output === 'string') {
      parts.push(toolResult.output);
    } else if (Array.isArray(toolResult.output)) {
      for (const block of toolResult.output) {
        if (block.type === 'text') {
          parts.push(block.text);
        } else if (block.type === 'data') {
          let url: string;
          if (block.source.type === 'base64') {
            const offloaded = await this._offloadDataBlock(block);
            url = (offloaded.source as any).url;
          } else {
            url = block.source.url;
          }
          parts.push(
            `<data url='${url}' name='${block.name}' ` +
            `media_type='${block.source.mediaType}'/>`,
          );
        }
      }
    }

    await backend.writeFile(outPath, Buffer.from(parts.join(''), 'utf-8'));
    return outPath;
  }

  /**
   * Persist a base64 DataBlock under data/.
   * The decoded payload is stored at
   * ${workdir}/data/<sha256-of-base64>.<ext>.
   */
  protected async _offloadDataBlock(block: DataBlock): Promise<DataBlock> {
    if (block.source.type !== 'base64') return block;

    const backend = this.getBackend();
    const hashStr = crypto
      .createHash('sha256')
      .update(block.source.data)
      .digest('hex');

    const ext = this._guessExtension(block.source.mediaType) || '.bin';
    const filePath = backend.joinPath(this._dataDir, `${hashStr}${ext}`);

    if (!(await backend.fileExists(filePath))) {
      await backend.writeFile(
        filePath,
        Buffer.from(block.source.data, 'base64'),
      );
    }

    return {
      type: 'data',
      id: block.id,
      name: block.name,
      source: {
        type: 'url' as const,
        url: this.pathToFileUri(filePath),
        mediaType: block.source.mediaType,
      },
    };
  }

  /**
   * Guess file extension from a MIME type.
   * Minimal mapping — Node's built-in mime lookup is used when available.
   */
  private _guessExtension(mediaType: string): string | null {
    // Simple common mappings
    const map: Record<string, string> = {
      'image/png': '.png',
      'image/jpeg': '.jpg',
      'image/gif': '.gif',
      'image/webp': '.webp',
      'image/svg+xml': '.svg',
      'image/bmp': '.bmp',
      'text/plain': '.txt',
      'text/html': '.html',
      'text/css': '.css',
      'application/json': '.json',
      'application/pdf': '.pdf',
      'application/octet-stream': '.bin',
    };
    return map[mediaType] ?? null;
  }

  // ── Skill management (shared, simple) ──────────────────────────

  /**
   * Enumerate skills under ${workdir}/skills.
   * Walks skills/ recursively, parses every SKILL.md's YAML front matter,
   * and yields one Skill per file that has both name and description.
   */
  async listSkills(): Promise<Skill[]> {
    const backend = this.getBackend();
    if (!(await backend.isDirectory(this._skillsDir))) {
      return [];
    }

    const entries = await backend.listDir(this._skillsDir, true);
    const skills: Skill[] = [];

    for (const mdPath of entries) {
      if (backend.basename(mdPath) !== 'SKILL.md') continue;
      try {
        const raw = await backend.readFile(mdPath);
        const doc = parseFrontmatter(Buffer.from(raw).toString("utf-8"));
        const name = doc.attributes['name'];
        const desc = doc.attributes['description'];
        if (!name || !desc) continue;

        const mtime = await backend.statMtime(mdPath);
        skills.push({
          name: String(name),
          description: String(desc),
          dir: backend.dirname(mdPath),
          markdown: doc.content,
          updated_at: mtime ?? 0,
        });
      } catch (e) {
        logger.warn(`Failed to load skill ${mdPath}: ${e}`);
      }
    }
    return skills;
  }

  /**
   * Copy a local skill directory into ${workdir}/skills.
   * For the base class, this is a simple copy with basic name conflict check.
   */
  async addSkill(skillPath: string): Promise<void> {
    const skillMd = path.join(skillPath, 'SKILL.md');
    try {
      await fsp.access(skillMd);
    } catch {
      throw new Error(
        `Invalid skill at ${JSON.stringify(skillPath)}: SKILL.md not found`,
      );
    }

    const backend = this.getBackend();
    const dirName = path.basename(path.resolve(skillPath));
    const remoteDir = backend.joinPath(this._skillsDir, dirName);

    if (await backend.fileExists(remoteDir)) {
      throw new Error(
        `Skill directory ${JSON.stringify(dirName)} already exists in ` +
        this._skillsDir,
      );
    }

    // For local workspace, use fs.cp
    await fsp.mkdir(this._skillsDir, { recursive: true });
    await fsp.cp(skillPath, remoteDir, { recursive: true });
    logger.info(`Added skill ${JSON.stringify(dirName)} at ${remoteDir}`);
  }

  /**
   * Remove a skill by its agent-facing name (front matter).
   */
  async removeSkill(name: string): Promise<void> {
    const backend = this.getBackend();
    const skills = await this.listSkills();
    let targetDir: string | null = null;
    for (const s of skills) {
      if (s.name === name) {
        targetDir = s.dir;
        break;
      }
    }
    if (targetDir === null) {
      const available = skills.map(s => s.name);
      throw new Error(
        `Skill ${JSON.stringify(name)} not found. Available: ${JSON.stringify(available)}`,
      );
    }
    await backend.deletePath(targetDir);
    logger.info(`Removed skill ${JSON.stringify(name)} at ${targetDir}`);
  }

  /**
   * Copy skillPaths into ${workdir}/skills once.
   */
  protected async _setupSkills(): Promise<void> {
    if (this.skillPaths.length === 0) return;
    const backend = this._backend;
    if (backend === null) return;

    const entries = await backend.listDir(this._skillsDir);
    if (entries.length > 0) return; // Already has skills — skip seeding

    for (const skillPath of this.skillPaths) {
      try {
        await this.addSkill(skillPath);
      } catch (e) {
        logger.warn(`Skip skill ${JSON.stringify(skillPath)}: ${e}`);
      }
    }
  }
}
