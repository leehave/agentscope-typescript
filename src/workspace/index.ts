/**
 * Workspace module stub.
 * Full implementation can extend these interfaces.
 */

/**
 * Workspace module — re-exports for the workspace system.
 */

export type { Offloader, SkillEntry, SkillsFile } from './types.js';
export {
  DEFAULT_DATA_DIR,
  DEFAULT_SKILLS_DIR,
  DEFAULT_SESSIONS_DIR,
  DEFAULT_MCP_FILE,
  DEFAULT_WORKSPACE_INSTRUCTIONS,
  SKILLS_INDEX_FILE,
  sanitizeDirName,
  parseFrontmatter,
  isPathWithinBase,
} from './utils.js';
export { WorkspaceBase } from './base.js';
export { LocalWorkspace } from './local.js';
