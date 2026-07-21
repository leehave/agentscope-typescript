/**
 * Convert island-agent ToolBase to pi-agent-core AgentTool.
 *
 * Handles JSON Schema → TypeBox conversion and ToolChunk →
 * AgentToolResult translation, including streaming via onUpdate.
 */

import { Type, type TSchema, type Static } from 'typebox';
import type { AgentTool, AgentToolResult, AgentToolUpdateCallback } from '@earendil-works/pi-agent-core';
import type { TextContent, ImageContent } from '@earendil-works/pi-ai';
import { ToolBase } from '../tool/base.js';
import { ToolChunk, ToolResponse } from '../tool/response.js';
import type { TextBlock, DataBlock } from '../types/content-block.js';

// ─── JSON Schema → TypeBox ──────────────────────────────────

/**
 * Convert a subset of JSON Schema to a TypeBox TSchema.
 * Handles the patterns used by island-agent's built-in tools.
 */
export function jsonSchemaToTypeBox(schema: Record<string, unknown>): TSchema {
  if (schema.type === 'object') {
    const properties = (schema.properties ?? {}) as Record<string, Record<string, unknown>>;
    const required = new Set(schema.required as string[] ?? []);
    const obj: Record<string, TSchema> = {};
    for (const [key, prop] of Object.entries(properties)) {
      const propSchema = jsonSchemaToTypeBox(prop);
      obj[key] = required.has(key) ? propSchema : Type.Optional(propSchema);
    }
    return Type.Object(obj);
  }

  if (schema.type === 'string') {
    if (schema.enum) {
      return Type.Union((schema.enum as string[]).map((v) => Type.Literal(v)));
    }
    return Type.String();
  }

  if (schema.type === 'integer' || schema.type === 'number') {
    return Type.Number();
  }

  if (schema.type === 'boolean') {
    return Type.Boolean();
  }

  if (schema.type === 'array') {
    const items = schema.items as Record<string, unknown> | undefined;
    if (items) {
      return Type.Array(jsonSchemaToTypeBox(items));
    }
    return Type.Array(Type.Any());
  }

  // Fallback for unsupported types
  return Type.Any();
}

// ─── Content conversion ─────────────────────────────────────

function textBlockToContent(block: TextBlock): TextContent {
  return { type: 'text', text: block.text };
}

function dataBlockToContent(block: DataBlock): ImageContent | TextContent {
  if (block.source.type === 'base64' && block.source.mediaType?.startsWith('image/')) {
    return {
      type: 'image',
      data: block.source.data,
      mimeType: block.source.mediaType,
    };
  }
  // Non-image data blocks → text representation
  return {
    type: 'text',
    text: `[data: ${block.source.type === 'base64' ? block.source.mediaType : block.source.url}]`,
  };
}

function convertContent(blocks: (TextBlock | DataBlock)[]): (TextContent | ImageContent)[] {
  return blocks.map((b) => {
    if (b.type === 'text') return textBlockToContent(b as TextBlock);
    return dataBlockToContent(b as DataBlock);
  });
}

// ─── Tool execution ─────────────────────────────────────────

/**
 * Execute an island-agent tool and convert the results to
 * pi-agent-core AgentToolResult format.
 *
 * Supports both synchronous (single ToolChunk) and streaming
 * (AsyncGenerator<ToolChunk>) tools via the onUpdate callback.
 */
async function executeTool(
  tool: ToolBase,
  toolCallId: string,
  params: Record<string, unknown>,
  signal: AbortSignal | undefined,
  onUpdate?: AgentToolUpdateCallback,
): Promise<AgentToolResult<Record<string, unknown>>> {
  const result = await tool.invoke(params);

  // Synchronous: single ToolChunk
  if (result instanceof ToolChunk) {
    const content = convertContent(result.content);
    return {
      content: content.length > 0 ? content : [{ type: 'text', text: JSON.stringify(result.metadata) }],
      details: {
        state: result.state,
        metadata: result.metadata,
      },
    };
  }

  // Streaming: AsyncGenerator<ToolChunk>
  const response = new ToolResponse({});
  for await (const chunk of result) {
    if (signal?.aborted) break;

    response.appendChunk(chunk);

    if (onUpdate && !chunk.isLast) {
      const updateContent = convertContent(chunk.content);
      onUpdate({
        content: updateContent,
        details: {
          state: chunk.state,
          metadata: chunk.metadata,
        },
      });
    }
  }

  const finalContent = convertContent(response.content);
  return {
    content: finalContent.length > 0 ? finalContent : [{ type: 'text', text: JSON.stringify(response.metadata) }],
    details: {
      state: response.state,
      metadata: response.metadata,
    },
  };
}

// ─── AgentTool factory ──────────────────────────────────────

/**
 * Wrap an island-agent ToolBase as a pi-agent-core AgentTool.
 *
 * - Schema: JSON Schema → TypeBox
 * - Execution: delegates to tool.invoke()
 * - Streaming: emits partial results via onUpdate
 * - Concurrency: maps isConcurrencySafe → executionMode
 */
export function createAgentTool(tool: ToolBase): AgentTool<any, any> {
  return {
    name: tool.name,
    label: tool.name,
    description: tool.description,
    parameters: jsonSchemaToTypeBox(tool.inputSchema) as any,
    executionMode: tool.isConcurrencySafe ? 'parallel' : 'sequential',

    async execute(
      toolCallId: string,
      params: unknown,
      signal?: AbortSignal,
      onUpdate?: AgentToolUpdateCallback,
    ): Promise<AgentToolResult<any>> {
      try {
        const result = await executeTool(tool, toolCallId, params as Record<string, unknown>, signal, onUpdate) as any;
        return result;
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return {
          content: [{ type: 'text', text: `Tool execution error: ${message}` }] as any,
          details: { error: message } as any,
        };
      }
    },
  };
}
