/**
 * SkillViewer — builtin tool for viewing agent skills.
 * Port of agentscope.tool._builtin._skill
 */
import { ToolBase } from '../base.js';
import type { PermissionContext, PermissionDecision } from '../base.js';
import { ToolChunk } from '../response.js';
import { ToolResultState, TextBlock } from '../../message/msg.js';

export interface SkillDescriptor {
  name: string;
  description: string;
  dir: string;
  markdown: string;
}

export class SkillViewer extends ToolBase {
  name = 'Skill';
  description = 'Retrieve a skill within the conversation. When users asks you to perform tasks, check if any of the available skills match. Skills provide specialized capabilities and domain knowledge.';
  inputSchema: Record<string, unknown> = {
    type: 'object',
    properties: {
      skill: { type: 'string', description: 'The exact name of the skill to view.' },
    },
    required: ['skill'],
  };
  isMcp = false;
  isReadOnly = true;
  isConcurrencySafe = true;
  isExternalTool = false;
  isStateInjected = true;

  private _getSkills: (groups?: string[]) => Promise<Record<string, SkillDescriptor>>;

  constructor(getSkills: (groups?: string[]) => Promise<Record<string, SkillDescriptor>>, middlewares?: any[]) {
    super(middlewares);
    this._getSkills = getSkills;
  }

  async checkPermissions(toolInput: Record<string, unknown>, context: PermissionContext): Promise<PermissionDecision> {
    return { behavior: 'allow', message: 'The skill viewer is always allowed.' };
  }

  async call(props: {
    skill: string;
    _agent_state?: any;
  }): Promise<ToolChunk | AsyncGenerator<ToolChunk, void, unknown>> {
    const skillName = props.skill;
    const agentState = props['_agent_state'];
    const groups = agentState?.toolContext?.activatedGroups;
    const skills = await this._getSkills(groups);
    const target = skills[skillName];
    if (!target) {
      return new ToolChunk({
        content: [new TextBlock(`SkillNotFoundError: Skill '${skillName}' not found.`)],
        state: ToolResultState.ERROR, isLast: true,
      });
    }
    return new ToolChunk({ content: [new TextBlock(target.markdown)], state: ToolResultState.RUNNING, isLast: true });
  }
}
export const DEFAULT_SKILL_INSTRUCTION = `<agent-skills>
Skills are a collection of instructions, scripts, and resources to extend your capabilities.
**IMPORTANT**: Skills are NOT tools, and you cannot call a skill directly. To use a skill, you MUST use the \`{{ skill_viewer }}\` tool to read the skill's full instructions, and then follow those instructions to use the tools and resources provided by the skill.
# Available Skills:{% for skill in skills %}
<skill>
<name>{{ skill.name }}</name>
<description>{{ skill.description }}</description>
<dir>{{ skill.dir }}</dir>
</skill>{% endfor %}
</agent-skills>`;
