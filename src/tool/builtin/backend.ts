/**
 * Backend abstraction for built-in tools.
 * Port of agentscope.tool._builtin._backend
 *
 * Every backend implements three abstract primitives (execShell,
 * readFile, writeFile). The remaining filesystem operations are
 * derived from execShell on the base class and can be overridden
 * for performance.
 */

import { execFile } from 'node:child_process';
import { promises as fsp, existsSync, statSync } from 'node:fs';
import * as path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

// ── ExecResult ────────────────────────────────────────────────

export interface ExecResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

export function execResultOk(r: ExecResult): boolean {
  return r.exitCode === 0;
}

// ── Helpers ──────────────────────────────────────────────────

/** Normalize CRLF/CR to LF. */
export function normalizeNewlines(text: string): string {
  return text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
}

// ── BackendBase ──────────────────────────────────────────────

export abstract class BackendBase {
  // ── Abstract primitives ──────────────────────────────────

  abstract execShell(
    command: string[],
    options?: { cwd?: string; timeout?: number },
  ): Promise<ExecResult>;

  abstract readFile(path: string): Promise<Uint8Array>;

  abstract writeFile(path: string, data: Uint8Array): Promise<void>;

  // ── Path helpers (pure string ops) ───────────────────────

  joinPath(...segments: string[]): string {
    return path.posix.join(...segments);
  }

  dirname(p: string): string {
    return path.posix.dirname(p);
  }

  basename(p: string): string {
    return path.posix.basename(p);
  }

  isAbsolutePath(p: string): boolean {
    return path.posix.isAbsolute(p);
  }

  normalizePath(p: string): string {
    return path.posix.normalize(p);
  }

  absolutePath(p: string, cwd: string): string {
    if (path.posix.isAbsolute(p)) return path.posix.normalize(p);
    return path.posix.normalize(path.posix.join(cwd, p));
  }

  // ── Derived filesystem ops (shell-based defaults) ───────

  async getCwd(): Promise<string> {
    const result = await this.execShell(['pwd']);
    return result.stdout.trim();
  }

  async expandUser(p: string): Promise<string> {
    if (!p || p[0] !== '~') return p;
    if (p.length > 1 && p[1] !== '/' && p[1] !== path.posix.sep) return p;
    const result = await this.execShell(['printenv', 'HOME']);
    const home = result.stdout.trim();
    if (!home) return p;
    return home + p.slice(1);
  }

  async fileExists(p: string): Promise<boolean> {
    const result = await this.execShell(['test', '-e', p]);
    return result.exitCode === 0;
  }

  async isDirectory(p: string): Promise<boolean> {
    const result = await this.execShell(['test', '-d', p]);
    return result.exitCode === 0;
  }

  async listDir(p: string, recursive = false): Promise<string[]> {
    if (recursive) {
      const result = await this.execShell(['find', p, '-type', 'f', '-print0']);
      if (result.exitCode !== 0) return [];
      return result.stdout
        .split('\0')
        .map(s => s.trim())
        .filter(s => s.length > 0);
    }
    const result = await this.execShell([
      'find', p, '-mindepth', '1', '-maxdepth', '1',
      '-printf', '%f\\0',
    ]);
    if (result.exitCode !== 0) return [];
    return result.stdout
      .split('\0')
      .map(s => s.trim())
      .filter(s => s.length > 0);
  }

  async statMtime(p: string): Promise<number | null> {
    const quoted = `'${p.replace(/'/g, "'\\''")}'`;
    const script = `stat -c %Y ${quoted} 2>/dev/null || stat -f %m ${quoted} 2>/dev/null`;
    const result = await this.execShell(['/bin/sh', '-c', script]);
    if (result.exitCode !== 0) return null;
    const val = parseFloat(result.stdout.trim());
    return Number.isNaN(val) ? null : val;
  }

  async deletePath(p: string): Promise<void> {
    await this.execShell(['rm', '-rf', p]);
  }
}

// ── LocalBackend ──────────────────────────────────────────────

export class LocalBackend extends BackendBase {
  async execShell(
    command: string[],
    options?: { cwd?: string; timeout?: number },
  ): Promise<ExecResult> {
    try {
      const { stdout, stderr } = await execFileAsync(
        command[0],
        command.slice(1),
        {
          cwd: options?.cwd,
          timeout: options?.timeout != null ? options.timeout * 1000 : undefined,
          maxBuffer: 10 * 1024 * 1024, // 10 MB
        },
      );
      return { exitCode: 0, stdout, stderr };
    } catch (err: any) {
      if (err?.code === 'ENOENT') {
        return { exitCode: 127, stdout: '', stderr: `Command not found: ${command[0]}` };
      }
      if (err?.killed || err?.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') {
        return { exitCode: -1, stdout: err.stdout ?? '', stderr: err.stderr ?? 'timed out' };
      }
      return {
        exitCode: err?.code ?? 1,
        stdout: err.stdout ?? '',
        stderr: err.stderr ?? String(err),
      };
    }
  }

  async readFile(filePath: string): Promise<Uint8Array> {
    return new Uint8Array(await fsp.readFile(filePath));
  }

  async writeFile(filePath: string, data: Uint8Array): Promise<void> {
    await fsp.mkdir(path.dirname(filePath), { recursive: true });
    await fsp.writeFile(filePath, data);
  }

  async getCwd(): Promise<string> {
    return process.cwd();
  }

  async expandUser(p: string): Promise<string> {
    if (!p || p[0] !== '~') return p;
    if (p.length > 1 && p[1] !== '/' && p[1] !== path.sep) return p;
    const home = process.env.HOME || process.env.USERPROFILE || '';
    if (!home) return p;
    const rest = p.slice(1);
    return home + (rest.startsWith('/') || rest.startsWith('\\') ? rest : '/' + rest);
  }

  async fileExists(p: string): Promise<boolean> {
    return existsSync(p);
  }

  async isDirectory(p: string): Promise<boolean> {
    try {
      return statSync(p).isDirectory();
    } catch {
      return false;
    }
  }

  joinPath(...segments: string[]): string {
    return path.join(...segments);
  }

  dirname(p: string): string {
    return path.dirname(p);
  }

  basename(p: string): string {
    return path.basename(p);
  }

  isAbsolutePath(p: string): boolean {
    return path.isAbsolute(p);
  }

  normalizePath(p: string): string {
    return path.normalize(p);
  }

  absolutePath(p: string, cwd: string): string {
    if (path.isAbsolute(p)) return path.normalize(p);
    return path.normalize(path.join(cwd, p));
  }

  async listDir(p: string, recursive = false): Promise<string[]> {
    if (recursive) {
      const results: string[] = [];
      const walk = async (dir: string) => {
        let entries: string[];
        try {
          entries = await fsp.readdir(dir, );
        } catch {
          return;
        }
        for (const entry of entries) {
          const full = path.join(dir, entry);
          try {
            const s = await fsp.stat(full);
            if (s.isDirectory()) {
              await walk(full);
            } else {
              results.push(full);
            }
          } catch {
            continue;
          }
        }
      };
      await walk(p);
      return results;
    }
    try {
      return await fsp.readdir(p);
    } catch {
      return [];
    }
  }

  async statMtime(p: string): Promise<number | null> {
    try {
      const s = statSync(p);
      return s.mtimeMs / 1000;
    } catch {
      return null;
    }
  }

  async deletePath(p: string): Promise<void> {
    await fsp.rm(p, { recursive: true, force: true });
  }
}
