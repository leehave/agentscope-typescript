/**
 * MessageBus — abstract live message transport.
 *
 * Port of agentscope.app.message_bus._base.MessageBus
 * Three consumption modes: drain queue, replay log, transient broadcast.
 */

export interface MessageBus {
  /** Release underlying transport resources. */
  close(): Promise<void>;

  // ── Mode A: drain queue (single consumer, ack-on-read) ─────
  queuePush(key: string, payload: Record<string, unknown>, ttlSecs?: number | null): Promise<string>;
  queueDrain(key: string, maxCount?: number): Promise<[string, Record<string, unknown>][]>;
  queueDelete(key: string): Promise<void>;

  // ── Mode C: replay log (multi-consumer, externally bounded) ─
  logAppend(key: string, payload: Record<string, unknown>, ttlSecs?: number | null, maxLen?: number | null): Promise<string>;
  logRead(key: string, since?: string | null, maxCount?: number): Promise<[string, Record<string, unknown>][]>;
  logTrim(key: string, beforeId?: string | null): Promise<void>;

  // ── Mode D: transient broadcast (fire-and-forget pub/sub) ──
  publish(key: string, payload: Record<string, unknown>): Promise<void>;
  subscribe(key: string, onReady?: (() => void) | null): AsyncGenerator<Record<string, unknown>, void, unknown>;

  // ── Mode E: distributed lock ───────────────────────────────
  acquireLock(key: string, ttlSecs?: number): AsyncGenerator<void, void, unknown>;
  isLocked(key: string): Promise<boolean>;

  // ── Mode F: registry map ───────────────────────────────────
  registrySet(namespace: string, field: string, value: string, ttlSecs?: number | null): Promise<void>;
  registryDel(namespace: string, field: string): Promise<void>;
  registryExists(namespace: string, field: string): Promise<boolean>;
  registryGetAll(namespace: string): Promise<Record<string, string>>;
  registryDrop(namespace: string): Promise<void>;
}
