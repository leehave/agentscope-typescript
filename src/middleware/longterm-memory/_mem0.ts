/**
 * Mem0Middleware — mem0-backed long-term memory middleware (STUB).
 * Port of agentscope.middleware._longterm_memory._mem0._middleware
 *
 * NOTE: This is a stub for the mem0 integration. A real implementation
 * requires a TypeScript mem0 client. The interface below documents the
 * expected shape. Until a mem0 TS client is available, this middleware
 * acts as a pass-through.
 */

import { MiddlewareBase, type Agent } from '../base.js';

/** Expected mem0 client interface for the middleware. */
export interface Mem0Client {
  search(
    query: string,
    opts?: { userId?: string; agentId?: string; topK?: number },
  ): Promise<Mem0SearchResult[]>;
  add(
    messages: { role: string; content: string }[],
    userId?: string,
    agentId?: string,
  ): Promise<void>;
}

export interface Mem0SearchResult {
  id: string;
  text: string;
  score: number;
  metadata?: Record<string, unknown>;
}

export class Mem0Middleware extends MiddlewareBase {
  /** Construct an async memory for the agent's long-term memory. */
  constructor(opts: {
    client: Mem0Client;
    userId?: string;
    agentId?: string;
  }) {
    super();
    // Stub — store opts for future implementation
    void opts;
  }
}
