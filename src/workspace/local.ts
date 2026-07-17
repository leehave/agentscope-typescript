/**
 * LocalWorkspace — local-directory workspace.
 *
 * Layout::
 *
 *     {workdir}/
 *     \u251c\u2500\u2500 .mcp          # persisted MCP client configs (JSON array)
 *     \u251c\u2500\u2500 data/         # offloaded multimodal files
 *     \u251c\u2500\u2500 skills/       # skill subdirectories
 *     \u2514\u2500\u2500 sessions/     # per-session context and tool-result files
 *
 * Port of agentscope.workspace._local_workspace.LocalWorkspace
 */

import * as path from 'node:path';
import * as crypto from 'node:crypto';
import { promises as fsp } from 'node:fs';

import { LocalBackend } from '../tool/builtin/backend.js';
import { logger } from '../utils/logging.js';
import { MCPClient } from '../mcp/client.js';
import type { Skill } from '../skill/base.js';
import type { SkillEntry, SkillsFile } from './types.js';
import {
  DEFAULT_WORKSPACE_INSTRUCTIONS,
  SKILLS_INDEX_FILE,
  sanitizeDirName,
  parseFrontmatter,
} from './utils.js';
import { WorkspaceBase } from './base.js';

// ── Simple promise-based async mutex ─────────────────────────────

class AsyncMutex {
  private _locked = false;
  private _queue: Array<() => void> = [];

  async acquire(): Promise<void> {
    if (!this._locked) {
      this._locked = true;
      return;
    }
    return new Promise<void>(resolve => {
      this._queue.push(() => {
        this._locked = true;
        resolve();
      });
    });
  }

  release(): void {
    if (this._queue.length > 0) {
      const next = this._queue.shift()!;
      next();
    } else {
      this._locked = false;
    }
  }

  async run<T>(fn: () => Promise<T>): Promise<T> {
    await this.acquire();
    try {
      return await fn();
    } finally {
      this.release();
    }
  }
}

// ── LocalWorkspace ───────────────────────────────────────────────

export class LocalWorkspace extends WorkspaceBase {
  /** Instructions template for the system prompt. */
  instructions: string;

  /** The local backend instance. */
  declare protected _backend: LocalBackend;

  /** Async mutex for MCP operations. */
  private _mcpMutex = new AsyncMutex();

  /** Async mutex for skill operations. */
  private _skillMutex = new AsyncMutex();

  constructor(params: {
    workdir: string;
    workspaceId?: string;
    defaultMcps?: MCPClient[];
    skillPaths?: string[];
    instructions?: string;
  }) {
    super({
      workspaceId: params.workspaceId,
      defaultMcps: params.defaultMcps,
      skillPaths: params.skillPaths,
    });

    this.workdir = path.resolve(params.workdir);
    this.instructions = (params.instructions ?? DEFAULT_WORKSPACE_INSTRUCTIONS)
      .replace('{backend}', 'local')
      .replace('{workdir}', this.workdir);

    this._backend = new LocalBackend();
  }

  async initialize(): Promise<void> {
    if (this.isAlive) return;

    await fsp.mkdir(this.workdir, { recursive: true });

    // ── Restore or seed MCPs ──────────────────────────────────
    const mcpFile = path.join(this.workdir, '.mcp');
    if (await this._backend.fileExists(mcpFile)) {
      const raw = await this._backend.readFile(mcpFile);
      const rawList = JSON.parse(Buffer.from(raw).toString("utf-8"));
      for (const m of rawList) {
        try {
          this._mcps.push(
            new MCPClient({
              name: m.name ?? 'unknown',
              isStateful: m.isStateful ?? false,
            }),
          );
        } catch (e) {
          logger.warn(
            `Skipping invalid MCP entry '${m.name ?? '?'}': ${e}`,
          );
        }
      }
    } else {
      this._mcps = [...this.defaultMcps];
      await this._saveMcpFile();
    }

    // Connect stateful MCPs; remove failed ones
    const failed: MCPClient[] = [];
    for (const mcp of this._mcps) {
      if (mcp.isStateful && !mcp.isConnected) {
        try {
          await mcp.connect();
        } catch (e) {
          logger.warn(
            `Failed to connect stateful MCP '${mcp.name}': ${e}, removing.`,
          );
          failed.push(mcp);
        }
      }
    }
    for (const mcp of failed) {
      this._mcps = this._mcps.filter(m => m !== mcp);
    }

    // ── Seed skills ─────────────────────────────────────────
    const skillsDir = path.join(this.workdir, 'skills');
    await fsp.mkdir(skillsDir, { recursive: true });

    const skillsFile = await this._loadSkillsFile(skillsDir);
    const existing: Record<string, SkillEntry> = skillsFile.skills;

    const existingHashes = new Set(
      Object.values(existing).map(e => e.hash),
    );
    const existingAgentNames = new Set(
      Object.values(existing).map(e => e.skill_name),
    );
    const existingDirNames = new Set(Object.keys(existing));

    let updated = false;

    for (const skillPath of this.skillPaths) {
      const result = await this._validateAndHashSkill(skillPath);
      if (result === null) continue;

      const [_path, rawName, skillHash] = result;

      // Skip if already present (by content hash)
      if (existingHashes.has(skillHash)) {
        logger.info(
          `Skill '${rawName}' (hash: ${skillHash.slice(0, 8)}...) already exists, skipping`,
        );
        continue;
      }

      // Resolve agent-facing name conflict
      let agentName = rawName;
      let counter = 1;
      while (existingAgentNames.has(agentName)) {
        agentName = `${rawName} (${counter})`;
        counter++;
      }

      // Resolve directory name conflict
      const baseDir = sanitizeDirName(rawName);
      let dirName = baseDir;
      counter = 1;
      while (existingDirNames.has(dirName)) {
        dirName = `${baseDir}_${counter}`;
        counter++;
      }

      const destPath = path.join(skillsDir, dirName);

      // Defensive path-traversal check
      const resolvedDest = await fsp.realpath(path.resolve(destPath));
      const resolvedBase = await fsp.realpath(path.resolve(skillsDir));
      if (!resolvedDest.startsWith(resolvedBase + path.sep)) {
        logger.warn(
          `Skill '${rawName}' resolves outside skills_dir, skipping`,
        );
        continue;
      }

      try {
        await fsp.cp(skillPath, destPath, { recursive: true });
      } catch (e) {
        logger.warn(
          `Failed to copy skill '${rawName}' from ${skillPath}: ${e}`,
        );
        continue;
      }

      logger.info(
        `Copied skill '${rawName}' (agent name: '${agentName}') from ${skillPath} to ${destPath}`,
      );

      existing[dirName] = { hash: skillHash, skill_name: agentName };
      existingHashes.add(skillHash);
      existingAgentNames.add(agentName);
      existingDirNames.add(dirName);
      updated = true;
    }

    if (updated) {
      skillsFile.skills = existing;
      const mtime = await this._backend.statMtime(skillsDir);
      skillsFile.skills_dir_mtime = mtime ?? 0;
      await this._saveSkillsFile(skillsDir, skillsFile);
    }

    this.isAlive = true;
  }

  async getInstructions(): Promise<string> {
    return this.instructions;
  }

  // ── Skills file I/O ───────────────────────────────────────────

  private async _loadSkillsFile(skillsDir: string): Promise<SkillsFile> {
    const sfPath = path.join(skillsDir, SKILLS_INDEX_FILE);
    if (!(await this._backend.fileExists(sfPath))) {
      return { skills_dir_mtime: 0, skills: {} };
    }

    try {
      const raw = await this._backend.readFile(sfPath);
      const data = JSON.parse(Buffer.from(raw).toString("utf-8"));
      return {
        skills_dir_mtime: data.skills_dir_mtime ?? 0,
        skills: data.skills ?? {},
      };
    } catch (e) {
      logger.warn(`Failed to load .skills from ${sfPath}: ${e}`);
      return { skills_dir_mtime: 0, skills: {} };
    }
  }

  private async _saveSkillsFile(
    skillsDir: string,
    data: SkillsFile,
  ): Promise<void> {
    const sfPath = path.join(skillsDir, SKILLS_INDEX_FILE);
    try {
      await this._backend.writeFile(
        sfPath,
        Buffer.from(JSON.stringify(data, null, 2), 'utf-8'),
      );
    } catch (e) {
      logger.warn(`Failed to save .skills to ${sfPath}: ${e}`);
    }
  }

  // ── Skill validation ──────────────────────────────────────────

  private async _validateSkill(
    skillPath: string,
  ): Promise<[string, string, string] | null> {
    const skillMdPath = path.join(skillPath, 'SKILL.md');
    try {
      if (!(await this._backend.fileExists(skillMdPath))) {
        logger.warn(
          `Invalid skill at ${skillPath}: SKILL.md not found`,
        );
        return null;
      }

      const raw = await this._backend.readFile(skillMdPath);
      const contentStr = Buffer.from(raw).toString("utf-8");
      const parsed = parseFrontmatter(contentStr);

      const name = parsed.attributes['name'];
      const description = parsed.attributes['description'];

      if (!name || !description) {
        logger.warn(
          `Invalid skill at ${skillPath}: SKILL.md missing required ` +
          'fields (name or description)',
        );
        return null;
      }

      return [String(name), String(description), contentStr];
    } catch (e) {
      logger.warn(`Failed to validate skill at ${skillPath}: ${e}`);
      return null;
    }
  }

  private async _validateAndHashSkill(
    skillPath: string,
  ): Promise<[string, string, string] | null> {
    const validationResult = await this._validateSkill(skillPath);
    if (validationResult === null) return null;

    const [skillName, , skillMdContent] = validationResult;

    const skillHash = crypto
      .createHash('sha256')
      .update(skillMdContent)
      .digest('hex');

    return [skillPath, skillName, skillHash];
  }

  async close(): Promise<void> {
    await this._mcpMutex.run(async () => {
      for (const mcp of this._mcps) {
        if (mcp.isStateful && mcp.isConnected) {
          try {
            await mcp.close();
          } catch (e) {
            logger.warn(
              `Failed to close MCP ${mcp.name} when closing local workspace: ${e}`,
            );
          }
        }
      }
    });
    this.isAlive = false;
  }

  async reset(): Promise<void> {
    await this._mcpMutex.run(async () => {
      for (const mcp of this._mcps) {
        if (mcp.isStateful && mcp.isConnected) {
          try {
            await mcp.close();
          } catch (e) {
            logger.warn(
              `MCP ${mcp.name} close failed during reset: ${e}`,
            );
          }
        }
      }
      this._mcps = [];

      const mcpFile = path.join(this.workdir, '.mcp');
      await this._backend.deletePath(mcpFile);
    });

    await this._skillMutex.run(async () => {
      const skillsPath = path.join(this.workdir, 'skills');
      await this._backend.deletePath(skillsPath);
    });

    for (const sub of ['sessions', 'data']) {
      const subPath = path.join(this.workdir, sub);
      await this._backend.deletePath(subPath);
    }
  }

  async listSkills(): Promise<Skill[]> {
    const skillsDir = path.join(this.workdir, 'skills');
    return this._skillMutex.run(async () => {
      if (!(await this._backend.isDirectory(skillsDir))) {
        return [];
      }

      const skillsFile = await this._loadSkillsFile(skillsDir);
      const currentMtime = (await this._backend.statMtime(skillsDir)) ?? 0;

      // Detect if skills directory has changed since last indexing
      if (currentMtime !== skillsFile.skills_dir_mtime) {
        const reconciled = await this._reconcileSkillsDir(
          skillsDir,
          skillsFile,
          currentMtime,
        );
        return reconciled;
      }

      // Load skills from disk using the index for agent-facing name
      const tasks = Object.entries(skillsFile.skills).map(
        async ([dirName, entry]) => {
          const skillDir = path.join(skillsDir, dirName);
          const skill = await this._loadSingleSkill(
            skillDir,
            entry.skill_name,
          );
          if (skill === null) {
            logger.warn(
              `Failed to load skill from ${dirName}`,
            );
          }
          return skill;
        },
      );

      const results = await Promise.all(tasks);
      return results.filter((s: Skill | null): s is Skill => s !== null);
    });
  }

  private async _reconcileSkillsDir(
    skillsDir: string,
    skillsFile: SkillsFile,
    currentMtime: number,
  ): Promise<Skill[]> {
    const existing: Record<string, SkillEntry> = skillsFile.skills;
    const originalMtime = skillsFile.skills_dir_mtime;

    // Collect actual subdirectories on disk
    const entries = await this._backend.listDir(skillsDir);
    const actualDirs = new Set<string>();
    for (const d of entries) {
      const dirPath = path.join(skillsDir, d);
      if (await this._backend.isDirectory(dirPath)) {
        actualDirs.add(d);
      }
    }

    const indexedDirs = new Set(Object.keys(existing));
    let updated = false;

    // Remove entries for directories that no longer exist
    for (const removed of this._setDiff(indexedDirs, actualDirs)) {
      logger.info(
        `Skill directory '${removed}' removed, updating index`,
      );
      delete existing[removed];
      updated = true;
    }

    // Add entries for directories not yet in the index
    const existingAgentNames = new Set(
      Object.values(existing).map(e => e.skill_name),
    );
    const existingHashes = new Set(
      Object.values(existing).map(e => e.hash),
    );

    for (const newDir of this._setDiff(actualDirs, indexedDirs)) {
      const skillPath = path.join(skillsDir, newDir);
      const result = await this._validateAndHashSkill(skillPath);
      if (result === null) continue;

      const [, rawName, skillHash] = result;

      if (existingHashes.has(skillHash)) {
        logger.info(
          `Manually added skill '${newDir}' already tracked by hash, skipping`,
        );
        continue;
      }

      let agentName = rawName;
      let counter = 1;
      while (existingAgentNames.has(agentName)) {
        agentName = `${rawName} (${counter})`;
        counter++;
      }

      existing[newDir] = { hash: skillHash, skill_name: agentName };
      existingAgentNames.add(agentName);
      existingHashes.add(skillHash);
      updated = true;
      logger.info(
        `Manually added skill '${newDir}' indexed as agent name '${agentName}'`,
      );
    }

    skillsFile.skills = existing;
    skillsFile.skills_dir_mtime = currentMtime;

    // Save if index changed OR if mtime needs updating
    if (updated || currentMtime !== originalMtime) {
      await this._saveSkillsFile(skillsDir, skillsFile);
    }

    // Now load all skills using the reconciled index
    const allDirNames = Object.keys(existing);
    const tasks = allDirNames.map(async dirName => {
      const skillDir = path.join(skillsDir, dirName);
      return this._loadSingleSkill(skillDir, existing[dirName].skill_name);
    });

    const results = await Promise.all(tasks);
    return results.filter((s: Skill | null): s is Skill => s !== null);
  }

  private _setDiff(a: Set<string>, b: Set<string>): string[] {
    const result: string[] = [];
    for (const item of a) {
      if (!b.has(item)) result.push(item);
    }
    return result;
  }

  private async _loadSingleSkill(
    skillDir: string,
    skillName: string,
  ): Promise<Skill | null> {
    const skillMdPath = path.join(skillDir, 'SKILL.md');
    try {
      if (!(await this._backend.fileExists(skillMdPath))) {
        return null;
      }

      const updatedAt = (await this._backend.statMtime(skillMdPath)) ?? 0;
      const raw = await this._backend.readFile(skillMdPath);
      const contentStr = Buffer.from(raw).toString("utf-8");
      const parsed = parseFrontmatter(contentStr);

      const description = parsed.attributes['description'];
      if (!description) {
        logger.warn(
          `SKILL.md in ${skillDir} is missing 'description'. Skipping.`,
        );
        return null;
      }

      return {
        name: skillName,
        description: String(description),
        dir: skillDir,
        markdown: parsed.content,
        updated_at: updatedAt,
      };
    } catch (e) {
      logger.warn(
        `Failed to load skill from ${skillDir}: ${e}`,
      );
      return null;
    }
  }

  async addMcp(mcpClient: MCPClient): Promise<void> {
    await this._mcpMutex.run(async () => {
      if (mcpClient.isStateful && !mcpClient.isConnected) {
        await mcpClient.connect();
      }
      this._mcps.push(mcpClient);
      await this._saveMcpFile();
    });
  }

  async removeMcp(name: string): Promise<void> {
    await this._mcpMutex.run(async () => {
      const idx = this._mcps.findIndex(m => m.name === name);
      if (idx === -1) {
        logger.warn(`MCP client ${name} not found in workspace`);
        return;
      }
      const mcp = this._mcps[idx];
      if (mcp.isStateful && mcp.isConnected) {
        await mcp.close();
      }
      this._mcps.splice(idx, 1);
      await this._saveMcpFile();
    });
  }

  async addSkill(skillPath: string): Promise<void> {
    const skillsDir = path.join(this.workdir, 'skills');
    await this._skillMutex.run(async () => {
      await fsp.mkdir(skillsDir, { recursive: true });

      const result = await this._validateAndHashSkill(skillPath);
      if (result === null) {
        throw new Error(
          `Invalid skill at ${JSON.stringify(skillPath)}: missing or malformed ` +
          'SKILL.md (requires \'name\' and \'description\' fields).',
        );
      }

      const [, rawName, skillHash] = result;

      const skillsFile = await this._loadSkillsFile(skillsDir);
      const existing: Record<string, SkillEntry> = skillsFile.skills;

      const existingHashes = new Set(
        Object.values(existing).map(e => e.hash),
      );
      if (existingHashes.has(skillHash)) {
        logger.info(
          `Skill '${rawName}' (hash: ${skillHash.slice(0, 8)}...) already exists, skipping`,
        );
        return;
      }

      const existingAgentNames = new Set(
        Object.values(existing).map(e => e.skill_name),
      );
      const existingDirNames = new Set(Object.keys(existing));

      // Resolve agent-facing name conflict
      let agentName = rawName;
      let counter = 1;
      while (existingAgentNames.has(agentName)) {
        agentName = `${rawName} (${counter})`;
        counter++;
      }

      // Resolve directory name conflict
      const baseDir = sanitizeDirName(rawName);
      let dirName = baseDir;
      counter = 1;
      while (existingDirNames.has(dirName)) {
        dirName = `${baseDir}_${counter}`;
        counter++;
      }

      const destPath = path.join(skillsDir, dirName);

      // Path-traversal safety check
      const resolvedDest = await fsp.realpath(path.resolve(destPath));
      const resolvedBase = await fsp.realpath(path.resolve(skillsDir));
      if (!resolvedDest.startsWith(resolvedBase + path.sep)) {
        throw new Error(
          `Skill path ${JSON.stringify(skillPath)} resolves outside skills_dir.`,
        );
      }

      await fsp.cp(skillPath, destPath, { recursive: true });

      logger.info(
        `Copied skill '${rawName}' (agent name: '${agentName}') from ${skillPath} to ${destPath}`,
      );

      existing[dirName] = { hash: skillHash, skill_name: agentName };
      skillsFile.skills = existing;
      const mtime = await this._backend.statMtime(skillsDir);
      skillsFile.skills_dir_mtime = mtime ?? 0;
      await this._saveSkillsFile(skillsDir, skillsFile);
    });
  }

  async removeSkill(name: string): Promise<void> {
    const skillsDir = path.join(this.workdir, 'skills');
    await this._skillMutex.run(async () => {
      if (!(await this._backend.isDirectory(skillsDir))) {
        logger.warn(
          `Skills directory does not exist; cannot remove skill ${name}`,
        );
        return;
      }

      const skillsFile = await this._loadSkillsFile(skillsDir);
      const existing: Record<string, SkillEntry> = skillsFile.skills;

      let targetDir: string | null = null;
      for (const [dirName, entry] of Object.entries(existing)) {
        if (entry.skill_name === name) {
          targetDir = dirName;
          break;
        }
      }

      if (targetDir === null) {
        logger.warn(`Skill ${name} not found in workspace`);
        return;
      }

      const skillDirPath = path.join(skillsDir, targetDir);
      if (await this._backend.isDirectory(skillDirPath)) {
        await this._backend.deletePath(skillDirPath);
        logger.info(`Removed skill '${name}' from ${skillDirPath}`);
      } else {
        logger.warn(
          `Skill directory ${skillDirPath} not found on disk; removing index entry`,
        );
      }

      delete existing[targetDir];
      skillsFile.skills = existing;
      const mtime = await this._backend.statMtime(skillsDir);
      skillsFile.skills_dir_mtime = mtime ?? 0;
      await this._saveSkillsFile(skillsDir, skillsFile);
    });
  }
}
