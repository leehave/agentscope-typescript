/**
 * ReMeMiddleware — ReMe-backed long-term memory middleware (STUB).
 * Port of agentscope.middleware._longterm_memory._reme._middleware
 *
 * NOTE: This is a stub for the ReMe integration. ReMe is a Python
 * AgentScope-native memory toolkit that has no TypeScript equivalent.
 * The interface below documents the expected shape.
 */

import { MiddlewareBase, type Agent } from '../base.js';

export type ReMeMode = 'static_control' | 'agent_control' | 'both';

export interface ReMeConfig {
  mode: ReMeMode;
  /** Path to the ReMe workspace root */
  workspace?: string;
}

export class ReMeMiddleware extends MiddlewareBase {
  constructor(config: ReMeConfig) {
    super();
    // Stub — store config for future implementation
    void config;
  }
}
