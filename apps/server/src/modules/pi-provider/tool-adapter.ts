import type { AgentToolManifest } from "@island-agent/shared";
import type { AgentTool, AgentToolResult, AgentToolUpdateCallback } from "@earendil-works/pi-agent-core";
import { Type, type TSchema, type Static } from "@earendil-works/pi-ai";

export interface ServerTool {
  manifest: AgentToolManifest;
  execute(args: Record<string, unknown>, context: ServerToolContext): Promise<unknown>;
}

export interface ServerToolContext {
  userId: string;
  sessionId: string;
  abortSignal?: AbortSignal;
}

function jsonSchemaToTypeBox(schema: AgentToolManifest["parameters"]): TSchema {
  const properties: Record<string, TSchema> = {};

  for (const [name, param] of Object.entries(schema)) {
    let field: TSchema;
    switch (param.type) {
      case "string":
        field = param.enum
          ? Type.Union(param.enum.map((v) => Type.Literal(v)))
          : Type.String(param.description ? { description: param.description } : {});
        break;
      case "number":
        field = Type.Number(param.description ? { description: param.description } : {});
        break;
      case "boolean":
        field = Type.Boolean(param.description ? { description: param.description } : {});
        break;
      case "object":
        field = Type.Object({}, param.description ? { description: param.description } : {});
        break;
      case "array":
        field = Type.Array(Type.Any(), param.description ? { description: param.description } : {});
        break;
      default:
        field = Type.Any();
    }

    properties[name] = param.required ? field : Type.Optional(field);
  }

  return Type.Object(properties);
}

export function toAgentTool(tool: ServerTool, context: () => ServerToolContext): AgentTool<TSchema, void> {
  const parameters = jsonSchemaToTypeBox(tool.manifest.parameters);

  return {
    name: tool.manifest.name,
    label: tool.manifest.title,
    description: tool.manifest.description,
    parameters,
    execute: async (
      _toolCallId: string,
      params: Static<typeof parameters>,
      _signal?: AbortSignal,
      _onUpdate?: AgentToolUpdateCallback<void>,
    ): Promise<AgentToolResult<void>> => {
      try {
        const result = await tool.execute(params as Record<string, unknown>, context());
        return {
          content: [{ type: "text" as const, text: typeof result === "string" ? result : JSON.stringify(result, null, 2) }],
          details: undefined as unknown as void,
        };
      } catch (error) {
        return {
          content: [{ type: "text" as const, text: `Error: ${error instanceof Error ? error.message : String(error)}` }],
          details: undefined as unknown as void,
        };
      }
    },
  };
}
