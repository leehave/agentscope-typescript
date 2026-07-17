/**
 * Core type definitions for the app layer.
 *
 * Port of agentscope.app._types
 */

import type { ContextConfig, ReActConfig } from '../agent/config.js';
import type { MiddlewareBase } from '../middleware/index.js';
import type { PermissionContext } from '../permission/index.js';
import type { TaskContext } from '../state/index.js';
import type { ToolBase } from '../tool/index.js';
import type { AgentEvent } from '../types/event.js';
import type { AgentRecord, SessionRecord } from './storage/_model/index.js';
import type { SessionProjection } from './_service/_session_projection.js';

/** Async factory: (user_id, agent_id, session_id) => MiddlewareBase[] */
export type AgentMiddlewareFactory = (
  userId: string,
  agentId: string,
  sessionId: string,
) => Promise<MiddlewareBase[]>;

/** Async factory: (user_id, agent_id, session_id) => ToolBase[] */
export type AgentToolFactory = (
  userId: string,
  agentId: string,
  sessionId: string,
) => Promise<ToolBase[]>;

/**
 * Strategy that projects events from one session onto another.
 */
export interface EventProjector {
  maybeProject(
    userId: string,
    sessionRecord: SessionRecord,
    agentRecord: AgentRecord,
    event: AgentEvent,
    projection: SessionProjection,
  ): Promise<void>;
}

/**
 * A reusable blueprint for sub-agent creation within a team.
 */
export interface SubAgentTemplate {
  type: string;
  description: string;
  systemPromptTemplate: string;
  contextConfig?: ContextConfig;
  reactConfig?: ReActConfig;
  permissionContext?: PermissionContext;
  overrideLeaderMode?: boolean;
  extendLeaderPermissionRules?: boolean;
  extendLeaderWorkingDirectories?: boolean;
  tasksContext?: TaskContext;
}
