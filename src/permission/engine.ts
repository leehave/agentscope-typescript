/**
 * PermissionEngine — enforces permission rules for tool execution.
 * Port of agentscope.permission._engine
 *
 * Each PermissionMode has its own check method so that mode policies
 * are self-contained and readable in isolation.
 */

import type { ToolBase } from '../tool/base.js';
import { PermissionContext } from './context.js';
import { PermissionRule } from './rule.js';
import { PermissionDecision } from './decision.js';
import { PermissionBehavior, PermissionMode } from './types.js';

/**
 * Engine for checking and enforcing permission rules.
 *
 * Evaluates tool execution requests against configured permission rules.
 * Matching strategy is delegated to each tool's ``matchRule``:
 *
 * - Bash tools: substring / prefix wildcard matching against the command
 * - Write/Read/Edit tools: glob matching against file paths
 * - Other tools: generic pattern matching
 */
export class PermissionEngine {
  /** The permission context containing rules and mode. */
  context: PermissionContext;

  constructor(context: PermissionContext) {
    this.context = context;
  }

  // ── Rule management ──────────────────────────────────────

  /**
   * Add a permission rule to the context.
   */
  addRule(rule: PermissionRule): void {
    if (rule.behavior === PermissionBehavior.ALLOW) {
      if (!this.context.allowRules[rule.toolName]) {
        this.context.allowRules[rule.toolName] = [];
      }
      this.context.allowRules[rule.toolName].push(rule);
    } else if (rule.behavior === PermissionBehavior.DENY) {
      if (!this.context.denyRules[rule.toolName]) {
        this.context.denyRules[rule.toolName] = [];
      }
      this.context.denyRules[rule.toolName].push(rule);
    } else if (rule.behavior === PermissionBehavior.ASK) {
      if (!this.context.askRules[rule.toolName]) {
        this.context.askRules[rule.toolName] = [];
      }
      this.context.askRules[rule.toolName].push(rule);
    }
  }

  // ── checkPermission dispatcher ───────────────────────────

  /**
   * Check permission for a tool execution request.
   * Dispatches to the method corresponding to the current mode.
   */
  async checkPermission(
    tool: ToolBase,
    toolInput: Record<string, unknown>,
  ): Promise<PermissionDecision> {
    const mode = this.context.mode;
    switch (mode) {
      case PermissionMode.DEFAULT:
        return this._checkDefault(tool, toolInput);
      case PermissionMode.EXPLORE:
        return this._checkExplore(tool, toolInput);
      case PermissionMode.ACCEPT_EDITS:
        return this._checkAcceptEdits(tool, toolInput);
      case PermissionMode.BYPASS:
        return this._checkBypass(tool, toolInput);
      case PermissionMode.DONT_ASK:
        return this._checkDontAsk(tool, toolInput);
      default:
        throw new Error(`Unknown permission mode: ${mode}`);
    }
  }

  // ── DEFAULT mode ─────────────────────────────────────────

  /**
   * Permission check for DEFAULT mode.
   *
   * Every operation requires explicit permission unless either an
   * allow rule matches or the tool's own ``checkPermissions``
   * explicitly returns ALLOW. Evaluation order:
   *
   * 1. Deny rules → DENY
   * 2. Ask rules → ASK (with suggestions)
   * 3. ``tool.checkPermissions``:
   *    - ALLOW / DENY → returned as-is
   *    - Safety ASK (bypass-immune) → returned with suggestions
   *    - Non-safety ASK / PASSTHROUGH → continue
   * 4. Allow rules → ALLOW
   * 5. Default → ASK (with suggestions)
   */
  private async _checkDefault(
    tool: ToolBase,
    toolInput: Record<string, unknown>,
  ): Promise<PermissionDecision> {
    // step 1: deny rules — highest priority
    const deny = await this._checkDenyRules(tool, toolInput);
    if (deny) return deny;

    // step 2: ask rules
    const ask = await this._checkAskRules(tool, toolInput);
    if (ask) {
      ask.suggestedRules = await this._generateSuggestions(tool, toolInput);
      return ask;
    }

    // step 3: tool's own checkPermissions
    const toolDecision = await tool.checkPermissions(toolInput, this.context);
    // step 3a: tool ALLOW / DENY returned as-is
    if (
      toolDecision.behavior === PermissionBehavior.ALLOW ||
      toolDecision.behavior === PermissionBehavior.DENY
    ) {
      return PermissionDecision.fromInterface(toolDecision);
    }
    // step 3b: safety ASK is bypass-immune — allow rules can't override
    if (this._isSafetyAsk(toolDecision)) {
      const sd = PermissionDecision.fromInterface(toolDecision);
      sd.suggestedRules = await this._generateSuggestions(tool, toolInput);
      return sd;
    }

    // step 4: allow rules
    const allow = await this._checkAllowRules(tool, toolInput);
    if (allow) return allow;

    // step 5: default — ASK the user
    const defaultDecision = new PermissionDecision({
      behavior: PermissionBehavior.ASK,
      message: `Permission required for ${tool.name}`,
      decisionReason: `Mode: ${this.context.mode}`,
    });
    defaultDecision.suggestedRules = await this._generateSuggestions(
      tool,
      toolInput,
    );
    return defaultDecision;
  }

  // ── EXPLORE mode ─────────────────────────────────────────

  /**
   * Permission check for EXPLORE mode.
   *
   * Read-only mode — modifications are categorically denied.
   * Evaluation order:
   *
   * 1. Deny rules → DENY
   * 2. Ask rules → ASK (with suggestions)
   * 3. ``tool.checkReadOnly``:
   *    - True  → ALLOW
   *    - False → DENY
   */
  private async _checkExplore(
    tool: ToolBase,
    toolInput: Record<string, unknown>,
  ): Promise<PermissionDecision> {
    // step 1: deny rules
    const deny = await this._checkDenyRules(tool, toolInput);
    if (deny) return deny;

    // step 2: ask rules
    const ask = await this._checkAskRules(tool, toolInput);
    if (ask) {
      ask.suggestedRules = await this._generateSuggestions(tool, toolInput);
      return ask;
    }

    // step 3: read-only verdict decides everything
    if (await tool.checkReadOnly(toolInput)) {
      return new PermissionDecision({
        behavior: PermissionBehavior.ALLOW,
        message: `Permission granted for ${tool.name} (explore mode - read-only invocation)`,
        decisionReason: 'Explore mode allows read-only operations',
      });
    }
    return new PermissionDecision({
      behavior: PermissionBehavior.DENY,
      message: `Permission denied for ${tool.name} (explore mode is read-only)`,
      decisionReason: 'Explore mode does not allow modifications',
    });
  }

  // ── ACCEPT_EDITS mode ────────────────────────────────────

  /**
   * Permission check for ACCEPT_EDITS mode.
   *
   * Edits within working directories are auto-allowed by each tool's
   * own ``checkPermissions``; other operations follow the normal flow.
   * Evaluation order:
   *
   * 1. Deny rules → DENY
   * 2. Ask rules → ASK (with suggestions)
   * 3. ``tool.checkReadOnly`` → true → ALLOW (fast path)
   * 4. ``tool.checkPermissions``:
   *    - ALLOW / DENY → returned as-is
   *    - Safety ASK → returned with suggestions
   *    - Non-safety ASK / PASSTHROUGH → continue
   * 5. Allow rules → ALLOW
   * 6. Default → ASK (with suggestions)
   */
  private async _checkAcceptEdits(
    tool: ToolBase,
    toolInput: Record<string, unknown>,
  ): Promise<PermissionDecision> {
    // step 1: deny rules
    const deny = await this._checkDenyRules(tool, toolInput);
    if (deny) return deny;

    // step 2: ask rules
    const ask = await this._checkAskRules(tool, toolInput);
    if (ask) {
      ask.suggestedRules = await this._generateSuggestions(tool, toolInput);
      return ask;
    }

    // step 3: read-only fast path — ALLOW without invoking tool checks
    if (await tool.checkReadOnly(toolInput)) {
      return new PermissionDecision({
        behavior: PermissionBehavior.ALLOW,
        message:
          `Permission granted for ${tool.name} (accept edits mode - read-only invocation)`,
        decisionReason: 'Accept edits mode allows read-only operations',
      });
    }

    // step 4: tool's own checkPermissions
    const toolDecision = await tool.checkPermissions(toolInput, this.context);
    // step 4a: tool ALLOW / DENY returned as-is
    if (
      toolDecision.behavior === PermissionBehavior.ALLOW ||
      toolDecision.behavior === PermissionBehavior.DENY
    ) {
      return PermissionDecision.fromInterface(toolDecision);
    }
    // step 4b: safety ASK is bypass-immune
    if (this._isSafetyAsk(toolDecision)) {
      const sd = PermissionDecision.fromInterface(toolDecision);
      sd.suggestedRules = await this._generateSuggestions(tool, toolInput);
      return sd;
    }

    // step 5: allow rules
    const allow = await this._checkAllowRules(tool, toolInput);
    if (allow) return allow;

    // step 6: default — ASK the user
    const defaultDecision = new PermissionDecision({
      behavior: PermissionBehavior.ASK,
      message: `Permission required for ${tool.name}`,
      decisionReason: `Mode: ${this.context.mode}`,
    });
    defaultDecision.suggestedRules = await this._generateSuggestions(
      tool,
      toolInput,
    );
    return defaultDecision;
  }

  // ── BYPASS mode ──────────────────────────────────────────

  /**
   * Permission check for BYPASS mode.
   *
   * BYPASS is the "fully trusted" mode — the user has explicitly
   * opted out of safety prompts. Only user-configured deny/ask rules
   * and tool-emitted DENY remain as guardrails.
   *
   * Evaluation order:
   *
   * 1. Deny rules → DENY
   * 2. Ask rules → ASK (with suggestions)
   * 3. ``tool.checkPermissions``:
   *    - ALLOW / DENY → returned as-is
   *    - ASK (including bypass-immune) → falls through
   *    - PASSTHROUGH → falls through
   * 4. Allow rules → ALLOW
   * 5. Fallback → ALLOW
   */
  private async _checkBypass(
    tool: ToolBase,
    toolInput: Record<string, unknown>,
  ): Promise<PermissionDecision> {
    // step 1: deny rules
    const deny = await this._checkDenyRules(tool, toolInput);
    if (deny) return deny;

    // step 2: ask rules (honor explicit user intent to be prompted)
    const ask = await this._checkAskRules(tool, toolInput);
    if (ask) {
      ask.suggestedRules = await this._generateSuggestions(tool, toolInput);
      return ask;
    }

    // step 3: tool's own checkPermissions
    const toolDecision = await tool.checkPermissions(toolInput, this.context);
    if (
      toolDecision.behavior === PermissionBehavior.ALLOW ||
      toolDecision.behavior === PermissionBehavior.DENY
    ) {
      return PermissionDecision.fromInterface(toolDecision);
    }

    // step 4: allow rules
    const allow = await this._checkAllowRules(tool, toolInput);
    if (allow) return allow;

    // step 5: bypass fallback — ALLOW everything else
    return new PermissionDecision({
      behavior: PermissionBehavior.ALLOW,
      message: `Permission granted for ${tool.name} (bypass mode)`,
      decisionReason: 'Bypass mode allows all operations',
    });
  }

  // ── DONT_ASK mode ────────────────────────────────────────

  /**
   * Permission check for DONT_ASK mode.
   *
   * Used when no user is available to answer prompts. Invariant:
   * this method must never return ASK — every code path that would
   * otherwise ASK is converted to DENY.
   *
   * Evaluation order:
   *
   * 1. Deny rules → DENY
   * 2. Ask rules → DENY (converted)
   * 3. ``tool.checkPermissions``:
   *    - ALLOW / DENY → returned as-is
   *    - Safety ASK → DENY (converted)
   *    - Non-safety ASK / PASSTHROUGH → continue
   * 4. Allow rules → ALLOW
   * 5. Default → DENY
   */
  private async _checkDontAsk(
    tool: ToolBase,
    toolInput: Record<string, unknown>,
  ): Promise<PermissionDecision> {
    // step 1: deny rules
    const deny = await this._checkDenyRules(tool, toolInput);
    if (deny) return deny;

    // step 2: ask rules — converted to DENY (no user available)
    const ask = await this._checkAskRules(tool, toolInput);
    if (ask) {
      ask.suggestedRules = await this._generateSuggestions(tool, toolInput);
      return this._convertAskToDeny(tool, ask);
    }

    // step 3: tool's own checkPermissions
    const toolDecision = await tool.checkPermissions(toolInput, this.context);
    // step 3a: tool ALLOW / DENY returned as-is
    if (
      toolDecision.behavior === PermissionBehavior.ALLOW ||
      toolDecision.behavior === PermissionBehavior.DENY
    ) {
      return PermissionDecision.fromInterface(toolDecision);
    }
    // step 3b: safety ASK converted to DENY
    if (this._isSafetyAsk(toolDecision)) {
      const sd = PermissionDecision.fromInterface(toolDecision);
      sd.suggestedRules = await this._generateSuggestions(tool, toolInput);
      return this._convertAskToDeny(tool, sd);
    }

    // step 4: allow rules
    const allow = await this._checkAllowRules(tool, toolInput);
    if (allow) return allow;

    // step 5: default — DENY (no user available to confirm)
    return new PermissionDecision({
      behavior: PermissionBehavior.DENY,
      message:
        `Permission denied for ${tool.name} (dont_ask mode - user not available)`,
      decisionReason:
        'User is not available to answer permission prompts',
    });
  }

  // ── Helpers ──────────────────────────────────────────────

  /**
   * Convert an ASK decision into a DENY for DONT_ASK mode.
   * Preserves traceability by carrying the original reason forward.
   */
  private _convertAskToDeny(
    tool: ToolBase,
    askDecision: PermissionDecision,
  ): PermissionDecision {
    return new PermissionDecision({
      behavior: PermissionBehavior.DENY,
      message:
        `Permission denied for ${tool.name} (dont_ask mode - ASK converted to DENY, user not available)`,
      decisionReason:
        `DONT_ASK mode converted ASK to DENY. Original reason: ${askDecision.decisionReason}`,
      suggestedRules: askDecision.suggestedRules,
    });
  }

  /**
   * Whether a decision is a bypass-immune safety ASK.
   *
   * A safety ASK is an ASK that a tool has explicitly marked with
   * ``bypassImmune = true``. Tools emit these for dangerous
   * operations (e.g. write to ~/.bashrc, rm -rf /) that must be
   * surfaced to the user regardless of allow rules.
   */
  private _isSafetyAsk(decision: {
    behavior: string;
    bypassImmune?: boolean;
  }): boolean {
    return (
      decision.behavior === PermissionBehavior.ASK &&
      decision.bypassImmune === true
    );
  }

  // ── Rule checking ────────────────────────────────────────

  /**
   * Check if any deny rules match the request.
   */
  private async _checkDenyRules(
    tool: ToolBase,
    inputData: Record<string, unknown>,
  ): Promise<PermissionDecision | null> {
    const rules = this.context.denyRules[tool.name] ?? [];
    for (const rule of rules) {
      if (await this._ruleMatches(tool, rule, inputData)) {
        return new PermissionDecision({
          behavior: PermissionBehavior.DENY,
          message: `Permission to use ${tool.name} has been denied`,
          decisionReason: `Rule: ${rule.ruleContent}`,
        });
      }
    }
    return null;
  }

  /**
   * Check if any ask rules match the request.
   */
  private async _checkAskRules(
    tool: ToolBase,
    inputData: Record<string, unknown>,
  ): Promise<PermissionDecision | null> {
    const rules = this.context.askRules[tool.name] ?? [];
    for (const rule of rules) {
      if (await this._ruleMatches(tool, rule, inputData)) {
        return new PermissionDecision({
          behavior: PermissionBehavior.ASK,
          message: `Permission required for ${tool.name}`,
          decisionReason: `Rule: ${rule.ruleContent}`,
        });
      }
    }
    return null;
  }

  /**
   * Check if any allow rules match the request.
   */
  private async _checkAllowRules(
    tool: ToolBase,
    inputData: Record<string, unknown>,
  ): Promise<PermissionDecision | null> {
    const rules = this.context.allowRules[tool.name] ?? [];
    for (const rule of rules) {
      if (await this._ruleMatches(tool, rule, inputData)) {
        return new PermissionDecision({
          behavior: PermissionBehavior.ALLOW,
          message: `Permission granted for ${tool.name}`,
          updatedInput: inputData,
        });
      }
    }
    return null;
  }

  /**
   * Check if a rule matches the input data.
   *
   * Delegates to the tool's ``matchRule`` method for type-specific
   * matching (substring, glob, generic).
   */
  private async _ruleMatches(
    tool: ToolBase,
    rule: PermissionRule,
    inputData: Record<string, unknown>,
  ): Promise<boolean> {
    // Empty ruleContent matches everything
    if (!rule.ruleContent) return true;

    return tool.matchRule(rule.ruleContent, inputData);
  }

  /**
   * Generate suggested permission rules from a tool call.
   *
   * Delegates to the tool's ``generateSuggestions`` method for
   * type-specific behavior (e.g. Bash command prefix extraction,
   * file path directory extraction).
   */
  private async _generateSuggestions(
    tool: ToolBase,
    toolInput: Record<string, unknown>,
  ): Promise<PermissionRule[]> {
    const rawRules = await tool.generateSuggestions(toolInput);
    return rawRules.map(r => new PermissionRule({
      toolName: r.toolName,
      ruleContent: r.ruleContent,
      behavior: r.behavior as PermissionBehavior,
      source: r.source,
    }));
  }
}
