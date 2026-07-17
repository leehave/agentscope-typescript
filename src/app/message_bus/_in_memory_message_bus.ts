/**
 * In-memory message bus implementation.
 *
 * Port of agentscope.app.message_bus._in_memory_message_bus.InMemoryMessageBus
 * Designed for single-process use (dev, tests, examples).
 */

import type { MessageBus } from './_base.js';

type QueueEntry = [string, Record<string, unknown>];

export class InMemoryMessageBus implements MessageBus {
  private _seq = 0;
  private _queues: Map<string, QueueEntry[]> = new Map();
  private _logs: Map<string, QueueEntry[]> = new Map();
  private _subscribers: Map<string, Set<(payload: Record<string, unknown> | null) => void>> = new Map();
  private _lockHolders: Set<string> = new Set();
  private _registries: Map<string, Record<string, string>> = new Map();

  private _nextId(): string {
    this._seq += 1;
    return `${this._seq}-0`;
  }

  async close(): Promise<void> {
    this._subscribers.clear();
    this._queues.clear();
    this._logs.clear();
    this._registries.clear();
    this._lockHolders.clear();
  }

  // ── Mode A: drain queue ────────────────────────────────────
  async queuePush(key: string, payload: Record<string, unknown>, _ttlSecs?: number | null): Promise<string> {
    const entryId = this._nextId();
    if (!this._queues.has(key)) this._queues.set(key, []);
    this._queues.get(key)!.push([entryId, payload]);
    return entryId;
  }

  async queueDrain(key: string, maxCount = 100): Promise<QueueEntry[]> {
    const q = this._queues.get(key);
    if (!q || q.length === 0) return [];
    return q.splice(0, maxCount);
  }

  async queueDelete(key: string): Promise<void> {
    this._queues.delete(key);
  }

  // ── Mode C: replay log ─────────────────────────────────────
  async logAppend(
    key: string,
    payload: Record<string, unknown>,
    _ttlSecs?: number | null,
    maxLen?: number | null,
  ): Promise<string> {
    const entryId = this._nextId();
    if (!this._logs.has(key)) this._logs.set(key, []);
    const log = this._logs.get(key)!;
    log.push([entryId, payload]);
    if (maxLen != null && log.length > maxLen) {
      log.splice(0, log.length - maxLen);
    }
    return entryId;
  }

  async logRead(
    key: string,
    since?: string | null,
    maxCount = 100,
  ): Promise<QueueEntry[]> {
    const log = this._logs.get(key);
    if (!log || log.length === 0) return [];
    if (since == null) return log.slice(0, maxCount);
    const sinceSeq = parseInt(since.split('-')[0], 10);
    let start = -1;
    for (let i = 0; i < log.length; i++) {
      if (parseInt(log[i][0].split('-')[0], 10) > sinceSeq) {
        start = i;
        break;
      }
    }
    if (start < 0) return [];
    return log.slice(start, start + maxCount);
  }

  async logTrim(key: string, beforeId?: string | null): Promise<void> {
    if (beforeId == null) {
      this._logs.delete(key);
      return;
    }
    const log = this._logs.get(key);
    if (!log) return;
    const beforeSeq = parseInt(beforeId.split('-')[0], 10);
    this._logs.set(key, log.filter(
      ([eid]) => parseInt(eid.split('-')[0], 10) >= beforeSeq,
    ));
  }

  // ── Mode D: transient broadcast ────────────────────────────
  async publish(key: string, payload: Record<string, unknown>): Promise<void> {
    const subs = this._subscribers.get(key);
    if (subs) {
      for (const fn of subs) {
        fn(payload);
      }
    }
  }

  async *subscribe(
    key: string,
    onReady?: (() => void) | null,
  ): AsyncGenerator<Record<string, unknown>, void, unknown> {
    const resolvers: Array<(value: Record<string, unknown> | null) => void> = [];
    const handler = (payload: Record<string, unknown> | null) => {
      const resolve = resolvers.shift();
      if (resolve) resolve(payload);
    };
    if (!this._subscribers.has(key)) this._subscribers.set(key, new Set());
    this._subscribers.get(key)!.add(handler);
    onReady?.();
    try {
      while (true) {
        const payload = await new Promise<Record<string, unknown> | null>((resolve) => {
          resolvers.push(resolve);
        });
        if (payload == null) break;
        yield payload;
      }
    } finally {
      this._subscribers.get(key)?.delete(handler);
    }
  }

  // ── Mode E: distributed lock (process-local) ───────────────
  async *acquireLock(key: string, _ttlSecs?: number): AsyncGenerator<void, void, unknown> {
    while (this._lockHolders.has(key)) {
      await new Promise((r) => setTimeout(r, 10));
    }
    this._lockHolders.add(key);
    try {
      yield;
    } finally {
      this._lockHolders.delete(key);
    }
  }

  async isLocked(key: string): Promise<boolean> {
    return this._lockHolders.has(key);
  }

  // ── Mode F: registry map ───────────────────────────────────
  async registrySet(namespace: string, field: string, value: string, _ttlSecs?: number | null): Promise<void> {
    if (!this._registries.has(namespace)) this._registries.set(namespace, {});
    this._registries.get(namespace)![field] = value;
  }

  async registryDel(namespace: string, field: string): Promise<void> {
    const reg = this._registries.get(namespace);
    if (reg) delete reg[field];
  }

  async registryExists(namespace: string, field: string): Promise<boolean> {
    const reg = this._registries.get(namespace);
    return reg != null && field in reg;
  }

  async registryGetAll(namespace: string): Promise<Record<string, string>> {
    const reg = this._registries.get(namespace);
    return reg ? { ...reg } : {};
  }

  async registryDrop(namespace: string): Promise<void> {
    this._registries.delete(namespace);
  }
}
