/**
 * The Read tool — read file contents via a backend.
 * Port of agentscope.tool._builtin._read
 */
import { ToolBase } from '../base.js';
import type { PermissionContext, PermissionDecision, PermissionRule } from '../base.js';
import { ToolChunk } from '../response.js';
import { ToolResultState, TextBlock } from '../../message/msg.js';
import { BackendBase, LocalBackend, normalizeNewlines } from './backend.js';
export class Read extends ToolBase {
  name = 'Read';
  description = `Reads a file from the local filesystem. You can access any file directly by using this tool.
Assume this tool is able to read all files on the machine. If the User provides a path to a file assume that path is valid. It is okay to read a file that does not exist; an error will be returned.
Usage:
- The file_path parameter must be an absolute path, not a relative path
- By default, it reads up to 2000 lines starting from the beginning of the file
- You can optionally specify a line offset and limit (especially handy for long files), but it's recommended to read the whole file by not providing these parameters
- Results are returned using cat -n format, with line numbers starting at 1
- This tool allows you to read images (eg PNG, JPG, etc). When reading an image file the contents are presented visually as you're a multimodal LLM.
- This tool can read PDF files (.pdf). For large PDFs (more than 10 pages), you MUST provide the pages parameter to read specific pages.`;
  inputSchema: Record<string, unknown> = {
    type: 'object',
    properties: {
      file_path: {
        type: 'string',
        description: 'The absolute path to the file to read.',
      },
      offset: {
        type: 'integer',
        description: 'Optional 1-based line number to start reading from (default: 1)',
        default: 1,
        minimum: 1,
      },
      limit: {
        type: 'integer',
        description: 'Optional maximum number of lines to read (default: 2000, max: 2000)',
        default: 2000,
        maximum: 2000,
        minimum: 1,
      },
    },
    required: ['file_path'],
  };
  isMcp = false;
  isReadOnly = true;
  isConcurrencySafe = true;
  isExternalTool = false;
  isStateInjected = true;
  private _maxLineCharacters: number;
  private _backend: BackendBase;
  constructor(opts?: {
    maxLineCharacters?: number;
    middlewares?: any[];
    backend?: BackendBase;
  }) {
    super(opts?.middlewares);
    this._maxLineCharacters = opts?.maxLineCharacters ?? 2000;
    this._backend = opts?.backend ?? new LocalBackend();
  }
  async checkPermissions(
    toolInput: Record<string, unknown>,
    context: PermissionContext,
  ): Promise<PermissionDecision> {
    return { behavior: 'passthrough', message: 'File reading is read-only.' };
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
    offset?: number;
    limit?: number;
    _agent_state?: any;
  }): Promise<ToolChunk | AsyncGenerator<ToolChunk, void, unknown>> {
    const filePath = props.file_path;
    const offset = props.offset ?? 1;
    const limit = props.limit ?? 2000;
    if (!this._backend.isAbsolutePath(filePath)) {
      return new ToolChunk({
        content: [new TextBlock(`Error: file_path must be an absolute path, got: ${filePath}`)],
        state: ToolResultState.ERROR,
        isLast: true,
      });
    }
    if (!(await this._backend.fileExists(filePath))) {
      return new ToolChunk({
        content: [new TextBlock(`Error: File does not exist: ${filePath}`)],
        state: ToolResultState.ERROR,
        isLast: true,
      });
    }
    if (await this._backend.isDirectory(filePath)) {
      return new ToolChunk({
        content: [new TextBlock(`Error: Path is a directory, not a file: ${filePath}`)],
        state: ToolResultState.ERROR,
        isLast: true,
      });
    }
    try {
      const raw = await this._backend.readFile(filePath);
      const contentStr = normalizeNewlines(new TextDecoder().decode(raw));
      const lines = contentStr.split(/(?<=\n)/);
      const startIdx = Math.max(0, offset - 1);
      const endIdx = Math.min(lines.length, startIdx + limit);
      const selected = lines.slice(startIdx, endIdx);
      const formatted: string[] = [];
      for (let i = 0; i < selected.length; i++) {
        let lineContent = selected[i].replace(/\r?\n$/, '');
        if (lineContent.length > this._maxLineCharacters) {
          lineContent = lineContent.slice(0, this._maxLineCharacters) + '[truncated]';
        }
        formatted.push(`${String(startIdx + i + 1).padStart(6)}\t${lineContent}`);
      }
      return new ToolChunk({
        content: [new TextBlock(formatted.join('\n'))],
        state: ToolResultState.RUNNING,
        isLast: true,
      });
    } catch (err: any) {
      return new ToolChunk({
        content: [new TextBlock(`Error reading file: ${String(err)}`)],
        state: ToolResultState.ERROR,
        isLast: true,
      });
    }
  }
}
function matchGlob(text: string, pattern: string): boolean {
  const reStr = '^' + pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$';
  try { return new RegExp(reStr).test(text); } catch { return false; }
}
