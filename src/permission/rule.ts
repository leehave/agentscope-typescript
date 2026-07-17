/**
 * PermissionRule class.
 * Port of agentscope.permission._rule
 */

import { PermissionBehavior } from './types.js';

/**
 * Permission rule for tool usage.
 *
 * Defines whether a specific tool or tool operation should be allowed,
 * denied, or require user confirmation. The ``ruleContent`` field has
 * different semantics depending on the tool name:
 *
 * - For "Bash": substring pattern matched against the command
 * - For "Write"/"Read": glob pattern matched against file paths
 * - For other tools: tool-specific filter pattern
 */
export class PermissionRule {
  /** The name of the tool this rule applies to. */
  toolName: string;

  /** Optional filter pattern — semantics depend on toolName. */
  ruleContent: string | null;

  /** The permission behavior (allow, deny, or ask). */
  behavior: PermissionBehavior;

  /** Where this rule originated from (e.g. "userSettings"). */
  source: string;

  constructor(opts: {
    toolName: string;
    ruleContent?: string | null;
    behavior: PermissionBehavior;
    source: string;
  }) {
    this.toolName = opts.toolName;
    this.ruleContent = opts.ruleContent ?? null;
    this.behavior = opts.behavior;
    this.source = opts.source;
  }
}
