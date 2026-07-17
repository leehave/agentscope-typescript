/**
 * The Bash tool — execute shell commands via a backend.
 * Port of agentscope.tool._builtin._bash
 */
import { ToolBase } from '../base.js';
import type { PermissionContext, PermissionDecision, PermissionRule } from '../base.js';
import { ToolChunk } from '../response.js';
import { DEFAULT_DANGEROUS_FILES, DEFAULT_DANGEROUS_DIRECTORIES } from '../constants.js';
import { ToolResultState, TextBlock } from '../../message/msg.js';
import { BackendBase, LocalBackend } from './backend.js';
import { BashCommandParser } from './bash-parser.js';
import { resolve, relative, isAbsolute } from 'node:path';
import { homedir } from 'node:os';
function expandUser(p: string): string {
  return p.startsWith('~') ? p.replace(/^~(?=$|\/|\\)/, homedir()) : p;
}
export class Bash extends ToolBase {
  name = 'Bash';
  description = `Executes a bash command and returns its output.
The working directory persists between commands, but shell state does
not. The shell environment is initialized from the user's profile
(bash or zsh).
IMPORTANT: Avoid using this tool to run \`find\`, \`grep\`, \`cat\`, \`head\`,
\`tail\`, \`sed\`, \`awk\`, or \`echo\` commands, unless explicitly instructed
or after you have verified that a dedicated tool cannot accomplish your
task. Instead, use the appropriate dedicated tool as this will provide
a much better experience for the user:
 - File search: Use Glob (NOT find or ls)
 - Content search: Use Grep (NOT grep or rg)
 - Read files: Use Read (NOT cat/head/tail)
 - Edit files: Use Edit (NOT sed/awk)
 - Write files: Use Write (NOT echo >/cat <<EOF)
 - Communication: Output text directly (NOT echo/printf)`;
  inputSchema: Record<string, unknown> = {
    type: 'object',
    properties: {
      command: {
        type: 'string',
        description: 'The bash command to execute.',
      },
      description: {
        type: 'string',
        description: 'Clear, concise description of what this command does.',
      },
      timeout: {
        type: 'integer',
        description: 'Optional timeout in milliseconds (default: 120000, max: 600000)',
        default: 120000,
        maximum: 600000,
        minimum: 0,
      },
    },
    required: ['command'],
  };
  isMcp = false;
  isReadOnly = false;
  isConcurrencySafe = false;
  isExternalTool = false;
  isStateInjected = false;
  private _bashParser = new BashCommandParser();
  private _cwd: string | null;
  private _backend: BackendBase;
  dangerousFiles: string[];
  dangerousDirectories: string[];
  constructor(opts?: {
    dangerousFiles?: string[];
    dangerousDirectories?: string[];
    cwd?: string;
    middlewares?: any[];
    backend?: BackendBase;
  }) {
    super(opts?.middlewares);
    this.dangerousFiles = opts?.dangerousFiles ?? [...DEFAULT_DANGEROUS_FILES];
    this.dangerousDirectories = opts?.dangerousDirectories ?? [...DEFAULT_DANGEROUS_DIRECTORIES];
    this._cwd = opts?.cwd ?? null;
    this._backend = opts?.backend ?? new LocalBackend();
  }
  async checkReadOnly(toolInput: Record<string, unknown>): Promise<boolean> {
    const command = (toolInput['command'] as string) ?? '';
    if (!command) return this.isReadOnly;
    return this._bashParser.isReadOnlyCommand(command);
  }
  async checkPermissions(
    toolInput: Record<string, unknown>,
    context: PermissionContext,
  ): Promise<PermissionDecision> {
    const command = (toolInput['command'] as string) ?? '';
    if (!command) {
      return { behavior: 'passthrough', message: 'Empty command' };
    }
    const injectionReason = this._bashParser.checkInjectionRisk(command);
    if (injectionReason) {
      return {
        behavior: 'ask',
        message: `Permission required: ${injectionReason}`,
        decisionReason: 'Safety check: command contains dynamic expansion that cannot be statically analysed',
        bypassImmune: true,
      };
    }
    if (this._bashParser.isReadOnlyCommand(command)) {
      return {
        behavior: 'allow',
        message: 'Permission granted for read-only command',
        decisionReason: 'Read-only command is allowed',
      };
    }
    const dangerousPattern = this._bashParser.checkDangerousCommand(command);
    if (dangerousPattern) {
      return {
        behavior: 'ask',
        message: `Permission required: Command contains dangerous pattern: ${dangerousPattern}`,
        decisionReason: 'Safety check: dangerous command pattern detected',
        bypassImmune: true,
      };
    }
    const sedError = this._bashParser.checkSedConstraints(command, this.dangerousFiles);
    if (sedError) {
      return {
        behavior: 'ask',
        message: `Permission required: ${sedError}`,
        decisionReason: 'Safety check: sed in-place modification of dangerous file',
        bypassImmune: true,
      };
    }
    const dangerousPaths = this._extractDangerousPaths(command);
    if (dangerousPaths.length > 0) {
      return {
        behavior: 'ask',
        message: `Permission required: Bash command operates on sensitive paths: ${dangerousPaths.join(', ')}`,
        decisionReason: 'Safety check: dangerous file or directory in bash command',
        bypassImmune: true,
      };
    }
    const removalPath = await this._checkDangerousRemovalPath(command);
    if (removalPath) {
      return {
        behavior: 'ask',
        message: `Dangerous removal operation detected: '${removalPath}'`,
        decisionReason: 'Safety check: dangerous removal of critical system path',
        bypassImmune: true,
      };
    }
    if (context.mode === 'accept_edits') {
      const fsCommands = new Set(['mkdir', 'touch', 'rm', 'rmdir', 'mv', 'cp', 'sed']);
      const baseCmd = command.trim().split(/\s+/)[0] ?? '';
      if (fsCommands.has(baseCmd)) {
        const targetPaths = this._bashParser.extractFilePaths(command).map(([, p]) => p);
        if (targetPaths.length > 0 && targetPaths.every(p => this._pathInContext(p, context))) {
          return {
            behavior: 'allow',
            message: `Permission granted for '${baseCmd}' command (accept edits mode)`,
            decisionReason: `Filesystem command '${baseCmd}' is auto-allowed in accept edits mode`,
          };
        }
      }
    }
    return { behavior: 'passthrough', message: `Execute bash command: ${command}` };
  }
  private _pathInContext(filePath: string, context: PermissionContext): boolean {
    const currentDir = process.cwd();
    const additionalDirs = Object.keys(context.workingDirectories ?? {});
    const allDirs = [currentDir, ...additionalDirs];
    const absPath = resolve(expandUser(filePath));
    for (const wd of allDirs) {
      const absWd = resolve(expandUser(wd));
      const rel = relative(absWd, absPath);
      if (!rel.startsWith('..') && !isAbsolute(rel)) return true;
    }
    return false;
  }
  async matchRule(ruleContent: string | null, toolInput: Record<string, unknown>): Promise<boolean> {
    if (ruleContent === null) return true;
    const command = (toolInput['command'] as string) ?? '';
    if (ruleContent.endsWith(':star:')) {
      const prefix = ruleContent.slice(0, -3).trim();
      return command === prefix || command.startsWith(prefix + ' ');
    }
    if (ruleContent.includes('*')) {
      const reStr = '^' + escapeRegexForWildcard(ruleContent) + '$';
      try { return new RegExp(reStr).test(command); } catch { /* fall through */ }
    }
    return command.includes(ruleContent);
  }
  async generateSuggestions(toolInput: Record<string, unknown>): Promise<PermissionRule[]> {
    const command = (toolInput['command'] as string) ?? '';
    if (!command) return [];
    const prefixes = this._bashParser.extractCommandPrefixes(command, 5);
    return prefixes.map(prefix => ({
      toolName: 'Bash',
      ruleContent: `${prefix}:star:`,
      behavior: 'allow',
      source: 'suggested',
    }));
  }
  async call(props: {
    command: string;
    description?: string;
    timeout?: number;
  }): Promise<ToolChunk | AsyncGenerator<ToolChunk, void, unknown>> {
    const command = props.command;
    const timeoutMs = Math.min(props.timeout ?? 120000, 600000);
    const timeoutSec = timeoutMs / 1000;
    try {
      const shellCmd = process.platform === 'win32'
        ? ['cmd', '/c', command]
        : ['/bin/sh', '-c', command];
      const result = await this._backend.execShell(shellCmd, {
        cwd: this._cwd ?? undefined,
        timeout: timeoutSec,
      });
      let output = result.stdout;
      if (result.stderr) {
        output = output ? output + '\n' + result.stderr : result.stderr;
      }
      if (output.length > 30000) {
        output = output.slice(0, 30000) + '\n... (output truncated)';
      }
      if (result.exitCode === -1 && result.stderr.includes('timed')) {
        return new ToolChunk({
          content: [new TextBlock(`Command timed out after ${timeoutMs}ms: ${command}`)],
          state: ToolResultState.ERROR,
          isLast: true,
        });
      }
      if (result.exitCode !== 0) {
        const errMsg = `Command failed: ${command}\n${output}`.slice(0, 30000);
        return new ToolChunk({
          content: [new TextBlock(errMsg)],
          state: ToolResultState.ERROR,
          isLast: true,
        });
      }
      return new ToolChunk({
        content: [new TextBlock(output)],
        state: ToolResultState.RUNNING,
        isLast: true,
      });
    } catch (err: any) {
      return new ToolChunk({
        content: [new TextBlock(`Command failed: ${command}\nError: ${String(err)}`)],
        state: ToolResultState.ERROR,
        isLast: true,
      });
    }
  }
  private _extractDangerousPaths(command: string): string[] {
    const dangerous: string[] = [];
    const paths = this._bashParser.extractFilePaths(command);
    for (const [, p] of paths) {
      if (this.isDangerousPath(p)) dangerous.push(p);
    }
    return dangerous;
  }
  private async _checkDangerousRemovalPath(command: string): Promise<string | null> {
    const subcommands = splitCompoundCmdSimple(command);
    for (const sub of subcommands) {
      const tokens = sub.trim().split(/\s+/);
      const base = tokens[0];
      if (base !== 'rm' && base !== 'rmdir') continue;
      for (let i = 1; i < tokens.length; i++) {
        const tok = tokens[i].replace(/^['"]|['"]$/g, '');
        if (tok.startsWith('-')) continue;
        if (await this._isDangerousRemovalPath(tok)) return tok;
      }
    }
    return null;
  }
  private async _isDangerousRemovalPath(p: string): Promise<boolean> {
    if (p === '*' || p === './*' || p === '/') return true;
    if (p.endsWith('/*') || p.endsWith('\\*')) return true;
    const expanded = await this._backend.expandUser(p);
    const cwd = await this._backend.getCwd();
    const absPath = this._backend.absolutePath(expanded, cwd);
    const home = await this._backend.expandUser('~');
    if (absPath === home) return true;
    const parent = this._backend.dirname(absPath);
    if (absPath === parent) return true;
    if (this._backend.dirname(parent) === parent) return true;
    return false;
  }
}
function splitCompoundCmdSimple(cmd: string): string[] {
  const parts: string[] = [];
  let cur = '';
  let inS = false, inD = false;
  for (let i = 0; i < cmd.length; i++) {
    const ch = cmd[i], n = cmd[i + 1];
    if (ch === "'" && !inD) { inS = !inS; cur += ch; continue; }
    if (ch === '"' && !inS) { inD = !inD; cur += ch; continue; }
    if (inS || inD) { cur += ch; continue; }
    if ((ch === ';' && n === ';') || (ch === '|' && n === '|') || (ch === '&' && n === '&') || (ch === '|' && n !== '|')) {
      if (cur.trim()) parts.push(cur.trim());
      cur = '';
      if ((ch === ';' && n === ';') || (ch === '|' && n === '|') || (ch === '&' && n === '&')) i++;
      continue;
    }
    cur += ch;
  }
  if (cur.trim()) parts.push(cur.trim());
  return parts.length > 0 ? parts : [cmd];
}
function escapeRegexForWildcard(pattern: string): string {
  let result = '';
  let i = 0;
  while (i < pattern.length) {
    if (pattern[i] === '\\' && i + 1 < pattern.length) {
      result += '\\' + pattern[i + 1];
      i += 2;
    } else if (pattern[i] === '*') {
      result += '.*';
      i++;
    } else {
      result += pattern[i].replace(/[.+?^${}()|[\]\\]/g, '\\$&');
      i++;
    }
  }
  return result;
}
