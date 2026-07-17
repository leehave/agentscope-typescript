/**
 * ChatService — business logic for chat runs.
 *
 * Port of agentscope.app._service._chat.ChatService
 */

import type { StorageBase } from '../storage/_base.js';
import type { MessageBus } from '../message_bus/_base.js';

export interface ChatServiceOptions {
  storage: StorageBase;
  messageBus: MessageBus;
}

export interface ChatService {
  /** Run a chat turn for the given user/agent/session. */
  runChat(
    userId: string,
    agentId: string,
    sessionId: string,
    input?: Record<string, unknown> | null,
  ): Promise<AsyncGenerator<Record<string, unknown>, void, unknown>>;

  /** Interrupt a running chat session. */
  interruptSession(sessionId: string): Promise<void>;

  /** Cancel a running chat session. */
  cancelSession(sessionId: string): Promise<void>;
}
