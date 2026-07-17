/**
 * The Glob tool — fast file pattern matching.
 * Port of agentscope.tool._builtin._glob
 *
 * Uses a recursive directory walk sorted by modification time (newest first).
 */
import { ToolBase } from '../base.js';
import type { PermissionContext, PermissionDecision, PermissionRule } from '../base.js';
import { ToolChunk } from '../response.js';
import { ToolResultState, TextBlock } from '../../message/msg.js';
import { BackendBase, LocalBackend } from './backend.js';
import { promises as fsp, statSync } from 'node:fs';
import * as path from 'node:path';
export class Glob extends ToolBase {
  name = 'Glob';
  description = `Fast file pattern matching tool that works with any codebase size.
Supports glob patterns like "**/*.js" or "src/**/*.ts" and returns matching file paths sorted by modification time (newest first).
Use this tool when you need to find files by pattern across the codebase.`;
  inputSchema: Record<string, unknown> = {
    type: 'object',
    properties: {
      pattern: { type: 'string', description: "The glob pattern to match against (e.g., '**/*.py', 'src/**/*.ts')" },
      path: { type: 'string', description: 'The base directory to search from (defaults to current working directory)' },
    },
    required: ['pattern'],
  };
  isMcp = false;
  isReadOnly = true;
  isConcurrencySafe = true;
  isExternalTool = false;
  isStateInjected = false;
  private _backend: BackendBase;
  constructor(opts?: { middlewares?: any[]; backend?: BackendBase }) {
    super(opts?.middlewares);
    this._backend = opts?.backend ?? new LocalBackend();
  }
  async checkPermissions(toolInput: Record<string, unknown>, context: PermissionContext): Promise<PermissionDecision> {
    return { behavior: 'passthrough', message: 'Glob pattern matching is read-only.' };
  }
  async matchRule(ruleContent: string | null, toolInput: Record<string, unknown>): Promise<boolean> {
    if (ruleContent === null) return true;
    const p = (toolInput['path'] as string) ?? '';
    const pattern = (toolInput['pattern'] as string) ?? '';
    if (p && matchGlob(p, ruleContent)) return true;
    if (pattern && matchGlob(pattern, ruleContent)) return true;
    return false;
  }
  async generateSuggestions(toolInput: Record<string, unknown>): Promise<PermissionRule[]> {
    const backendCwd = await this._backend.getCwd();
    const p = (toolInput['path'] as string) || backendCwd;
    const absPath = this._backend.absolutePath(p, backendCwd);
    const pattern = absPath.replace(/[\/\\]$/, '') + '/**';
    return [{ toolName: this.name, ruleContent: pattern, behavior: 'allow', source: 'suggested' }];
  }
  async call(props: {
    pattern: string;
    path?: string;
  }): Promise<ToolChunk | AsyncGenerator<ToolChunk, void, unknown>> {
    const baseDir = props.path || await this._backend.getCwd();
    if (!(await this._backend.isDirectory(baseDir))) {
      return new ToolChunk({ content: [new TextBlock(`Directory not found: ${baseDir}`)], state: ToolResultState.ERROR, isLast: true });
    }
    const pattern = props.pattern;
    try {
      const matches = await globWalk(baseDir, pattern);
      matches.sort((a, b) => {
        const mA = _getMtime(a);
        const mB = _getMtime(b);
        return (mB ?? 0) - (mA ?? 0);
      });
      if (matches.length === 0) {
        return new ToolChunk({ content: [new TextBlock(`No files found matching pattern: ${pattern}`)], state: ToolResultState.RUNNING, isLast: true });
      }
      return new ToolChunk({ content: [new TextBlock(matches.join('\n'))], state: ToolResultState.RUNNING, isLast: true });
    } catch (err: any) {
      return new ToolChunk({ content: [new TextBlock(`Glob error: ${String(err)}`)], state: ToolResultState.ERROR, isLast: true });
    }
  }
}
function _getMtime(p: string): number | null {
  try { return statSync(p).mtimeMs; } catch { return null; }
}
function globToRegex(pattern: string): RegExp {
  let reStr = '';
  let i = 0;
  const segments = pattern.split('/');
  const reSegments = segments.map(seg => {
    let out = '';
    for (let j = 0; j < seg.length; j++) {
      const ch = seg[j];
      if (ch === '\\' && j + 1 < seg.length) {
        out += '\\' + seg[j + 1];
        j++;
      } else if (ch === '*') {
        if (seg[j + 1] === '*') {
          j++;
          if (seg[j + 1] === '/') j++; // skip the following /
          out += '.*';
        } else {
          out += '[^/]*';
        }
      } else if (ch === '?') {
        out += '[^/]';
      } else if ('.+^${}()|\\'.includes(ch)) {
        out += '\\' + ch;
      } else {
        out += ch;
      }
    }
    return out;
  });
  if (pattern.startsWith('**')) {
    reStr = '^' + reSegments.join('[/\\\\]') + '$';
  } else {
    reStr = '^' + reSegments.join('[/\\\\]') + '$';
  }
  return new RegExp(reStr);
}
async function globWalk(baseDir: string, pattern: string): Promise<string[]> {
  const results: string[] = [];
  const re = globToRegex(pattern);
  const absoluteBase = path.resolve(baseDir);
  async function walk(dir: string) {
    let entries: string[];
    try { entries = await fsp.readdir(dir); } catch { return; }
    for (const entry of entries) {
      const full = path.join(dir, entry);
      const rel = path.relative(absoluteBase, full);
      if (!rel.startsWith('..')) {
        if (re.test(rel)) {
          try {
            const s = await fsp.stat(full);
            if (s.isFile()) results.push(full);
          } catch { /* skip */ }
        }
        try {
          const s = await fsp.stat(full);
          if (s.isDirectory()) await walk(full);
        } catch { /* skip */ }
      }
    }
  }
  await walk(absoluteBase);
  return results;
}
function matchGlob(text: string, pattern: string): boolean {
  const reStr = '^' + pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$';
  try { return new RegExp(reStr).test(text); } catch { return false; }
}
