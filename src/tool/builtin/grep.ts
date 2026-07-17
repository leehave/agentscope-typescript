/**
 * The Grep tool — search file contents using ripgrep.
 * Port of agentscope.tool._builtin._grep
 */
import { ToolBase } from '../base.js';
import type { PermissionContext, PermissionDecision, PermissionRule } from '../base.js';
import { ToolChunk } from '../response.js';
import { ToolResultState, TextBlock } from '../../message/msg.js';
import { BackendBase, LocalBackend } from './backend.js';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
const execFileAsync = promisify(execFile);
const VCS_EXCLUDE = ['.git', '.svn', '.hg', '.bzr', '.jj', '.sl'];
const DEFAULT_HEAD_LIMIT = 250;
export class Grep extends ToolBase {
  name = 'Grep';
  description = `A powerful search tool built on ripgrep
Usage:
- ALWAYS use Grep for search tasks. NEVER invoke \`grep\` or \`rg\` as a Bash command.
- Supports full regex syntax (e.g., "log.*Error", "function\\\\s+\\\\w+")
- Filter files with glob parameter (e.g., "*.js", "**/*.tsx") or type parameter (e.g., "js", "py", "rust")
- Output modes: "content" shows matching lines, "files_with_matches" shows only file paths (default), "count" shows match counts per file
- Context lines: use context parameter or -A/-B/-C for lines after/before/around matches
- Case-insensitive search: set i to true
- Multiline regex: set multiline to true for patterns spanning multiple lines
- Limit results: use head_limit to cap the number of results returned`;
  inputSchema: Record<string, unknown> = {
    type: 'object',
    properties: {
      pattern: { type: 'string', description: 'The regex pattern to search for.' },
      path: { type: 'string', description: 'File or directory to search in.' },
      output_mode: { type: 'string', enum: ['content', 'files_with_matches', 'count'], description: 'Output mode', default: 'files_with_matches' },
      glob: { type: 'string', description: 'Glob pattern to filter files (e.g., *.js).' },
      type: { type: 'string', description: 'File type to search (rg --type).' },
      '-A': { type: 'integer', description: 'Lines after each match.' },
      '-B': { type: 'integer', description: 'Lines before each match.' },
      '-C': { type: 'integer', description: 'Context lines around matches.' },
      context: { type: 'integer', description: 'Context lines around matches.' },
      n: { type: 'boolean', description: 'Show line numbers.', default: true },
      i: { type: 'boolean', description: 'Case insensitive search.', default: false },
      case_insensitive: { type: 'boolean', description: 'Case insensitive search.', default: false },
      multiline: { type: 'boolean', description: 'Enable multiline mode.', default: false },
      head_limit: { type: 'integer', description: 'Limit output to first N lines.', minimum: 0 },
      offset: { type: 'integer', description: 'Skip first N lines.', default: 0, minimum: 0 },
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
    return { behavior: 'passthrough', message: 'Grep search is read-only.' };
  }
  async matchRule(ruleContent: string | null, toolInput: Record<string, unknown>): Promise<boolean> {
    if (ruleContent === null) return true;
    const path = (toolInput['path'] as string) ?? '';
    if (!path) return matchGlob(await this._backend.getCwd(), ruleContent);
    return matchGlob(path, ruleContent);
  }
  async generateSuggestions(toolInput: Record<string, unknown>): Promise<PermissionRule[]> {
    const backendCwd = await this._backend.getCwd();
    const path = (toolInput['path'] as string) || backendCwd;
    const absPath = this._backend.absolutePath(path, backendCwd);
    const pattern = absPath.replace(/[\/\\]$/, '') + '/**';
    return [{ toolName: this.name, ruleContent: pattern, behavior: 'allow', source: 'suggested' }];
  }
  async call(props: {
    pattern: string;
    path?: string;
    output_mode?: 'content' | 'files_with_matches' | 'count';
    glob?: string;
    type?: string;
    i?: boolean;
    case_insensitive?: boolean;
    context?: number;
    multiline?: boolean;
    head_limit?: number;
    offset?: number;
    n?: boolean;
    [key: string]: unknown;
  }): Promise<ToolChunk | AsyncGenerator<ToolChunk, void, unknown>> {
    const searchPath = props.path || await this._backend.getCwd();
    if ((props.head_limit ?? -1) < 0) {
      return new ToolChunk({ content: [new TextBlock('Error: head_limit must be non-negative.')], state: ToolResultState.ERROR, isLast: true });
    }
    if ((props.offset ?? 0) < 0) {
      return new ToolChunk({ content: [new TextBlock('Error: offset must be non-negative.')], state: ToolResultState.ERROR, isLast: true });
    }
    const args: string[] = ['--hidden', '--max-columns', '500'];
    for (const vcs of VCS_EXCLUDE) {
      args.push('--glob', `!${vcs}`);
    }
    if (props.multiline) args.push('-U', '--multiline-dotall');
    if (props.i || props.case_insensitive) args.push('-i');
    if (props.output_mode === 'files_with_matches') args.push('-l');
    else if (props.output_mode === 'count') args.push('-c');
    if (props.n !== false && (!props.output_mode || props.output_mode === 'content')) args.push('-n');
    if (props.output_mode === 'content') {
      const ctx = props.context ?? (props['-C'] as number);
      if (ctx != null) args.push('-C', String(ctx));
      else {
        const b = props['-B'];
        const a = props['-A'];
        if (b != null) args.push('-B', String(b));
        if (a != null) args.push('-A', String(a));
      }
    }
    if (props.pattern.startsWith('-')) args.push('-e', props.pattern);
    else args.push(props.pattern);
    if (props.type) args.push('--type', props.type);
    if (props.glob) {
      const rawPatterns = props.glob.split(/\s+/);
      for (const raw of rawPatterns) {
        for (const p of raw.split(',').filter(Boolean)) {
          args.push('--glob', p);
        }
      }
    }
    args.push(searchPath);
    try {
      const { stdout } = await execFileAsync('rg', args, { maxBuffer: 10 * 1024 * 1024 });
      const lines = stdout.split('\n').filter(l => l.trim());
      if (lines.length === 0) {
        return new ToolChunk({ content: [new TextBlock(`No matches found for pattern: ${props.pattern}`)], state: ToolResultState.SUCCESS, isLast: true });
      }
      const limit = props.head_limit ?? DEFAULT_HEAD_LIMIT;
      const offset = props.offset ?? 0;
      const sliced = limit === 0 ? lines.slice(offset) : lines.slice(offset, offset + limit);
      let suffix = '';
      if (limit > 0 && lines.length - offset > limit) {
        suffix = `\n\n[Showing results with pagination = limit: ${limit}${offset ? `, offset: ${offset}` : ''}]`;
      }
      return new ToolChunk({ content: [new TextBlock(sliced.join('\n') + suffix)], state: ToolResultState.SUCCESS, isLast: true });
    } catch (err: any) {
      if (err?.code === 'ENOENT') {
        return new ToolChunk({ content: [new TextBlock('Error: ripgrep (rg) is not installed. Install it with: brew install ripgrep')], state: ToolResultState.ERROR, isLast: true });
      }
      if (err?.stderr) {
        return new ToolChunk({ content: [new TextBlock(`ripgrep error: ${err.stderr}`)], state: ToolResultState.ERROR, isLast: true });
      }
      return new ToolChunk({ content: [new TextBlock(`Error: ${String(err)}`)], state: ToolResultState.ERROR, isLast: true });
    }
  }
}
function matchGlob(text: string, pattern: string): boolean {
  const reStr = '^' + pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$';
  try { return new RegExp(reStr).test(text); } catch { return false; }
}
