/**
 * The Edit tool — perform exact string replacements in files.
 * Port of agentscope.tool._builtin._edit
 */
import { ToolBase } from '../base.js';
import type { PermissionContext, PermissionDecision, PermissionRule } from '../base.js';
import { ToolChunk } from '../response.js';
import { DEFAULT_DANGEROUS_FILES, DEFAULT_DANGEROUS_DIRECTORIES } from '../constants.js';
import { ToolResultState, TextBlock } from '../../message/msg.js';
import { BackendBase, LocalBackend, normalizeNewlines } from './backend.js';
export class Edit extends ToolBase {
  name = 'Edit';
  description = `Performs exact string replacements in files.
Usage:
- You must use your \`Read\` tool at least once in the conversation before editing. This tool will error if you attempt an edit without reading the file.
- When editing text from Read tool output, ensure you preserve the exact indentation (tabs/spaces) as it appears AFTER the line number prefix.
- ALWAYS prefer editing existing files in the codebase. NEVER write new files unless explicitly required.
- Only use emojis if the user explicitly requests it. Avoid adding emojis to files unless asked.
- The edit will FAIL if \`old_string\` is not unique in the file.`;
  inputSchema: Record<string, unknown> = {
    type: 'object',
    properties: {
      file_path: {
        type: 'string',
        description: 'The absolute path to the file to edit.',
      },
      old_string: {
        type: 'string',
        description: 'The exact string to replace. Must match exactly including whitespace and indentation.',
      },
      new_string: {
        type: 'string',
        description: 'The string to replace old_string with.',
      },
      replace_all: {
        type: 'boolean',
        description: 'If true, replace all occurrences. If false (default), only replace if there is exactly one occurrence.',
        default: false,
      },
    },
    required: ['file_path', 'old_string', 'new_string'],
  };
  isMcp = false;
  isReadOnly = false;
  isConcurrencySafe = false;
  isExternalTool = false;
  isStateInjected = true;
  dangerousFiles: string[];
  dangerousDirectories: string[];
  private _backend: BackendBase;
  constructor(opts?: {
    dangerousFiles?: string[];
    dangerousDirectories?: string[];
    middlewares?: any[];
    backend?: BackendBase;
  }) {
    super(opts?.middlewares);
    this.dangerousFiles = opts?.dangerousFiles ?? [...DEFAULT_DANGEROUS_FILES];
    this.dangerousDirectories = opts?.dangerousDirectories ?? [...DEFAULT_DANGEROUS_DIRECTORIES];
    this._backend = opts?.backend ?? new LocalBackend();
  }
  async checkPermissions(
    toolInput: Record<string, unknown>,
    context: PermissionContext,
  ): Promise<PermissionDecision> {
    const filePath = toolInput['file_path'] as string;
    if (!filePath) return { behavior: 'passthrough', message: 'No file path provided' };
    if (this.isDangerousPath(filePath)) {
      return {
        behavior: 'ask',
        message: `Permission required: Edit operation on sensitive file ${filePath}`,
        decisionReason: 'Safety check: dangerous file or directory',
        bypassImmune: true,
      };
    }
    if (context.mode === 'accept_edits') {
      if (this.pathInAllowedWorkingPath(filePath, context.workingDirectories ?? {})) {
        return {
          behavior: 'allow',
          message: `Permission granted for editing ${filePath} (accept edits mode)`,
          decisionReason: 'File is in working directory and not a dangerous path',
        };
      }
    }
    return { behavior: 'passthrough', message: '' };
  }
  async matchRule(ruleContent: string | null, toolInput: Record<string, unknown>): Promise<boolean> {
    if (ruleContent === null) return true;
    const filePath = (toolInput['file_path'] as string) ?? '';
    if (!filePath) return false;
    return matchGlob(filePath, ruleContent);
  }
  async generateSuggestions(toolInput: Record<string, unknown>): Promise<PermissionRule[]> {
    const filePath = (toolInput['file_path'] as string) ?? '';
    if (!filePath) return [];
    const parent = this._backend.dirname(filePath);
    const pattern = parent ? parent.replace(/[\/\\]$/, '') + '/**' : '**';
    return [{
      toolName: this.name,
      ruleContent: pattern,
      behavior: 'allow',
      source: 'suggested',
    }];
  }
  async call(props: {
    file_path: string;
    old_string: string;
    new_string: string;
    replace_all?: boolean;
    _agent_state?: any;
  }): Promise<ToolChunk | AsyncGenerator<ToolChunk, void, unknown>> {
    const { file_path: filePath, old_string, new_string, replace_all = false } = props;
    if (!this._backend.isAbsolutePath(filePath)) {
      return new ToolChunk({
        content: [new TextBlock(`Error: file_path must be an absolute path, got: ${filePath}`)],
        state: ToolResultState.ERROR, isLast: true,
      });
    }
    if (!(await this._backend.fileExists(filePath))) {
      return new ToolChunk({
        content: [new TextBlock(`Error: File not found: ${filePath}`)],
        state: ToolResultState.ERROR, isLast: true,
      });
    }
    if (old_string === new_string) {
      return new ToolChunk({
        content: [new TextBlock('Error: old_string and new_string are identical. No changes to make.')],
        state: ToolResultState.ERROR, isLast: true,
      });
    }
    let content: string;
    try {
      const raw = await this._backend.readFile(filePath);
      content = normalizeNewlines(new TextDecoder().decode(raw));
    } catch (err: any) {
      return new ToolChunk({
        content: [new TextBlock(`Error reading file: ${String(err)}`)],
        state: ToolResultState.ERROR, isLast: true,
      });
    }
    const occurrences = content.split(old_string).length - 1;
    if (occurrences === 0) {
      return new ToolChunk({
        content: [new TextBlock(`Error: old_string not found in ${filePath}`)],
        state: ToolResultState.ERROR, isLast: true,
      });
    }
    if (occurrences > 1 && !replace_all) {
      return new ToolChunk({
        content: [new TextBlock(`Error: old_string appears ${occurrences} times in ${filePath}. Set replace_all=true to replace all occurrences.`)],
        state: ToolResultState.ERROR, isLast: true,
      });
    }
    const updatedContent = replace_all ? content.replaceAll(old_string, new_string) : content.replace(old_string, new_string);
    try {
      await this._backend.writeFile(filePath, new TextEncoder().encode(updatedContent));
    } catch (err: any) {
      return new ToolChunk({
        content: [new TextBlock(`Error writing file: ${String(err)}`)],
        state: ToolResultState.ERROR, isLast: true,
      });
    }
    const replacementMsg = replace_all ? `all ${occurrences} occurrences` : '1 occurrence';
    return new ToolChunk({
      content: [new TextBlock(`Successfully replaced ${replacementMsg} in ${filePath}`)],
      state: ToolResultState.RUNNING, isLast: true,
      metadata: { file_path: filePath, occurrences: replace_all ? occurrences : 1 },
    });
  }
}
function matchGlob(text: string, pattern: string): boolean {
  const reStr = '^' + pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$';
  try { return new RegExp(reStr).test(text); } catch { return false; }
}
