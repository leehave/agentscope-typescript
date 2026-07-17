/**
 * Docker container BackendBase implementation.
 *
 * Port of agentscope.workspace._docker._docker_backend.DockerBackend
 */

import * as path from 'node:path';
import Docker from 'dockerode';
import { BackendBase, type ExecResult } from '../tool/builtin/backend.js';

/**
 * Backend that delegates to a running Docker container.
 */
export class DockerBackend extends BackendBase {
  private _container: Docker.Container;
  private _workdir: string;

  constructor(container: Docker.Container, workdir: string) {
    super();
    this._container = container;
    this._workdir = workdir;
  }

  async getCwd(): Promise<string> {
    return this._workdir;
  }

  async execShell(
    command: string[],
    options?: { cwd?: string; timeout?: number },
  ): Promise<ExecResult> {
    const exec = await this._container.exec({
      Cmd: command,
      WorkingDir: options?.cwd ?? this._workdir,
      AttachStdout: true,
      AttachStderr: true,
    });

    const stream = await exec.start({ Detach: false, Tty: false });
    const stdoutParts: Buffer[] = [];
    const stderrParts: Buffer[] = [];

    return new Promise<ExecResult>((resolve) => {
      const timer = options?.timeout != null
        ? setTimeout(() => {
            resolve({
              exitCode: -1,
              stdout: Buffer.concat(stdoutParts).toString('utf-8'),
              stderr: Buffer.concat(stderrParts).toString('utf-8') + '\ntimed out',
            });
          }, options.timeout! * 1000)
        : null;

      const demux = new Docker();
      (demux as any).modem = undefined;
      const demuxed = (stream as any) as NodeJS.ReadableStream;
      demuxed.on('data', (chunk: Buffer) => {
        if (chunk.length < 8) return;
        const streamType = chunk.readUInt8(0);
        const data = chunk.subarray(8);
        if (streamType === 1) stdoutParts.push(data);
        else if (streamType === 2) stderrParts.push(data);
      });
      demuxed.on('end', async () => {
        if (timer) clearTimeout(timer);
        try {
          const info = await exec.inspect();
          resolve({
            exitCode: info.ExitCode ?? 0,
            stdout: Buffer.concat(stdoutParts).toString('utf-8'),
            stderr: Buffer.concat(stderrParts).toString('utf-8'),
          });
        } catch {
          resolve({
            exitCode: -1,
            stdout: Buffer.concat(stdoutParts).toString('utf-8'),
            stderr: Buffer.concat(stderrParts).toString('utf-8'),
          });
        }
      });
      demuxed.on('error', () => {
        if (timer) clearTimeout(timer);
        resolve({
          exitCode: -1,
          stdout: Buffer.concat(stdoutParts).toString('utf-8'),
          stderr: Buffer.concat(stderrParts).toString('utf-8'),
        });
      });
    });
  }

  async readFile(filePath: string): Promise<Uint8Array> {
    const result = await this.execShell(['cat', filePath]);
    if (result.exitCode !== 0) {
      throw new Error(`File not found in container: ${filePath}`);
    }
    return Buffer.from(result.stdout, 'utf-8');
  }

  async writeFile(filePath: string, data: Uint8Array): Promise<void> {
    const dir = path.posix.dirname(filePath);
    await this.execShell(['mkdir', '-p', dir]);
    // Write via tee
    const base64 = Buffer.from(data).toString('base64');
    const cmd = `echo ${base64} | base64 -d > ${filePath}`;
    await this.execShell(['sh', '-c', cmd]);
  }

  // ── Path helpers (posix — containers are Linux) ────────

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
