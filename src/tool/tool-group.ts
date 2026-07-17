/**
 * ToolGroup — groups related tools, MCPs, and skills.
 * Port of agentscope.tool._tool_group
 */

import type { ToolBase } from './base.js';
import type { Skill, SkillLoaderBase } from '../skill/base.js';

export class ToolGroup {
  name: string;
  description: string;
  instructions: string | null;
  tools: ToolBase[];
  skillsOrLoaders: (Skill | SkillLoaderBase)[];
  mcps: any[]; // MCPClient[]

  constructor(props: {
    name: string;
    description?: string;
    instructions?: string | null;
    tools?: ToolBase[];
    skillsOrLoaders?: (string | Skill | SkillLoaderBase)[];
    mcps?: any[];
  }) {
    if (props.name !== 'basic' && !props.description) {
      throw new Error(
        `Tool group '${props.name}' requires a description (only 'basic' can omit it).`,
      );
    }

    this.name = props.name;
    this.description = props.description ?? '';
    this.instructions = props.instructions ?? null;
    this.tools = props.tools ?? [];
    this.mcps = props.mcps ?? [];

    this.skillsOrLoaders = [];
    for (const item of props.skillsOrLoaders ?? []) {
      if (typeof item === 'string') {
        // Will be lazily resolved later
        this.skillsOrLoaders.push({ _path: item } as any);
      } else {
        this.skillsOrLoaders.push(item);
      }
    }
  }

  async listSkills(): Promise<Skill[]> {
    const skills: Skill[] = [];
    for (const item of this.skillsOrLoaders) {
      if ((item as any)._path) {
        // Lazy load from path — defer to workspace
        continue;
      }
      const loader = item as SkillLoaderBase;
      if (typeof loader.listSkills === 'function') {
        skills.push(...await loader.listSkills());
      } else {
        skills.push(item as Skill);
      }
    }
    return skills;
  }
}
