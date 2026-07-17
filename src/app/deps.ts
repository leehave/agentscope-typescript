/**
 * Shared dependency helpers for the app layer.
 *
 * Port of agentscope.app.deps.
 * In the Python version these are FastAPI dependency injection functions.
 * In TypeScript they are plain helper functions that extract state from
 * an AppContext.
 */

import type { StorageBase } from './storage/_base.js';
import type { MessageBus } from './message_bus/_base.js';
import type { ChatService } from './_service/_chat.js';
import type { SessionService } from './_service/_session.js';
import type { ResourceAccessService } from './_service/_resource_access.js';
import type { KnowledgeBaseService } from './_service/_knowledge_base.js';
import type { BackgroundTaskManager, ChatRunRegistry, SchedulerManager } from './_manager/index.js';
import type { WorkspaceManagerBase } from './workspace_manager/index.js';
import type { AgentMiddlewareFactory, AgentToolFactory } from './_types.js';

/**
 * Aggregated application state available to dependencies.
 */
export interface AppContext {
  storage: StorageBase;
  messageBus: MessageBus;
  chatService: ChatService;
  sessionService: SessionService;
  resourceAccessService: ResourceAccessService;
  knowledgeBaseService: KnowledgeBaseService | null;
  workspaceManager: WorkspaceManagerBase;
  backgroundTaskManager: BackgroundTaskManager;
  chatRunRegistry: ChatRunRegistry;
  schedulerManager: SchedulerManager;
  extraAgentMiddlewares: AgentMiddlewareFactory | null;
  extraAgentTools: AgentToolFactory | null;
}

/** Validate that a user ID is non-empty. */
export function requireUserId(xUserId?: string | null): string {
  if (!xUserId) {
    throw new Error('X-User-ID is required');
  }
  return xUserId;
}
