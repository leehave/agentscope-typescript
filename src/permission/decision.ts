/**
 * PermissionDecision class.
 * Port of agentscope.permission._decision
 */

import { PermissionRule } from './rule.js';
import { PermissionBehavior } from './types.js';

/**
 * Decision result from permission checking.
 *
 * Represents the outcome of a permission check, including whether
 * the action should be allowed, denied, or require user confirmation.
 */
export class PermissionDecision {
  /** The permission behavior decision. */
  behavior: PermissionBehavior;

  /** Human-readable message describing the decision. */
  message: string;

  /** Optional explanation for why this decision was made. */
  decisionReason: string | null;

  /** Optional modified input data (e.g. sanitized paths). */
  updatedInput: Record<string, unknown> | null;

  /** Optional list of suggested permission rules for user to apply. */
  suggestedRules: PermissionRule[] | null;

  /**
   * Whether this decision is immune to being silenced by allow rules.
   *
   * A tool sets this to ``true`` to signal that the operation is
   * dangerous enough that no allow rule may convert the ASK into an
   * ALLOW — the user must explicitly confirm in-the-moment.
   *
   * Default is ``false``: a regular ASK that may be overridden by an
   * allow rule.
   */
 bypassImmune: boolean;

  /**
   * Convert a flat PermissionDecision interface (from tool/base.ts) into
   * a PermissionDecision class instance, converting string-based behavior
   * values to the PermissionBehavior enum.
   */
  static fromInterface(obj: {
    behavior: string;
    message: string;
    decisionReason?: string | null;
    updatedInput?: Record<string, unknown> | null;
    suggestedRules?: {
      toolName: string;
      ruleContent: string | null;
      behavior: string;
      source: string;
    }[] | null;
    bypassImmune?: boolean;
  }): PermissionDecision {
    const parseBehavior = (s: string): PermissionBehavior => {
      switch (s) {
        case 'allow':
          return PermissionBehavior.ALLOW;
        case 'deny':
          return PermissionBehavior.DENY;
        case 'ask':
          return PermissionBehavior.ASK;
        case 'passthrough':
          return PermissionBehavior.PASSTHROUGH;
        default:
          throw new Error(`Unknown permission behavior: ${s}`);
      }
    };

    return new PermissionDecision({
      behavior: parseBehavior(obj.behavior),
      message: obj.message,
      decisionReason: obj.decisionReason ?? null,
      updatedInput: obj.updatedInput ?? null,
      suggestedRules: obj.suggestedRules
        ? obj.suggestedRules.map(r => new PermissionRule({
            toolName: r.toolName,
            ruleContent: r.ruleContent,
            behavior: parseBehavior(r.behavior),
            source: r.source,
          }))
        : null,
      bypassImmune: obj.bypassImmune ?? false,
    });
  }

 constructor(opts: {
    behavior: PermissionBehavior;
    message: string;
    decisionReason?: string | null;
    updatedInput?: Record<string, unknown> | null;
    suggestedRules?: PermissionRule[] | null;
    bypassImmune?: boolean;
  }) {
    this.behavior = opts.behavior;
    this.message = opts.message;
    this.decisionReason = opts.decisionReason ?? null;
    this.updatedInput = opts.updatedInput ?? null;
    this.suggestedRules = opts.suggestedRules ?? null;
    this.bypassImmune = opts.bypassImmune ?? false;
  }
}
