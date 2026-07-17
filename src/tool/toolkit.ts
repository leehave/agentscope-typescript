/**
 * Toolkit — core module to register, manage and call tool functions,
 * MCP clients, and agent skills.
 * Port of agentscope.tool._toolkit
 */
import { ToolGroup } from './tool-group.js';
import type { ToolBase } from './base.js';
import { RegisteredTool } from './types.js';
import { ToolChunk, ToolResponse } from './response.js';
import { ToolResultState, TextBlock } from '../message/msg.js';
import { ResetTools, DEFAULT_META_TOOL_RESPONSE_TEMPLATE } from './builtin/meta.js';
import { SkillViewer, DEFAULT_SKILL_INSTRUCTION } from './builtin/skill-viewer.js';
import type { SkillDescriptor } from './builtin/skill-viewer.js';
import type { Skill, SkillLoaderBase } from '../skill/base.js';

export class Toolkit {
  toolGroups: ToolGroup[];
  metaToolResponseTemplate: string;
  skillInstructionTemplate: string;

  builtinMetaTool: RegisteredTool;
  builtinSkillViewer: RegisteredTool;

  constructor(opts?: {
    tools?: ToolBase[];
    skillsOrLoaders?: (string | Skill | SkillLoaderBase)[];
    mcps?: any[];
    toolGroups?: ToolGroup[];
    metaToolResponseTemplate?: string;
    skillInstructionTemplate?: string;
  }) {
    const {
      tools,
      skillsOrLoaders,
      mcps,
      toolGroups,
      metaToolResponseTemplate = DEFAULT_META_TOOL_RESPONSE_TEMPLATE,
      skillInstructionTemplate = DEFAULT_SKILL_INSTRUCTION,
    } = opts ?? {};

    if (toolGroups?.some(g => g.name === 'basic')) {
      throw new Error(
        "The 'basic' tool group is reserved. Don't include 'basic' in toolGroups.",
      );
    }

    this.toolGroups = [
      new ToolGroup({
        name: 'basic',
        tools: tools ?? [],
        skillsOrLoaders: skillsOrLoaders ?? [],
        mcps: mcps ?? [],
      }),
      ...(toolGroups ?? []),
    ];

    // Check duplicate names
    const names = this.toolGroups.map(g => g.name);
    if (new Set(names).size !== names.length) {
      throw new Error('Tool groups must not contain duplicate names.');
    }

    // Verify stateful MCP clients are connected
    for (const group of this.toolGroups) {
      for (const client of group.mcps) {
        if (client.isStateful && !client.isConnected) {
          throw new Error(
            `MCP client '${client.name}' is stateful but not connected.`,
          );
        }
      }
    }

    this.metaToolResponseTemplate = metaToolResponseTemplate;
    this.skillInstructionTemplate = skillInstructionTemplate;

    // Build meta tool with reference to our groups
    this.builtinMetaTool = new RegisteredTool({
      tool: new ResetTools(
        this.toolGroups,
        metaToolResponseTemplate,
      ),
    });

    this.builtinSkillViewer = new RegisteredTool({
      tool: new SkillViewer(
        async (groups?: string[]) => await this._getAvailableSkills(groups),
      ),
    });
  }

  async getToolSchemas(groups?: string[]): Promise<Record<string, unknown>[]> {
    const schemas: Record<string, unknown>[] = [];
    const toolsDict = await this._getAvailableTools(groups);
    for (const tool of Object.values(toolsDict)) {
      schemas.push(tool.getToolSchema());
    }
    return schemas;
  }

  async callTool(
    toolCall: { id: string; name: string; input: string },
    state: any,
  ): Promise<AsyncGenerator<ToolChunk | ToolResponse, void, unknown>> {
    const self = this;
    async function* gen(): AsyncGenerator<ToolChunk | ToolResponse, void, unknown> {
      const toolResponse = new ToolResponse({ id: toolCall.id });
      const availableTools = await self._getAvailableTools(
        state?.toolContext?.activatedGroups,
      );

      if (!(toolCall.name in availableTools)) {
        const allTools = await self._getAvailableTools(
          self.toolGroups.map(g => g.name),
        );
        if (toolCall.name in allTools) {
          const groupName = allTools[toolCall.name].group;
          const chunk = new ToolChunk({
            content: [new TextBlock(
              `ToolGroupInactiveError: The tool '${toolCall.name}' in group '${groupName}' is currently inactive. First activate it via '${self.builtinMetaTool.tool.name}'.`,
            )],
            state: ToolResultState.ERROR,
          });
          yield chunk;
          yield toolResponse.appendChunk(chunk);
          return;
        }
        const chunk = new ToolChunk({
          content: [new TextBlock(`ToolNotFoundError: The tool named '${toolCall.name}' doesn't exist.`)],
          state: ToolResultState.ERROR,
        });
        yield chunk;
        yield toolResponse.appendChunk(chunk);
        return;
      }

      const toolFunc = availableTools[toolCall.name].tool;
      let kwargs: Record<string, unknown>;
      try {
        kwargs = JSON.parse(toolCall.input);
      } catch {
        kwargs = { _raw: toolCall.input };
      }

      if (toolFunc.isStateInjected && !toolFunc.isMcp && !toolFunc.isExternalTool) {
        kwargs['_agent_state'] = state;
      }

      try {
        const res = await toolFunc.invoke(kwargs);
        if (res instanceof ToolChunk) {
          yield res;
          toolResponse.appendChunk(res);
        } else {
          for await (const chunk of res) {
            yield chunk;
            toolResponse.appendChunk(chunk);
          }
        }
      } catch (err: any) {
        const chunk = new ToolChunk({
          content: [new TextBlock(`Error: ${String(err)}`)],
          state: ToolResultState.ERROR,
        });
        yield chunk;
        toolResponse.appendChunk(chunk);
      }

      yield toolResponse;
    }

    return gen();
  }

  async getSkillInstructions(activatedGroups?: string[]): Promise<string | null> {
    if (activatedGroups === undefined) {
      activatedGroups = this.toolGroups.map(g => g.name);
    }
    const skills = await this._getAvailableSkills(activatedGroups);
    if (Object.keys(skills).length === 0) return null;

    const skillList = Object.values(skills);
    return this.skillInstructionTemplate
      .replace('{{ skill_viewer }}', this.builtinSkillViewer.tool.name)
      .replace('{% for skill in skills %}', '')
      .replace('{% endfor %}', '')
      .replace('<skill>', '')
      .replace('</skill>', '')
      .replace('<name>', '')
      .replace('</name>', '')
      .replace('<description>', '')
      .replace('</description>', '')
      .replace('<dir>', '')
      .replace('</dir>', '')
      .replace('# Available Skills:', `# Available Skills:\n${skillList.map(s => `- ${s.name}: ${s.description}`).join('\n')}`);
  }

  async checkToolAvailable(toolName: string, activatedGroups: string[]): Promise<ToolBase | null> {
    const tools = await this._getAvailableTools(activatedGroups);
    if (!(toolName in tools)) return null;
    const rt = tools[toolName];
    if (rt.group !== 'basic' && !activatedGroups.includes(rt.group)) return null;
    return rt.tool;
  }

  async getTool(name: string): Promise<ToolBase | null> {
    const tools = await this._getAvailableTools(this.toolGroups.map(g => g.name));
    return tools[name]?.tool ?? null;
  }

  clear(): void {
    this.toolGroups.length = 0;
  }

  // ─── Private ──────────────────────────────────────────────

  private async _getAvailableSkills(groups?: string[]): Promise<Record<string, SkillDescriptor>> {
    const groupsFilter = ['basic', ...(groups ?? [])];
    const skills: Record<string, SkillDescriptor> = {};
    for (const group of this.toolGroups) {
      if (!groupsFilter.includes(group.name)) continue;
      for (const skill of await group.listSkills()) {
        const desc: SkillDescriptor = {
          name: skill.name,
          description: skill.description,
          dir: skill.dir,
          markdown: (skill as any).markdown ?? '# ' + skill.name,
        };
        skills[skill.name] = desc;
      }
    }
    return skills;
  }

  private async _getAvailableTools(groups?: string[]): Promise<Record<string, RegisteredTool>> {
    const available: Record<string, RegisteredTool> = {};

    // Skills: add skill viewer if there are any skills
    const skills = await this._getAvailableSkills(groups);
    if (Object.keys(skills).length > 0) {
      available[this.builtinSkillViewer.tool.name] = this.builtinSkillViewer;
    }

    // Meta tool: include only when there are multiple groups or single non-basic group
    const hasNonBasic = this.toolGroups.some(g => g.name !== 'basic');
    if (hasNonBasic) {
      available[this.builtinMetaTool.tool.name] = this.builtinMetaTool;
    }

    // Tools from activated groups + basic group
    const groupsFilter = ['basic', ...(groups ?? [])];
    for (const group of this.toolGroups) {
      if (!groupsFilter.includes(group.name)) continue;
      const cacheTools: ToolBase[] = [];
      for (const tool of group.tools) {
        cacheTools.push(tool);
      }
      for (const client of group.mcps) {
        const mcpTools = await client.listTools();
        cacheTools.push(...mcpTools);
      }
      for (const tool of cacheTools) {
        available[tool.name] = new RegisteredTool({ tool, group: group.name });
      }
    }

    return available;
  }
}
export type { ToolChunk, ToolResponse } from './response.js';
export type { RegisteredTool } from './types.js';
