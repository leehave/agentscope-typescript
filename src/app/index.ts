/**
 * App module barrel export.
 */

export { createApp } from './_app.js';
export type { CreateAppOptions } from './_app.js';
export { startApp, stopApp } from './_lifespan.js';
export type { AppContext } from './deps.js';
export { requireUserId } from './deps.js';
export type {
  AgentMiddlewareFactory,
  AgentToolFactory,
  SubAgentTemplate,
  EventProjector,
} from './_types.js';
export { publishSessionEvent, enqueueRunTrigger, enqueueIndexTask } from './_bus_ops.js';

// Storage
export type { StorageBase } from './storage/_base.js';
export type * from './storage/_model/index.js';

// Message bus
export type { MessageBus } from './message_bus/_base.js';
export { InMemoryMessageBus } from './message_bus/_in_memory_message_bus.js';
export { MessageBusKeys } from './message_bus/_keys.js';

// Access control
export {
  ResourceKind,
  ResourcePermission,
  DenyAllResourceAccessPolicy,
} from './access/_policy.js';
export type {
  ResourceRef,
  ResourceAccessPolicyBase,
} from './access/_policy.js';

// Services
export type { ChatService } from './_service/_chat.js';
export type { SessionService } from './_service/_session.js';
export type { KnowledgeBaseService } from './_service/_knowledge_base.js';
export type { ResourceAccessService } from './_service/_resource_access.js';
export type { SessionProjection, ProjectedEntry } from './_service/_session_projection.js';

// Managers
export type { BackgroundTaskManager, ChatRunRegistry, SchedulerManager } from './_manager/index.js';

// Workspace
export type { WorkspaceManagerBase } from './workspace_manager/index.js';
