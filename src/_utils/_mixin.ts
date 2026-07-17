/**
 * DictMixin — allows dict-style attribute access on regular objects.
 *
 * Port of agentscope._utils._mixin.DictMixin
 */

export class DictMixin {
  /** Index signature for bracket access. */
  [key: string]: unknown;

  constructor(data?: Record<string, unknown>) {
    if (data) {
      for (const [k, v] of Object.entries(data)) {
        this[k] = v;
      }
    }
  }
}
