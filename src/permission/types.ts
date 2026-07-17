/**
 * Permission system types.
 * Port of agentscope.permission._types
 */

/**
 * The mode of permission.
 *
 * Controls how the system handles tool execution requests.
 * The docstrings below mirror the Python originals for reference.
 */
export enum PermissionMode {
  /** Every operation asks for permission unless an allow rule matches. */
  DEFAULT = 'default',
  /** Auto-allow file edits/reads/fs commands in working directories. */
  ACCEPT_EDITS = 'accept_edits',
  /** Read-only mode — modifications are denied. */
  EXPLORE = 'explore',
  /** Skip all permission checks except configured deny/ask rules. */
  BYPASS = 'bypass',
  /** Convert every ASK to DENY (for unattended execution). */
  DONT_ASK = 'dont_ask',
}

/**
 * The behavior of permission for a decision.
 */
export enum PermissionBehavior {
  ALLOW = 'allow',
  DENY = 'deny',
  ASK = 'ask',
  /** Let the permission engine continue with rule matching. */
  PASSTHROUGH = 'passthrough',
}
