/**
 * JSON utilities mirroring agentscope._utils._common
 * - _json_loads_with_repair: Parse potentially malformed JSON from LLM output
 * - _flatten_json_schema: Resolve $ref references in JSON schemas
 */

import { jsonrepair } from 'jsonrepair';

/**
 * Parse a JSON string that may be incomplete or malformed.
 * This is used for parsing streaming tool call arguments.
 */
export function jsonLoadsWithRepair(
  jsonStr: string,
  schema?: Record<string, unknown>,
): Record<string, unknown> {
  // First try direct parse
  try {
    const res = JSON.parse(jsonStr);
    if (typeof res === 'object' && !Array.isArray(res)) {
      return res as Record<string, unknown>;
    }
  } catch {
    // Fall through to repair
  }

  // Try repair with jsonrepair library
  try {
    const repaired = jsonrepair(jsonStr);
    const res = JSON.parse(repaired);
    if (typeof res === 'object' && !Array.isArray(res)) {
      return res as Record<string, unknown>;
    }
  } catch {
    // Fall through to error
  }

  // If all fails, throw a descriptive error
  const truncated =
    jsonStr.length > 200
      ? jsonStr.slice(0, 100) + '[TRUNCATED]' + jsonStr.slice(-100)
      : jsonStr;

  throw new ToolJSONDecodeError(
    `<system-reminder>Error: When decoding your tool arguments from JSON format ` +
    `to an object, a JSONDecodeError was raised.\n\n` +
    `Your argument string:\n\`\`\`\n${truncated}\n\`\`\`\n\n` +
    `**You should recorrect the arguments in JSON format.**</system-reminder>`,
  );
}

export class ToolJSONDecodeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ToolJSONDecodeError';
  }
}

/**
 * Resolve all local $ref references in a JSON schema.
 */
export function flattenJsonSchema(schema: Record<string, unknown>): Record<string, unknown> {
  const hasDefs =
    typeof schema.$defs === 'object' ||
    typeof (schema as Record<string, unknown>).definitions === 'object';

  if (!hasDefs) return schema;

  const result = JSON.parse(JSON.stringify(schema)) as Record<string, unknown>;

  const defs: Record<string, unknown> = {};
  if (typeof result.$defs === 'object') {
    Object.assign(defs, result.$defs);
    delete result.$defs;
  }
  const defsLegacy = result as Record<string, unknown>;
  if (typeof defsLegacy.definitions === 'object') {
    Object.assign(defs, defsLegacy.definitions);
    delete defsLegacy.definitions;
  }

  if (Object.keys(defs).length === 0) return result;

  function resolveRef(
    obj: unknown,
    visited: Set<string> = new Set(),
  ): unknown {
    if (Array.isArray(obj)) {
      return obj.map((item) => resolveRef(item, visited));
    }
    if (obj === null || obj === undefined || typeof obj !== 'object') {
      return obj;
    }

    const dict = obj as Record<string, unknown>;

    if (typeof dict.$ref === 'string') {
      const refPath = dict.$ref as string;
      if (refPath.startsWith('#/$defs/') || refPath.startsWith('#/definitions/')) {
        const defName = refPath.split('/').pop()!;
        if (visited.has(defName)) {
          return { type: 'object', description: `(circular: ${defName})` };
        }
        if (defName in defs) {
          const resolved = resolveRef(
            defs[defName],
            new Set([...visited, defName]),
          );
          if (typeof resolved === 'object' && resolved !== null) {
            const merged = { ...(resolved as Record<string, unknown>) };
            for (const [key, value] of Object.entries(dict)) {
              if (key !== '$ref') {
                merged[key] = resolveRef(value, new Set([...visited, defName]));
              }
            }
            return merged;
          }
          return resolved;
        }
      }
      return dict;
    }

    const resultObj: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(dict)) {
      if (key === '$defs' || key === 'definitions') continue;
      resultObj[key] = resolveRef(value, visited);
    }
    return resultObj;
  }

  return resolveRef(result) as Record<string, unknown>;
}

/**
 * Estimate the number of tokens in a text string.
 * Uses the same heuristic as the Python version: bytes / 4.
 */
export function estimateTokens(text: string): number {
  return Math.ceil(new TextEncoder().encode(text).length / 4);
}
