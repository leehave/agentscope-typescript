/**
 * JSON serialization type aliases.
 *
 * Port of agentscope.types._json
 */

/** A primitive JSON value. */
export type JSONPrimitive = string | number | boolean | null;

/** Any JSON-serializable value (recursive). */
export type JSONSerializable =
  | JSONPrimitive
  | JSONSerializable[]
  | { [key: string]: JSONSerializable };
