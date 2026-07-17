/**
 * PermissionContext and AdditionalWorkingDirectory.
 * Port of agentscope.permission._context
 */

import { PermissionRule } from './rule.js';
import { PermissionMode } from './types.js';

/**
 * An additional directory included in permission scope.
 * Working directories determine which file paths should be
 * automatically allowed in ACCEPT_EDITS mode.
 */
export class AdditionalWorkingDirectory {
  /** Absolute path to the directory. */
  path: string;
  /** Where this directory permission originated from. */
  source: string;

  constructor(opts: { path: string; source: string }) {
    this.path = opts.path;
    this.source = opts.source;
  }
}

/**
 * Context for permission checking.
 *
 * Contains the permission mode, working directories, and all configured
 * permission rules organized by behavior type.
 */
export class PermissionContext {
  /** The current permission mode. */
  mode: PermissionMode;

  /** Additional directories allowed for file operations, keyed by path. */
  workingDirectories: Record<string, AdditionalWorkingDirectory>;

  /** Rules that allow tool execution, keyed by tool name. */
  allowRules: Record<string, PermissionRule[]>;

  /** Rules that deny tool execution, keyed by tool name. */
  denyRules: Record<string, PermissionRule[]>;

  /** Rules that require user confirmation, keyed by tool name. */
  askRules: Record<string, PermissionRule[]>;

  constructor(opts?: {
    mode?: PermissionMode;
    workingDirectories?: Record<string, AdditionalWorkingDirectory>;
    allowRules?: Record<string, PermissionRule[]>;
    denyRules?: Record<string, PermissionRule[]>;
    askRules?: Record<string, PermissionRule[]>;
  }) {
    this.mode = opts?.mode ?? PermissionMode.DEFAULT;
    this.workingDirectories = opts?.workingDirectories ?? {};
    this.allowRules = opts?.allowRules ?? {};
    this.denyRules = opts?.denyRules ?? {};
    this.askRules = opts?.askRules ?? {};
  }
}
