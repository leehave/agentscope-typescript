/**
 * Bash command parser — regex-based replacement for tree-sitter-bash AST.
 * Port of agentscope.tool._builtin._bash_parser
 *
 * The Python original uses tree-sitter for AST-level parsing; this
 * version uses regex and token-splitting heuristics for the same
 * purposes (read-only detection, path extraction, injection risk).
 * It is less precise for deeply nested compound commands but covers
 * the 99 % case without pulling in a native parser.
 */

import { DANGEROUS_COMMANDS, DANGEROUS_NODE_TYPES } from '../constants.js';

// ── Constants ──────────────────────────────────────────────────

const SAFE_COMMANDS = new Set([
  'echo', 'cat', 'ls', 'pwd', 'cd', 'true', 'false',
  'printf', 'grep', 'tee',
]);

const SAFE_ENV_VARS = new Set([
  'NODE_ENV', 'PYTHONUNBUFFERED', 'RUST_LOG', 'LANG', 'TERM',
  'NO_COLOR', 'FORCE_COLOR', 'DEBUG', 'VERBOSE', 'CI',
  'PATH', 'HOME', 'USER', 'SHELL', 'EDITOR', 'PAGER',
  'TZ', 'LC_ALL', 'LC_CTYPE', 'COLUMNS', 'LINES',
  'CLICOLOR', 'CLICOLOR_FORCE',
]);

const READ_ONLY_COMMANDS = new Set([
  'ls', 'cat', 'head', 'tail', 'less', 'more', 'file',
  'stat', 'wc', 'grep', 'rg', 'ag', 'ack', 'find', 'tree',
  'pwd', 'which', 'whereis', 'type',
  'git status', 'git log', 'git diff', 'git show',
  'git branch', 'git tag', 'git remote', 'git ls-files',
  'git ls-tree', 'git cat-file', 'git rev-parse',
  'git rev-list', 'git describe', 'git shortlog',
  'git blame', 'git grep', 'git reflog',
  'git config --get', 'git config --list',
  'docker ps', 'docker images', 'docker inspect',
  'docker logs', 'docker version', 'docker info',
  'gh repo view', 'gh issue list', 'gh pr list', 'gh status',
  'python --version', 'python -V',
  'node --version', 'node -v',
  'npm list', 'npm ls', 'pip list', 'pip show',
]);

const FILE_COMMANDS = new Set([
  'rm', 'mv', 'cp', 'chmod', 'chown', 'chgrp', 'touch',
  'ln', 'sed', 'mkdir', 'rmdir',
]);

const FIND_MUTATING_PREDICATES = new Set([
  '-delete', '-exec', '-execdir', '-fls',
  '-fprint', '-fprint0', '-fprintf', '-ok', '-okdir',
]);

// ── Compound-command splitter ──────────────────────────────────

/**
 * Split a compound command on &&, ||, ;, |.
 * Handles quoted strings so separators inside quotes are not split.
 */
function splitCompoundCommand(cmd: string): string[] {
  const parts: string[] = [];
  let current = '';
  let inSingle = false;
  let inDouble = false;
  let depth = 0;

  for (let i = 0; i < cmd.length; i++) {
    const ch = cmd[i];
    const next = cmd[i + 1];

    if (ch === '\\' && (inSingle || inDouble)) {
      current += ch + (cmd[i + 1] ?? '');
      i++;
      continue;
    }
    if (ch === "'" && !inDouble) { inSingle = !inSingle; current += ch; continue; }
    if (ch === '"' && !inSingle) { inDouble = !inDouble; current += ch; continue; }
    if (inSingle || inDouble) { current += ch; continue; }

    if (ch === '(') { depth++; current += ch; continue; }
    if (ch === ')') { depth--; current += ch; continue; }

    // Only split at top level
    if (depth === 0) {
      if (ch === ';' && next === ';') { parts.push(current.trim()); current = ''; i++; continue; }
      if (ch === '|' && next === '|') { parts.push(current.trim()); current = ''; i++; continue; }
      if (ch === '&' && next === '&') { parts.push(current.trim()); current = ''; i++; continue; }
      if (ch === '|' && next !== '|') { parts.push(current.trim()); current = ''; i++; continue; }
    }

    current += ch;
  }
  const last = current.trim();
  if (last) parts.push(last);
  return parts.length > 0 ? parts : [cmd];
}

/**
 * Get the first word (command name) from a command string,
 * skipping leading env var assignments.
 */
function getCommandBase(cmd: string): string {
  const tokens = cmd.trim().split(/\s+/);
  let i = 0;
  while (i < tokens.length && tokens[i].includes('=')) i++;
  return tokens[i] ?? '';
}

function removeQuotes(s: string): string {
  return s.replace(/^['"]/, '').replace(/['"]$/, '');
}

// ── Tokenisation helpers ───────────────────────────────────────

/** Split a command into tokens, respecting quotes. */
function shellTokenize(cmd: string): string[] {
  const tokens: string[] = [];
  let current = '';
  let inSingle = false;
  let inDouble = false;

  for (let i = 0; i < cmd.length; i++) {
    const ch = cmd[i];
    if (ch === '\\' && (inSingle || inDouble)) {
      current += ch + (cmd[i + 1] ?? '');
      i++;
      continue;
    }
    if (ch === "'" && !inDouble) { inSingle = !inSingle; current += ch; continue; }
    if (ch === '"' && !inSingle) { inDouble = !inDouble; current += ch; continue; }
    if (inSingle || inDouble) { current += ch; continue; }
    if (ch === ' ' || ch === '\t') {
      if (current) { tokens.push(current); current = ''; }
      continue;
    }
    current += ch;
  }
  if (current) tokens.push(current);
  return tokens;
}

// ── Exported class ─────────────────────────────────────────────

export class BashCommandParser {
  /**
   * Check if an entire command (possibly compound) is read-only.
   */
  isReadOnlyCommand(command: string): boolean {
    const cmd = command.trim();
    if (!cmd) return false;

    // Output redirections make it NOT read-only
    if (cmd.includes('>')) {
      // But ignore > inside strings — quick check: if > appears outside quotes
      let inS = false, inD = false;
      for (let i = 0; i < cmd.length; i++) {
        const ch = cmd[i];
        if (ch === "'" && !inD) { inS = !inS; continue; }
        if (ch === '"' && !inS) { inD = !inD; continue; }
        if (inS || inD) continue;
        if (ch === '>') return false;
      }
    }

    const subcommands = splitCompoundCommand(cmd);
    for (const sub of subcommands) {
      if (!this._isSingleReadOnly(sub)) return false;
    }
    return true;
  }

  private _isSingleReadOnly(cmd: string): boolean {
    const trimmed = cmd.trim();
    if (!trimmed) return true;

    // Exact match
    if (READ_ONLY_COMMANDS.has(trimmed)) return true;

    // Prefix match
    for (const ro of READ_ONLY_COMMANDS) {
      if (trimmed === ro || trimmed.startsWith(ro + ' ')) return true;
    }

    // Mutating find
    if (this._isMutatingFind(trimmed)) return false;

    // Base command
    const base = getCommandBase(trimmed);
    if (SAFE_COMMANDS.has(base)) return true;

    return false;
  }

  private _isMutatingFind(cmd: string): boolean {
    const tokens = shellTokenize(cmd);
    if (tokens[0] === 'find') {
      for (const t of tokens) {
        if (FIND_MUTATING_PREDICATES.has(t)) return true;
      }
    }
    return false;
  }

  /**
   * Extract file paths from a command.
   * Returns tuples of [commandName, path].
   */
  extractFilePaths(command: string): Array<[string, string]> {
    const paths: Array<[string, string]> = [];
    const subcommands = splitCompoundCommand(command);

    for (const sub of subcommands) {
      const tokens = shellTokenize(sub);
      for (let i = 0; i < tokens.length; i++) {
        const tok = tokens[i];
        // Redirections
        if (['>', '>>', '2>', '&>'].includes(tok) && i + 1 < tokens.length) {
          paths.push(['redirect', removeQuotes(tokens[i + 1])]);
        }
        // File-manipulating commands
        const base = getCommandBase(sub);
        if (FILE_COMMANDS.has(base)) {
          for (let j = 1; j < tokens.length; j++) {
            const arg = removeQuotes(tokens[j]);
            if (arg.startsWith('-')) continue;
            paths.push([base, arg]);
          }
          break;
        }
      }
    }
    return paths;
  }

  /**
   * Extract output redirection targets.
   */
  extractRedirections(command: string): string[] {
    const redirs: string[] = [];
    const tokens = shellTokenize(command);
    for (let i = 0; i < tokens.length; i++) {
      if (['>', '>>', '2>', '&>'].includes(tokens[i]) && i + 1 < tokens.length) {
        redirs.push(removeQuotes(tokens[i + 1]));
      }
    }
    return redirs;
  }

  /**
   * Extract command prefixes (first 2 words) for permission suggestions.
   */
  extractCommandPrefixes(command: string, maxPrefixes = 5): string[] {
    const prefixes: string[] = [];
    const seen = new Set<string>();
    const subcommands = splitCompoundCommand(command);

    for (const sub of subcommands.slice(0, maxPrefixes)) {
      const prefix = this._extractPrefix(sub);
      if (prefix && !seen.has(prefix) && prefixes.length < maxPrefixes) {
        prefixes.push(prefix);
        seen.add(prefix);
      }
    }
    return prefixes;
  }

  private _extractPrefix(subcmd: string): string | null {
    const trimmed = subcmd.trim();
    if (!trimmed) return null;

    const tokens = shellTokenize(trimmed);
    if (tokens.length < 2) return null;

    // Skip env vars
    let i = 0;
    const envVars: string[] = [];
    while (i < tokens.length && tokens[i].includes('=')) {
      const varName = tokens[i].split('=')[0];
      envVars.push(varName);
      i++;
    }

    // Unsafe env vars
    if (envVars.some(v => !SAFE_ENV_VARS.has(v))) return null;

    const cmdName = tokens[i]?.toLowerCase();
    if (!cmdName || SAFE_COMMANDS.has(cmdName)) return null;

    // Return first 2 words after env vars
    const remaining = tokens.slice(i);
    if (remaining.length >= 2 && !remaining[1].startsWith('-')) {
      return remaining.slice(0, 2).join(' ');
    }
    return null;
  }

  /**
   * Check for dangerous command patterns.
   */
  checkDangerousCommand(command: string): string | null {
    const normalized = command.trim().replace(/\s+/g, ' ');
    for (const pattern of DANGEROUS_COMMANDS) {
      if (pattern === 'dd') {
        // Word-boundary match for short patterns
        const re = new RegExp(`\\b${escapeRegex(pattern)}\\b`);
        if (re.test(normalized)) return pattern;
      } else {
        if (normalized.includes(pattern)) return pattern;
      }
    }
    return null;
  }

  /**
   * Check sed command constraints.
   */
  checkSedConstraints(command: string, dangerousFiles: string[]): string | null {
    if (!command.includes('sed')) return null;

    const tokens = shellTokenize(command);
    let sedIdx = -1;
    for (let i = 0; i < tokens.length; i++) {
      if (tokens[i] === 'sed' || tokens[i].endsWith('/sed')) { sedIdx = i; break; }
    }
    if (sedIdx === -1) return null;

    const args = tokens.slice(sedIdx + 1);
    const flags: string[] = [];
    const expressions: string[] = [];
    const fileArgs: string[] = [];
    let foundExpr = false;

    let idx = 0;
    while (idx < args.length) {
      const arg = args[idx];
      if (arg.startsWith('-') && !arg.startsWith('--')) {
        for (const ch of arg.slice(1)) flags.push(ch);
        idx++;
      } else if (arg === '--in-place') {
        flags.push('i');
        idx++;
      } else if (arg === '-e' || arg === '--expression') {
        if (idx + 1 < args.length) { expressions.push(args[idx + 1]); idx += 2; }
        else idx++;
      } else if (arg.startsWith('-')) {
        idx++;
      } else {
        if (!foundExpr) { expressions.push(arg); foundExpr = true; }
        else { fileArgs.push(arg); }
        idx++;
      }
    }

    if (expressions.length === 0) return 'sed command missing expression';

    const allowedFlags = new Set(['n', 'E', 'e', 'i']);
    for (const f of flags) {
      if (!allowedFlags.has(f)) return `sed flag -${f} not allowed`;
    }

    const hasN = flags.includes('n');
    const hasI = flags.includes('i');

    for (const expr of expressions) {
      // Deny w/W (write)
      if (/\/([wW])\s+\S+/.test(expr) || expr.endsWith('/w') || expr.endsWith('/W')) {
        return 'sed write operation (w/W) not allowed';
      }
      // Deny e/E (execute)
      if (/[\/]([eE])(?:\s|$)/.test(expr) || expr.endsWith('/e') || expr.endsWith('/E')) {
        return 'sed execute operation (e/E) not allowed';
      }
      if (expr.includes('{') || expr.includes('}')) return 'sed curly braces not allowed';
      if (expr.startsWith('!')) return 'sed negation (!) not allowed';

      // Allow line printing with -n (e.g., "5p" or "3,10p")
      if (hasN && /^\d+p$/.test(expr)) continue;
      if (hasN && /^\d+,\d+p$/.test(expr)) continue;

      // Allow substitution (s/pattern/replacement/flags)
      if (/^s[\/|#]/.test(expr)) {
        const delimiter = expr[1];
        const parts = expr.slice(2).split(delimiter);
        if (parts.length >= 2) {
          const subFlags = parts.slice(2).join(delimiter);
          if (!subFlags || /^[gp0123456789]+$/.test(subFlags)) continue;
        }
      }

      return `sed expression '${expr}' not in allowlist`;
    }

    // Check -i with dangerous files
    if (hasI && fileArgs.length > 0) {
      for (const filePath of fileArgs) {
        for (const dangerous of dangerousFiles) {
          if (filePath.includes(dangerous) || filePath.endsWith(dangerous)) {
            return `sed -i modifying dangerous file: ${filePath}`;
          }
        }
      }
    }

    return null;
  }

  /**
   * Check if a command contains dynamic expansions that cannot be
   * statically analysed (injection risk).
   */
  checkInjectionRisk(command: string): string | null {
    // Detect $() command substitution
    if (/\$\(/.test(command) || /`[^`]+`/.test(command)) {
      return 'Command contains command substitution which cannot be statically analysed';
    }

    // Detect process substitution <()
    if (/<\(/.test(command)) {
      return 'Command contains process substitution which cannot be statically analysed';
    }

    // Detect for/while/until loops
    if (/;\s*(for|while|until)\s+/.test(command)) {
      return 'Command contains loop which cannot be statically analysed';
    }

    // Detect if/case
    if (/;\s*(if|case)\s+/.test(command)) {
      return 'Command contains conditional which cannot be statically analysed';
    }

    // Detect function definitions
    if (/\w+\s*\(\s*\)\s*\{/.test(command)) {
      return 'Command contains function definition which cannot be statically analysed';
    }

    // Detect test commands [[ ]]
    if (/\[\[/.test(command) && /\]\]/.test(command)) {
      return 'Command contains test command which cannot be statically analysed';
    }

    return null;
  }
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
