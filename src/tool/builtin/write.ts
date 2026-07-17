/**
 * The Write tool — write file contents via a backend.
 * Port of agentscope.tool._builtin._write
 */
import { ToolBase } from '../base.js';
import type { PermissionContext, PermissionDecision, PermissionRule } from '../base.js';
import { ToolChunk } from '../response.js';
import { DEFAULT_DANGEROUS_FILES, DEFAULT_DANGEROUS_DIRECTORIES } from '../constants.js';
import { ToolResultState, TextBlock } from '../../message/msg.js';
import { BackendBase, LocalBackend } from './backend.js';
import * as path from 'node:path';

export class Write extends ToolBase {
  name = 'Write';
  description = `Writes a file to the local filesystem.
Usage:
- This tool will overwrite the existing file if there is one at the provided path.
- If this is an existing file, you MUST use the Read tool first to read the file's contents. This tool will fail if you did not read the file first.
- ALWAYS prefer editing existing files in the codebase. NEVER write new files unless explicitly required.
- NEVER proactively create documentation files (*.md) or README files. Only create documentation files if explicitly requested by the User.
- Only use emojis if the user explicitly requests it. Avoid writing emojis to files unless asked.`;
  inputSchema: Record<string, unknown> = {
    type: 'object',
    properties: {
      file_path: {
        type: 'string',
        description: 'The absolute path to the file to write (must be absolute, not relative)',
      },
      content: {
        type: 'string',
        description: 'The content to write to the file',
      },
    },
    required: ['file_path', 'content'],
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
        message: `Permission required: Write operation on sensitive file ${filePath}`,
        decisionReason: 'Safety check: dangerous file or directory',
        bypassImmune: true,
      };
    }
    if (context.mode === 'accept_edits') {
      if (this._pathInContext(filePath, context)) {
        return {
          behavior: 'allow',
          message: `Permission granted for writing ${filePath} (accept edits mode)`,
          decisionReason: 'File is in working directory and not a dangerous path',
        };
      }
    }
    return { behavior: 'passthrough', message: '' };
  }
  private _pathInContext(filePath: string, context: PermissionContext): boolean {
    return this.pathInAllowedWorkingPath(filePath, context.workingDirectories ?? {});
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
    content: string;
    _agent_state?: any;
  }): Promise<ToolChunk | AsyncGenerator<ToolChunk, void, unknown>> {
    const filePath = props.file_path;
    const content = props.content;
    if (!this._backend.isAbsolutePath(filePath)) {
      return new ToolChunk({
        content: [new TextBlock(`Error: file_path must be an absolute path, got: ${filePath}`)],
        state: ToolResultState.ERROR,
        isLast: true,
      });
    }
    if (await this._backend.fileExists(filePath) && props._agent_state) {
      return new ToolChunk({
        content: [new TextBlock(`Error: File ${filePath} exists but has not been read yet. You must read the file first before writing to it.`)],
        state: ToolResultState.ERROR,
        isLast: true,
      });
    }
    const fileExisted = await this._backend.fileExists(filePath);
    let previousContent = '';
    if (fileExisted) {
      try {
        previousContent = new TextDecoder().decode(await this._backend.readFile(filePath));
      } catch { previousContent = ''; }
    }
    await this._backend.writeFile(filePath, new TextEncoder().encode(content));
    const lineCount = content.split('\n').length;
    const diffText = '';
    return new ToolChunk({
      content: [new TextBlock(`The file ${filePath} has been written successfully (${lineCount} lines).`)],
      state: ToolResultState.RUNNING,
      isLast: true,
      metadata: { diff: diffText, file_path: filePath, occurrences: 1 },
    });
  }
}
function matchGlob(text: string, pattern: string): boolean {
  const reStr = '^' + pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$';
  try { return new RegExp(reStr).test(text); } catch { return false; }
}
