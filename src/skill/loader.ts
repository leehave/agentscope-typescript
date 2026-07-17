/**
 * LocalSkillLoader — loads skills from a local directory.
 *
 * Port of agentscope.skill._local_loader.LocalSkillLoader
 */

import * as path from 'node:path';
import { promises as fsp } from 'node:fs';

import { logger } from '../utils/logging.js';
import { parseFrontmatter } from '../workspace/utils.js';
import type { Skill } from './base.js';
import { SkillLoaderBase } from './base.js';

export class LocalSkillLoader extends SkillLoaderBase {
  directory: string;
  scanSubdir: boolean;
  private _cache: Map<string, Skill> = new Map();

  constructor(directory: string, scanSubdir: boolean = false) {
    super();
    this.directory = path.resolve(directory);
    this.scanSubdir = scanSubdir;
  }

  async _loadSingleSkill(skillRoot: string): Promise<Skill | null> {
    const skillMdPath = path.join(skillRoot, 'SKILL.md');

    try {
      // Check if SKILL.md exists
      try {
        await fsp.access(skillMdPath);
      } catch {
        return null;
      }

      // Get file modification time
      const stat = await fsp.stat(skillMdPath);
      const updatedAt = stat.mtimeMs / 1000;

      // Check cache: if cached skill exists and updatedAt matches, return cached
      const cached = this._cache.get(skillRoot);
      if (cached && cached.updated_at === updatedAt) {
        return cached;
      }

      // Read and parse SKILL.md
      const contentStr = await fsp.readFile(skillMdPath, 'utf-8');
      const parsed = parseFrontmatter(contentStr);

      const name = parsed.attributes['name'];
      const description = parsed.attributes['description'];

      if (!name || !description) {
        logger.warn(
          `SKILL.md in ${skillRoot} is missing required fields ` +
          '(name or description). Skipping.',
        );
        return null;
      }

      const skill: Skill = {
        name: String(name),
        description: String(description),
        dir: skillRoot,
        markdown: parsed.content,
        updated_at: updatedAt,
      };

      // Update cache
      this._cache.set(skillRoot, skill);

      return skill;
    } catch (e) {
      logger.warn(
        `Failed to load skill from ${skillRoot}: ${e}`,
      );
      return null;
    }
  }

  async listSkills(): Promise<Skill[]> {
    try {
      // Check if directory exists
      try {
        await fsp.access(this.directory);
      } catch {
        logger.warn(
          `Skill directory ${this.directory} does not exist.`,
        );
        return [];
      }

      // Find all directories containing SKILL.md
      const skillDirs = await this._findSkillDirs();

      if (skillDirs.length === 0) {
        logger.info(
          `No SKILL.md files found in ${this.directory}`,
        );
        return [];
      }

      // Load all skills concurrently
      const tasks = skillDirs.map(dir => this._loadSingleSkill(dir));
      const results = await Promise.all(tasks);

      return results.filter((s): s is Skill => s !== null);
    } catch (e) {
      logger.warn(
        `Failed to list skills from directory ${this.directory}: ${e}`,
      );
      return [];
    }
  }

  private async _findSkillDirs(): Promise<string[]> {
    const dirs: string[] = [];

    // Check if the directory itself has SKILL.md
    const selfSkillMd = path.join(this.directory, 'SKILL.md');
    try {
      await fsp.access(selfSkillMd);
      dirs.push(this.directory);
    } catch {
      // No SKILL.md in root directory
    }

    if (this.scanSubdir) {
      // Walk subdirectories finding SKILL.md files
      const entries = await fsp.readdir(this.directory, { withFileTypes: true });

      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        const subDir = path.join(this.directory, entry.name);
        const subSkillMd = path.join(subDir, 'SKILL.md');
        try {
          await fsp.access(subSkillMd);
          dirs.push(subDir);
        } catch {
          // Recursively scan deeper
          const subDirs = await this._scanRecursive(subDir);
          dirs.push(...subDirs);
        }
      }
    }

    return dirs;
  }

  private async _scanRecursive(dir: string): Promise<string[]> {
    const dirs: string[] = [];
    try {
      const entries = await fsp.readdir(dir, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        const subDir = path.join(dir, entry.name);
        const subSkillMd = path.join(subDir, 'SKILL.md');
        try {
          await fsp.access(subSkillMd);
          dirs.push(subDir);
        } catch {
          const deeper = await this._scanRecursive(subDir);
          dirs.push(...deeper);
        }
      }
    } catch {
      // Permission issues, skip
    }
    return dirs;
  }
}
