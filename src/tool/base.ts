/**
 * ToolBase, ToolMiddlewareBase — tool protocol in AgentScope.
 * Port of agentscope.tool._base
 */

import { resolve, relative, isAbsolute, sep, basename } from 'node:path';
import { homedir } from 'node:os';
import { ToolChunk } from './response.js';

// ─── Helper: expand ~ to home dir ────────────────────────────

function _expandUser(p: string): string {
  return p.startsWith('~') ? p.replace(/^~(?=$|\/|\\)/, homedir()) : p;
}

// ─── Danger constants ────────────────────────────────────────

const DEFAULT_DANGEROUS_FILES = [
  '.env', '.env.local', '.env.production',
  '.gitconfig', '.git-credentials',
  '.bashrc', '.bash_profile', '.zshrc', '.zprofile',
  '.ssh/id_rsa', '.ssh/id_ed25519', '.ssh/config',
  '.npmrc', '.pypirc',
  'id_rsa', 'id_ed25519',
];

const DEFAULT_DANGEROUS_DIRECTORIES = [
  '.git', '.svn', '.hg',
  '.ssh',
  'node_modules/.cache',
  '__pycache__',
];

// ─── ToolMiddlewareBase ──────────────────────────────────────

export abstract class ToolMiddlewareBase {
  /**
   * Intercept a single tool invocation.
   * Add pre-/post-logic around nextHandler, rewrite tool inputs,
   * or transform the yielded chunks.
   */
  abstract onToolCall(
    tool: ToolBase,
    inputKwargs: Record<string, unknown>,
    nextHandler: (kwargs: Record<string, unknown>) => AsyncGenerator<ToolChunk, void, unknown>,
  ): AsyncGenerator<ToolChunk, void, unknown>;
}

// ─── ToolBase ────────────────────────────────────────────────

export abstract class ToolBase {
  name: string;
  description: string;
  inputSchema: Record<string, unknown> = { type: 'object', properties: {} };
  isConcurrencySafe: boolean;
  isReadOnly: boolean;
  isExternalTool: boolean = false;
  isStateInjected: boolean = false;
  isMcp: boolean = false;
  mcpName: string | null = null;

  /** Extended model schema for dynamic field injection. */
  extendedModel: Record<string, unknown> | null = null;

  dangerousFiles: string[] = DEFAULT_DANGEROUS_FILES;
  dangerousDirectories: string[] = DEFAULT_DANGEROUS_DIRECTORIES;

  protected _middlewares: ToolMiddlewareBase[];

  constructor(middlewares?: ToolMiddlewareBase[]) {
    this.name = '';
    this.description = '';

    this.isConcurrencySafe = true;
    this.isReadOnly = false;
    this._middlewares = middlewares ?? [];
  }

  // ─── call() — override point for tool implementations ────

  async call(
    _kwargs: Record<string, unknown>,
  ): Promise<ToolChunk | AsyncGenerator<ToolChunk, void, unknown>> {
    if (!this.isExternalTool) {
      throw new Error(
        `${this.constructor.name} does not implement call()`,
      );
    }
    throw new Error(
      `${this.constructor.name} is an external tool and should not be called directly`,
    );
  }

  // ─── invoke() — run with middleware chain ─────────────────

  async invoke(
    kwargs: Record<string, unknown>,
  ): Promise<ToolChunk | AsyncGenerator<ToolChunk, void, unknown>> {
    const middlewares = this._middlewares;
    if (middlewares.length === 0) {
      return this.call(kwargs);
    }

    const self = this;

    async function* executeChain(
      index: number,
      chainKwargs: Record<string, unknown>,
    ): AsyncGenerator<ToolChunk, void, unknown> {
      if (index >= middlewares.length) {
        const result = await self.call(chainKwargs);
        if (result instanceof ToolChunk) {
          yield result;
        } else {
          yield* result;
        }
      } else {
        const mw = middlewares[index];
        const inputKwargs = { ...chainKwargs };

        async function* nextHandler(
          kw: Record<string, unknown>,
        ): AsyncGenerator<ToolChunk, void, unknown> {
          yield* executeChain(index + 1, kw);
        }

        yield* mw.onToolCall(self, inputKwargs, nextHandler);
      }
    }

    return executeChain(0, kwargs);
  }

  // ─── Permission methods ──────────────────────────────────

  abstract checkPermissions(
    toolInput: Record<string, unknown>,
    context: PermissionContext,
  ): Promise<PermissionDecision>;

  async checkReadOnly(
    _toolInput: Record<string, unknown>,
  ): Promise<boolean> {
    return this.isReadOnly;
  }

  async matchRule(
    ruleContent: string | null,
    _toolInput: Record<string, unknown>,
  ): Promise<boolean> {
    return ruleContent === null;
  }

  async generateSuggestions(
    _toolInput: Record<string, unknown>,
  ): Promise<PermissionRule[]> {
    return [
      {
        toolName: this.name,
        ruleContent: null,
        behavior: 'allow',
        source: 'suggested',
      },
    ];
  }

  // ─── Path safety checks ──────────────────────────────────

  pathInAllowedWorkingPath(
    filePath: string,
    workingDirectories: Record<string, unknown>,
  ): boolean {
    const currentDir = process.cwd();
    const additionalDirs = Object.keys(workingDirectories);
    const allWorkingDirs = [currentDir, ...additionalDirs];

    const absFilePath = resolve(_expandUser(filePath));

    for (const workingDir of allWorkingDirs) {
      const absWorkingDir = resolve(_expandUser(workingDir));
      const rel = relative(absWorkingDir, absFilePath);
      if (!rel.startsWith('..') && !isAbsolute(rel)) {
        return true;
      }
    }

    return false;
  }

  isDangerousPath(filePath: string): boolean {
    const absPath = resolve(_expandUser(filePath));
    const parts = absPath.split(sep);
    const partsLower = parts.map(p => p.toLowerCase());

    const filename = basename(absPath);
    const filenameLower = filename.toLowerCase();
    for (const dangerousFile of this.dangerousFiles) {
      if (filenameLower === dangerousFile.toLowerCase()) return true;
    }

    for (const dangerousDir of this.dangerousDirectories) {
      if (partsLower.includes(dangerousDir.toLowerCase())) return true;
    }

    return false;
  }
}

// ─── Permission-related interfaces ───────────────────────────
// Minimal forward declarations; full implementations in permission/

export interface PermissionDecision {
  behavior: string;
  message: string;
  decisionReason?: string | null;
  updatedInput?: Record<string, unknown> | null;
  suggestedRules?: PermissionRule[] | null;
  bypassImmune?: boolean;
}

export interface PermissionRule {
  toolName: string;
  ruleContent: string | null;
  behavior: string;
  source: string;
}

export interface PermissionContext {
  mode: string;
  workingDirectories: Record<string, unknown>;
  allowRules: Record<string, PermissionRule[]>;
  denyRules: Record<string, PermissionRule[]>;
  askRules: Record<string, PermissionRule[]>;
}

export type { ToolChunk } from './response.js';
