/**
 * AgentScope app factory.
 *
 * Port of agentscope.app._app.create_app
 * Creates and configures the application, wiring together storage,
 * message bus, workspace manager, and all services.
 */

import type { StorageBase } from './storage/_base.js';
import type { MessageBus } from './message_bus/_base.js';
import type { WorkspaceManagerBase } from './workspace_manager/index.js';
import type { ResourceAccessPolicyBase } from './access/_policy.js';
import { DenyAllResourceAccessPolicy } from './access/_policy.js';
import type { AgentMiddlewareFactory, AgentToolFactory, SubAgentTemplate } from './_types.js';
import type { AppContext } from './deps.js';
import type { SessionService } from './_service/_session.js';
import type { ChatService } from './_service/_chat.js';
import type { ResourceAccessService } from './_service/_resource_access.js';
import type { KnowledgeBaseService } from './_service/_knowledge_base.js';
import type { BackgroundTaskManager, ChatRunRegistry, SchedulerManager } from './_manager/index.js';
import type { CredentialBase } from '../credential/base.js';

export interface CreateAppOptions {
  storage: StorageBase;
  messageBus: MessageBus;
  workspaceManager: WorkspaceManagerBase;
  knowledgeBaseManager?: Record<string, unknown> | null;
  enableIndexWorker?: boolean;
  extraCredentials?: Array<new (...args: never[]) => CredentialBase>;
  extraAgentMiddlewares?: AgentMiddlewareFactory | null;
  extraAgentTools?: AgentToolFactory | null;
  customSubagentTemplates?: SubAgentTemplate[];
  customAgentCls?: new (...args: never[]) => unknown;
  resourceAccessPolicy?: ResourceAccessPolicyBase | null;
  title?: string;
  version?: string;
}

async function* _emptyRunChat(
  _userId: string,
  _agentId: string,
  _sessionId: string,
  _input?: Record<string, unknown> | null,
): AsyncGenerator<Record<string, unknown>, void, unknown> {
  yield { type: 'chat.start', sessionId: _sessionId };
}

export function createApp(options: CreateAppOptions): AppContext {
  const { storage, messageBus, workspaceManager, resourceAccessPolicy } = options;

  const policy = resourceAccessPolicy ?? new DenyAllResourceAccessPolicy();

  const resourceAccessService: ResourceAccessService = {
    resolveCredential: async (_viewerId, _credentialId) => null,
    listAccessibleCredentials: async (_viewerId) => [],
    resolveAgent: async (_viewerId, _agentId) => null,
    listAccessibleAgents: async (_viewerId) => [],
    resolveKnowledgeBase: async (_viewerId, _kbId) => null,
    listAccessibleKnowledgeBases: async (_viewerId) => [],
  };

  const sessionService: SessionService = {
    createSession: async (_userId, _agentId, _config) => ({}),
    deleteSession: async (_userId, _sessionId) => true,
    listSessions: async (_userId, _agentId) => [],
    getSession: async (_userId, _sessionId) => null,
    updateSessionConfig: async (_userId, _sessionId, _config) => {},
    deleteTeam: async (_userId, _sessionId) => {},
  };

  const chatService: ChatService = {
    runChat: async (userId, agentId, sessionId, input) => {
      return _emptyRunChat(userId, agentId, sessionId, input);
    },
    interruptSession: async (_sessionId) => {},
    cancelSession: async (_sessionId) => {},
  };

  const knowledgeBaseService: KnowledgeBaseService | null = null;

  const backgroundTaskManager: BackgroundTaskManager = {
    start: async () => {},
    stop: async () => {},
  };

  const chatRunRegistry: ChatRunRegistry = {
    register: (_sessionId) => {},
    unregister: (_sessionId) => {},
    isRunning: (_sessionId) => false,
    listRunning: () => [],
  };

  const schedulerManager: SchedulerManager = {
    start: async () => {},
    stop: async () => {},
  };

  return {
    storage,
    messageBus,
    chatService,
    sessionService,
    resourceAccessService,
    knowledgeBaseService,
    workspaceManager,
    backgroundTaskManager,
    chatRunRegistry,
    schedulerManager,
    extraAgentMiddlewares: options.extraAgentMiddlewares ?? null,
    extraAgentTools: options.extraAgentTools ?? null,
  };
}
