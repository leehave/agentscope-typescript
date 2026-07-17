/**
 * SessionService — business logic for session management.
 *
 * Port of agentscope.app._service._session.SessionService
 */

import type { StorageBase } from '../storage/_base.js';
import type { MessageBus } from '../message_bus/_base.js';

export interface SessionService {
  createSession(
    userId: string,
    agentId: string,
    config: Record<string, unknown>,
  ): Promise<Record<string, unknown>>;

  deleteSession(userId: string, sessionId: string): Promise<boolean>;

  listSessions(userId: string, agentId?: string | null): Promise<Record<string, unknown>[]>;

  getSession(userId: string, sessionId: string): Promise<Record<string, unknown> | null>;

  updateSessionConfig(
    userId: string,
    sessionId: string,
    config: Record<string, unknown>,
  ): Promise<void>;

  deleteTeam(userId: string, sessionId: string): Promise<void>;
}
