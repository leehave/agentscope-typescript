/**
 * Shared types for the workspace system.
 * Port of agentscope.workspace._offload_protocol and index types.
 */

// ── Offloader protocol ───────────────────────────────────────────

/**
 * Optional offload protocol that a workspace can provide.
 * Port of agentscope.workspace._offload_protocol.Offloader
 */
export interface Offloader {
  /** Offload compressed context segments to external storage. */
  offloadContext?(sessionId: string, msgs: unknown[]): Promise<string>;
  /** Offload a truncated tool result to external storage. */
  offloadToolResult?(sessionId: string, block: unknown): Promise<string>;
  /** Return dynamic instructions for the agent's system prompt. */
  getInstructions?(): Promise<unknown>;
}

// ── Skill index types ────────────────────────────────────────────

/**
 * A single entry in the .skills index file.
 */
export interface SkillEntry {
  /** SHA-256 hash of the skill's SKILL.md content. */
  hash: string;
  /** The name exposed to the agent (may differ from the directory name). */
  skill_name: string;
}

/**
 * Schema of the .skills index file stored inside skills_dir.
 */
export interface SkillsFile {
  /** mtime of skills_dir at the time the index was last written. */
  skills_dir_mtime: number;
  /** Mapping from directory name (relative to skills_dir) to skill entry. */
  skills: Record<string, SkillEntry>;
}
