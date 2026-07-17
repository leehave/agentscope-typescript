/**
 * Serialization helpers for tracing attribute values.
 * Port of agentscope.middleware._tracing._utils
 */

/**
 * Convert an arbitrary value to a JSON-serializable form.
 */
function toSerializable(obj: unknown): unknown {
  if (obj === null || obj === undefined) return obj;

  if (typeof obj === 'string' || typeof obj === 'number' || typeof obj === 'boolean') {
    return obj;
  }

  if (Array.isArray(obj)) {
    return obj.map(toSerializable);
  }

  if (typeof obj === 'object') {
    if (obj instanceof Date) {
      return obj.toISOString();
    }
    if (obj instanceof RegExp) {
      return obj.source;
    }
    // Plain object
    const result: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(obj as Record<string, unknown>)) {
      result[String(key)] = toSerializable(val);
    }
    return result;
  }

  return String(obj);
}

/**
 * Serialize an arbitrary value to a JSON string for OpenTelemetry attributes.
 *
 * @param value — The value to serialize.
 * @returns JSON string.
 */
export function serializeToStr(value: unknown): string {
  try {
    return JSON.stringify(value, null, 0);
  } catch {
    return JSON.stringify(toSerializable(value), null, 0);
  }
}
