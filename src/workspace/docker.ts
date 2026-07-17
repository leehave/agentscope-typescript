/**
 * DockerWorkspace — sandboxed workspace backed by a Docker container.
 *
 * Port of agentscope.workspace._docker._docker_workspace.DockerWorkspace
 *
 * Container lifecycle (build + run + stop) via dockerode.
 * Workspace is ephemeral by default; optional host_workdir bind-mount
 * makes it persistent.
 */

import * as path from 'node:path';
import { promises as fsp } from 'node:fs';
import Docker from 'dockerode';
import { DockerBackend } from './docker-backend.js';
import { WorkspaceBase } from './base.js';
import { DEFAULT_WORKSPACE_INSTRUCTIONS } from './utils.js';
import { logger } from '../utils/logging.js';
import type { MCPClient } from '../mcp/client.js';

export const CONTAINER_WORKDIR = '/workspace';
export const DEFAULT_GATEWAY_PORT = 5600;

export class DockerWorkspace extends WorkspaceBase {
  /** Container-side workdir path. */
  workdir: string = CONTAINER_WORKDIR;

  /** Docker base image name. */
  baseImage: string;

  /** Host directory bind-mounted to /workspace (null = ephemeral). */
  hostWorkdir: string | null;

  /** Optional Node.js major version to install in the image. */
  nodeVersion: string | undefined;

  /** Environment variables for the container. */
  env: Record<string, string>;

  /** System-prompt fragment. */
  instructions: string;

  // ── Runtime state ────────────────────────────────────

  private _docker: Docker | null = null;
  private _container: Docker.Container | null = null;
  declare protected _backend: DockerBackend | null;

  constructor(opts: {
    workspaceId?: string;
    baseImage?: string;
    hostWorkdir?: string | null;
    nodeVersion?: string;
    env?: Record<string, string>;
    instructions?: string;
    defaultMcps?: MCPClient[];
    skillPaths?: string[];
  }) {
    super({
      workspaceId: opts.workspaceId,
      defaultMcps: opts.defaultMcps,
      skillPaths: opts.skillPaths,
    });

    this.baseImage = opts.baseImage ?? 'python:3.11-slim';
    this.hostWorkdir = opts.hostWorkdir ?? null;
    this.nodeVersion = opts.nodeVersion;
    this.env = { ...(opts.env ?? {}) };
    this.instructions = (opts.instructions ?? DEFAULT_WORKSPACE_INSTRUCTIONS)
      .replace('{backend}', 'Docker-based')
      .replace('{workdir}', this.workdir);

    this._backend = null;
  }

  get isPersistent(): boolean {
    return this.hostWorkdir !== null;
  }

  // ── Lifecycle ────────────────────────────────────────

  async initialize(): Promise<void> {
    if (this.isAlive) return;

    this._docker = new Docker();

    // Build or pull the image
    await this._ensureImage();

    // Create and start the container
    const hostConfig: Docker.HostConfig = {};
    if (this.hostWorkdir) {
      await fsp.mkdir(this.hostWorkdir, { recursive: true });
      const absHost = path.resolve(this.hostWorkdir);
      hostConfig.Binds = [`${absHost}:${CONTAINER_WORKDIR}:rw`];
    }

    const envList = Object.entries(this.env).map(
      ([k, v]) => `${k}=${v}`,
    );

    this._container = await this._docker.createContainer({
      Image: this._imageTag(),
      Cmd: ['sleep', 'infinity'],
      WorkingDir: CONTAINER_WORKDIR,
      Env: envList.length > 0 ? envList : undefined,
      HostConfig: hostConfig,
    });
    await this._container.start();

    this._backend = new DockerBackend(this._container, CONTAINER_WORKDIR);

    // Create workspace directories
    await this._backend.execShell([
      'mkdir', '-p',
      CONTAINER_WORKDIR,
      this._dataDir,
      this._skillsDir,
      this._sessionsDir,
    ]);

    this.isAlive = true;
    logger.info('DockerWorkspace initialized (id=%s)', this.workspaceId);
  }

  async close(): Promise<void> {
    if (this._container) {
      try {
        await this._container.kill();
      } catch { /* ignore */ }
      try {
        await this._container.remove({ force: true });
      } catch { /* ignore */ }
      this._container = null;
    }
    this._backend = null;
    this.isAlive = false;
  }

  async getInstructions(): Promise<string> {
    return this.instructions;
  }

  // ── MCP management ────────────────────────────────────

  async addMcp(mcpClient: MCPClient): Promise<void> {
    this._mcps.push(mcpClient);
    await this._saveMcpFile();
  }

  async removeMcp(name: string): Promise<void> {
    this._mcps = this._mcps.filter((m) => m.name !== name);
    await this._saveMcpFile();
  }

  // ── Internals ─────────────────────────────────────────

  private _imageTag(): string {
    // Use base image tag; for custom images, use `agentscope-workspace`
    return `agentscope-workspace:${this.workspaceId.slice(0, 12)}`;
  }

  private async _ensureImage(): Promise<void> {
    const tag = this._imageTag();
    try {
      await this._docker!.getImage(tag).inspect();
      logger.info('DockerWorkspace: image %s exists locally', tag);
      return;
    } catch {
      // Image doesn't exist — pull the base image
    }

    logger.info(
      'DockerWorkspace: pulling base image %s ...',
      this.baseImage,
    );
    const stream = await this._docker!.pull(this.baseImage, {});
    await new Promise<void>((resolve, reject) => {
      (this._docker as any).modem.followProgress(
        stream,
        (err: any) => (err ? reject(err) : resolve()),
      );
    });

    // Tag for our workspace
    const baseImage = await this._docker!.getImage(this.baseImage);
    await baseImage.tag({ repo: tag.split(':')[0], tag: tag.split(':')[1] });
    logger.info('DockerWorkspace: image %s ready', tag);
  }
}
