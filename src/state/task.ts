/**
 * Task class for agent task tracking.
 * Port of agentscope.state._task
 */

import { generateId } from '../utils/id.js';

/**
 * An agent task representing a unit of work to be tracked.
 */
export class Task {
  /** The subject of the task. */
  subject: string;

  /** The task description. */
  description: string;

  /** The additional metadata of the task. */
  metadata: Record<string, unknown>;

  /** The created timestamp (ISO string). */
  createdAt: string;

  /** The task state. */
  state: 'pending' | 'in_progress' | 'completed';

  /** The task identifier. */
  id: string;

  /** The owner of the task. */
  owner: string | null;

  /** The task ids blocked by this task. */
  blocks: string[];

  /** The task ids blocking this task. */
  blockedBy: string[];

  constructor(opts: {
    subject: string;
    description: string;
    metadata?: Record<string, unknown>;
    createdAt?: string;
    state?: 'pending' | 'in_progress' | 'completed';
    id?: string;
    owner?: string | null;
    blocks?: string[];
    blockedBy?: string[];
  }) {
    this.subject = opts.subject;
    this.description = opts.description;
    this.metadata = opts.metadata ?? {};
    this.createdAt = opts.createdAt ?? new Date().toISOString();
    this.state = opts.state ?? 'pending';
    this.id = opts.id ?? generateId();
    this.owner = opts.owner ?? null;
    this.blocks = opts.blocks ?? [];
    this.blockedBy = opts.blockedBy ?? [];
  }
}
