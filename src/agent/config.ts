/**
 * Agent configuration classes.
 * Port of agentscope.agent._config
 */

// ─── SummarySchema ───────────────────────────────────────────

/**
 * The compressed memory model, used to guide summarization.
 */
export interface SummarySchema {
  /** The user's core request and success criteria. */
  taskOverview: string;
  /** What has been completed so far. */
  currentState: string;
  /** Technical constraints, decisions, and resolution notes. */
  importantDiscoveries: string;
  /** Specific actions needed to complete the task. */
  nextSteps: string;
  /** User preferences, domain-specific details, and promises. */
  contextToPreserve: string;
}

// ─── ContextConfig ───────────────────────────────────────────

/**
 * Context-related configuration for AgentScope.
 */
export class ContextConfig {
  /**
   * When the token ratio exceeds this threshold (0 < ratio < 0.9),
   * context compression will be triggered.
   */
  triggerRatio: number;

  /**
   * The ratio of tokens to reserve in context compression.
   * Should be smaller than triggerRatio.
   */
  reserveRatio: number;

  /**
   * The prompt used to guide the compression model.
   */
  compressionPrompt: string;

  /**
   * The string template to present the compressed summary.
   */
  summaryTemplate: string;

  /**
   * The JSON schema for the structured summary output.
   */
  summarySchema: Record<string, unknown>;

  /**
   * The maximum length of tool results in tokens.
   */
  toolResultLimit: number;

  constructor(opts?: {
    triggerRatio?: number;
    reserveRatio?: number;
    compressionPrompt?: string;
    summaryTemplate?: string;
    summarySchema?: Record<string, unknown>;
    toolResultLimit?: number;
  }) {
    this.triggerRatio = opts?.triggerRatio ?? 0.8;
    this.reserveRatio = opts?.reserveRatio ?? 0.1;
    this.compressionPrompt =
      opts?.compressionPrompt ??
      '<system-hint>You have been working on the task described above ' +
      'but have not yet completed it. ' +
      'Now write a continuation summary that will allow you to resume ' +
      'work efficiently in a future context window where the ' +
      'conversation history will be replaced with this summary. ' +
      'Your summary should be structured, concise, and actionable.\n' +
      'The current time is {current_time}.\n' +
      'This summary may itself be summarized again later, and the ' +
      'conversation history it refers to will be gone, so every ' +
      'reference must be self-contained.</system-hint>';
    this.summaryTemplate =
      opts?.summaryTemplate ??
      '<system-info>Here is a summary of your previous work\n' +
      '# Task Overview\n' +
      '{task_overview}\n\n' +
      '# Current State\n' +
      '{current_state}\n\n' +
      '# Important Discoveries\n' +
      '{important_discoveries}\n\n' +
      '# Next Steps\n' +
      '{next_steps}\n\n' +
      '# Context to Preserve\n' +
      '{context_to_preserve}' +
      '</system-info>';
    this.summarySchema = opts?.summarySchema ?? {
      type: 'object',
      properties: {
        task_overview: { type: 'string', description: 'The user\'s core request and success criteria.' },
        current_state: { type: 'string', description: 'What has been completed so far.' },
        important_discoveries: { type: 'string', description: 'Technical constraints and decisions.' },
        next_steps: { type: 'string', description: 'Specific actions needed.' },
        context_to_preserve: { type: 'string', description: 'Preferences and promises.' },
      },
      required: ['task_overview', 'current_state', 'important_discoveries', 'next_steps', 'context_to_preserve'],
    };
    this.toolResultLimit = opts?.toolResultLimit ?? 50000;
  }
}

// ─── ReActConfig ─────────────────────────────────────────────

/**
 * Configuration for the reasoning-acting (ReAct) loop.
 */
export class ReActConfig {
  /** The maximum number of reasoning-acting iterations in one reply. */
  maxIters: number;

  /** Whether to stop replying when tool calls are rejected. */
  stopOnReject: boolean;

  /** The quick reply message when interrupted. */
  interruptionMessage: string;

  /**
   * Whether to re-raise CancelledError after handling the interruption.
   * When false, the CancelledError is swallowed.
   */
  interruptionRaiseCancelledError: boolean;

  constructor(opts?: {
    maxIters?: number;
    stopOnReject?: boolean;
    interruptionMessage?: string;
    interruptionRaiseCancelledError?: boolean;
  }) {
    this.maxIters = opts?.maxIters ?? 20;
    this.stopOnReject = opts?.stopOnReject ?? false;
    this.interruptionMessage =
      opts?.interruptionMessage ?? 'I notice the interruption. How can I help you?';
    this.interruptionRaiseCancelledError =
      opts?.interruptionRaiseCancelledError ?? false;
  }
}

// ─── ModelConfig ─────────────────────────────────────────────

/**
 * Model-related configuration.
 */
export class ModelConfig {
  /**
   * Number of retries on top of the initial call before falling over
   * to the fallback model. 0 means a single attempt with no retries.
   */
  maxRetries: number;

  /**
   * The fallback model used when the main model fails.
   */
  fallbackModel: string | null;

  constructor(opts?: {
    maxRetries?: number;
    fallbackModel?: string | null;
  }) {
    this.maxRetries = opts?.maxRetries ?? 0;
    this.fallbackModel = opts?.fallbackModel ?? null;
  }
}
