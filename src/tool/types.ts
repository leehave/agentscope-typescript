/**
 * Tool types — RegisteredTool, ToolChoice, Function type alias.
 * Port of agentscope.tool._types
 */

import type { ToolBase } from './base.js';
import type { ToolChunk } from './response.js';

// ─── RegisteredTool ──────────────────────────────────────────

export class RegisteredTool {
  tool: ToolBase;
  group: string;
  originalName: string | null;

  constructor(props: {
    tool: ToolBase;
    group?: string;
    originalName?: string | null;
  }) {
    this.tool = props.tool;
    this.group = props.group ?? 'basic';
    this.originalName = props.originalName ?? null;

    // Validate input schema
    if (this.tool.inputSchema != null) {
      if (
        typeof this.tool.inputSchema !== 'object' ||
        (this.tool.inputSchema as Record<string, unknown>).type !== 'object' ||
        typeof (this.tool.inputSchema as Record<string, unknown>).properties !== 'object'
      ) {
        throw new Error(
          `Invalid input_schema for tool '${this.tool.name}': ${JSON.stringify(this.tool.inputSchema)}`,
        );
      }
    }
  }

  getToolSchema(): Record<string, unknown> {
    const inputSchema = { ...this.tool.inputSchema };
    _removeTitleField(inputSchema);
    const fnSchema: Record<string, unknown> = {
      type: 'function',
      function: {
        name: this.tool.name,
        description: this.tool.description,
        parameters: inputSchema,
      },
    };

    if (this.tool.extendedModel) {
      const extSchema = { ...(this.tool.extendedModel as Record<string, unknown>) };
      _removeTitleField(extSchema);

      const params = (fnSchema.function as Record<string, unknown>).parameters as Record<string, unknown>;
      const extProps = (extSchema.properties ?? {}) as Record<string, unknown>;
      const extRequired = (extSchema.required ?? []) as string[];
      const extDefs = (extSchema.$defs ?? {}) as Record<string, unknown>;

      for (const [key, value] of Object.entries(extProps)) {
        const paramsProps = (params.properties ?? {}) as Record<string, unknown>;
        if (key in paramsProps) {
          throw new Error(
            `Field '${key}' already exists in function schema of '${this.tool.name}'`,
          );
        }
        (params.properties as Record<string, unknown>)[key] = value;

        if (extRequired.includes(key)) {
          if (!Array.isArray(params.required)) {
            params.required = [];
          }
          (params.required as string[]).push(key);
        }
      }

      // Merge $defs
      for (const [defKey, defValue] of Object.entries(extDefs)) {
        const defCopy = { ...(defValue as Record<string, unknown>) };
        _removeTitleField(defCopy);

        if (!params.$defs) params.$defs = {};
        const existingDefs = params.$defs as Record<string, unknown>;
        if (defKey in existingDefs) {
          // Skip if same definition; error if different
          const existingCopy = { ...(existingDefs[defKey] as Record<string, unknown>) };
          _removeTitleField(existingCopy);
          if (JSON.stringify(existingCopy) !== JSON.stringify(defCopy)) {
            throw new Error(
              `$defs key '${defKey}' conflicts in function schema of '${this.tool.name}'`,
            );
          }
          continue;
        }
        existingDefs[defKey] = defCopy;
      }
    }

    return fnSchema;
  }
}

// ─── Function type alias ─────────────────────────────────────

export type ToolFunction =
  | (() => ToolChunk)
  | (() => Promise<ToolChunk>)
  | (() => AsyncGenerator<ToolChunk, void, unknown>)
  | ((...args: unknown[]) => ToolChunk)
  | ((...args: unknown[]) => Promise<ToolChunk>)
  | ((...args: unknown[]) => AsyncGenerator<ToolChunk, void, unknown>);

// ─── ToolChoice ──────────────────────────────────────────────

export interface ToolChoice {
  mode: 'auto' | 'none' | 'required' | string;
  tools?: string[];
}

// ─── Internal helper ─────────────────────────────────────────

function _removeTitleField(obj: Record<string, unknown>): void {
  delete obj.title;
  if (obj.properties && typeof obj.properties === 'object') {
    for (const val of Object.values(obj.properties as Record<string, unknown>)) {
      if (typeof val === 'object' && val !== null) {
        _removeTitleField(val as Record<string, unknown>);
      }
    }
  }
  if (obj.$defs && typeof obj.$defs === 'object') {
    for (const val of Object.values(obj.$defs as Record<string, unknown>)) {
      if (typeof val === 'object' && val !== null) {
        _removeTitleField(val as Record<string, unknown>);
      }
    }
  }
  if (obj.items && typeof obj.items === 'object') {
    _removeTitleField(obj.items as Record<string, unknown>);
  }
  if (obj.additionalProperties && typeof obj.additionalProperties === 'object') {
    _removeTitleField(obj.additionalProperties as Record<string, unknown>);
  }
}
