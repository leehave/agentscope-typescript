/**
 * E2B sandbox BackendBase implementation.
 *
 * Port of agentscope.workspace._e2b._e2b_backend.E2BBackend
 *
 * Wraps the E2B SDK's commands.run and files.read/write APIs into
 * the three backend primitives (execShell, readFile, writeFile).
 */

import * as path from 'node:path';
import { BackendBase, type ExecResult } from '../tool/builtin/backend.js';
import { Sandbox } from '@e2b/sdk';

/**
 * Backend that delegates to a running E2B sandbox.
 */
export class E2BBackend extends BackendBase {
  private _sandbox: Sandbox;
  private _workdir: string;

  constructor(sandbox: Sandbox, workdir: string) {
    super();
    this._sandbox = sandbox;
    this._workdir = workdir;
  }

  async getCwd(): Promise<string> {
    return this._workdir;
  }

  async execShell(
    command: string[],
    options?: { cwd?: string; timeout?: number },
  ): Promise<ExecResult> {
    // E2B commands API takes a single shell string
    const cmdStr = command.map((c) => `'${c.replace(/'/g, "'\\''")}'`).join(' ');
    try {
      const result = await this._sandbox.commands.run(cmdStr, {
        cwd: options?.cwd ?? this._workdir,
        timeoutMs: options?.timeout,
      });
      return {
        exitCode: result.exitCode ?? 0,
        stdout: result.stdout ?? '',
        stderr: result.stderr ?? '',
      };
    } catch (err: any) {
      return {
        exitCode: -1,
        stdout: '',
        stderr: String(err?.message ?? err),
      };
    }
  }

  async readFile(filePath: string): Promise<Uint8Array> {
    try {
      const data = await this._sandbox.files.read(filePath);
      return Buffer.from(data);
    } catch {
      throw new Error(`File not found in sandbox: ${filePath}`);
    }
  }

  async writeFile(filePath: string, data: Uint8Array): Promise<void> {
    const dir = path.posix.dirname(filePath);
    await this.execShell(['mkdir', '-p', dir]);
    await this._sandbox.files.write(filePath, Buffer.from(data).toString('utf-8'));
  }

  // ── Path helpers (posix — sandboxes are Linux) ─────────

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
}
