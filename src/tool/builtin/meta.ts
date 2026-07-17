/**
 * ResetTools — meta tool for self-managing tool groups.
 * Port of agentscope.tool._builtin._meta
 *
 * This tool allows the agent to activate / deactivate tool groups.
 */
import { ToolBase } from '../base.js';
import type { PermissionContext, PermissionDecision } from '../base.js';
import { ToolChunk } from '../response.js';
import { ToolResultState, TextBlock } from '../../message/msg.js';
import type { ToolGroup } from '../tool-group.js';

export class ResetTools extends ToolBase {
  name = 'reset_tools';
  description = `This tool allows you to reset your equipped tools based on your current task requirements.
These tools are organized into different groups, and you can activate/deactivate them by specifying the boolean values for each group in the input.
**Important: The input booleans are the final state of their corresponding tool groups, not incremental changes.**
Any group not explicitly set to True will be deactivated, regardless of its previous state.
**Best practice**: Actively manage your tool groups — activate only what you need for the current task.`;

  isMcp = false;
  isReadOnly = false;
  isConcurrencySafe = true;
  isExternalTool = false;
  isStateInjected = true;

  private _groups: ToolGroup[];
  private _responseTemplate: string;

  constructor(groups: ToolGroup[], responseTemplate: string, middlewares?: any[]) {
    super(middlewares);
    this._groups = groups;
    this._responseTemplate = responseTemplate;
    // Compute schema from tool groups
    const properties: Record<string, unknown> = {};
    for (const group of this._groups) {
      if (group.name === 'basic') continue;
      properties[group.name] = {
        type: 'boolean',
        default: false,
        description: group.description,
      };
    }
    this.inputSchema = { type: 'object', properties, required: [] };
  }

  inputSchema: Record<string, unknown> = { type: 'object', properties: {}, required: [] };
  async checkPermissions(
    toolInput: Record<string, unknown>,
    context: PermissionContext,
  ): Promise<PermissionDecision> {
    return { behavior: 'allow', message: 'The meta tool is always allowed to be called.' };
  }

  async call(props: {
    _agent_state?: any;
    [key: string]: unknown;
  }): Promise<ToolChunk | AsyncGenerator<ToolChunk, void, unknown>> {
    const agentState = props['_agent_state'];
    if (!agentState) {
      return new ToolChunk({ content: [new TextBlock('Error: ResetTools requires state.')], state: ToolResultState.ERROR, isLast: true });
    }
    // Clear activated groups
    agentState.toolContext = agentState.toolContext ?? { activatedGroups: [] };
    agentState.toolContext.activatedGroups = [];

    const toActivate: string[] = [];
    for (const [key, value] of Object.entries(props)) {
      if (key === '_agent_state') continue;
      if (typeof value !== 'boolean') {
        return new ToolChunk({
          content: [new TextBlock(`Invalid argument: ${key} should be a boolean` + `, but got ${typeof value}.`)],
          state: ToolResultState.ERROR, isLast: true,
        });
      }
      if (value) toActivate.push(key);
    }

    agentState.toolContext.activatedGroups = toActivate;
    const activatedGroups = this._groups.filter(g => toActivate.includes(g.name));
    const rendered = this._responseTemplate.replace(
      '{{ groups }}',
      activatedGroups.map(g => g.name).join(', '),
    );
    return new ToolChunk({ content: [new TextBlock(rendered)], state: ToolResultState.RUNNING, isLast: true });
  }
}
export const DEFAULT_META_TOOL_RESPONSE_TEMPLATE = `{% if groups | length == 0 %}All tool groups are currently deactivated.{% else %}The currently activated tool group(s): {{ groups | map(attribute='name') | join(', ') }}.{% if groups | selectattr('instructions', 'ne', None) | list | length > 0 %}
<tool-instructions>
The tool instructions are a collection of suggestions, rules and notifications about how to use the tools in the activated groups.
{% for group in groups %}{% if group.instructions %}<group name="{{ group.name }}">{{ group.instructions }}</group>{% endif %}{% endfor %}
</tool-instructions>{% endif %}{% endif %}`;
