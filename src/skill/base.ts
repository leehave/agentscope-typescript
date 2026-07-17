/**
 * Skill — minimal interface for agent skill system.
 * Port of agentscope.skill
 */

/**
 * A skill is a bundle of instructions and resources that extend
 * the agent's capabilities.
 */
export interface Skill {
  /** The skill name. */
  name: string;
  /** A one-line description of what this skill does. */
  description: string;
  /** The skill directory on disk. */
  dir: string;
  /** Full skill content in Markdown format. */
  markdown: string;
  /** Last modified timestamp (Unix seconds) of SKILL.md. */
  updated_at: number;
}

/**
 * Base class for skill loaders — pluggable strategies that discover
 * and load Skill objects from a workspace.
 */
export abstract class SkillLoaderBase {
  abstract listSkills(): Promise<Skill[]>;
}
