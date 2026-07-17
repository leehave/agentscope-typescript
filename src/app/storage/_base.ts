/**
 * StorageBase — abstract storage interface.
 *
 * Port of agentscope.app.storage._base.StorageBase
 * Provides CRUD operations for all resource types.
 */

import type {
  AgentRecord,
  CredentialRecord,
  KnowledgeBaseRecord,
  KnowledgeDocumentRecord,
  KnowledgeDocumentStatus,
  ScheduleRecord,
  SessionConfig,
  SessionRecord,
  SessionSource,
  TeamRecord,
} from './_model/index.js';
import type { CredentialBase } from '../../credential/base.js';
import type { Msg } from '../../message/msg.js';
import type { AgentState } from '../../state/index.js';
import type { AgentData } from './_model/_agent.js';

export interface StorageBase {
  /** Release underlying connection resources. */
  close(): Promise<void>;

  // ── Credentials ────────────────────────────────────────────
  upsertCredential(userId: string, credentialData: CredentialBase): Promise<string>;
  listCredentials(userId: string): Promise<CredentialRecord[]>;
  getCredential(userId: string, credentialId: string): Promise<CredentialRecord | null>;
  deleteCredential(userId: string, credentialId: string): Promise<boolean>;

  // ── Agents ─────────────────────────────────────────────────
  upsertAgent(userId: string, agentData: AgentData): Promise<string>;
  listAgents(userId: string): Promise<AgentRecord[]>;
  getAgent(userId: string, agentId: string): Promise<AgentRecord | null>;
  deleteAgent(userId: string, agentId: string): Promise<boolean>;

  // ── Sessions ───────────────────────────────────────────────
  upsertSession(
    userId: string,
    agentId: string,
    config: SessionConfig,
    state?: AgentState | null,
    sessionId?: string | null,
    source?: SessionSource,
    sourceScheduleId?: string | null,
  ): Promise<SessionRecord>;
  listSessions(userId: string, agentId?: string | null): Promise<SessionRecord[]>;
  getSession(userId: string, sessionId: string): Promise<SessionRecord | null>;
  deleteSession(userId: string, sessionId: string): Promise<boolean>;
  renameSession(userId: string, sessionId: string, name: string): Promise<void>;
  updateSessionState(
    userId: string,
    sessionId: string,
    state: AgentState,
  ): Promise<void>;

  // ── Session messages (log) ─────────────────────────────────
  appendSessionMessages(
    userId: string,
    sessionId: string,
    messages: Msg[],
  ): Promise<void>;
  getSessionHistory(
    userId: string,
    sessionId: string,
    lastN?: number,
  ): Promise<Msg[]>;

  // ── Teams ──────────────────────────────────────────────────
  upsertTeam(
    userId: string,
    sessionId: string,
    teamData: Record<string, unknown>,
  ): Promise<string>;
  getTeam(userId: string, sessionId: string): Promise<TeamRecord | null>;
  deleteTeam(userId: string, sessionId: string): Promise<boolean>;

  // ── Schedules ──────────────────────────────────────────────
  upsertSchedule(
    userId: string,
    agentId: string,
    scheduleData: Record<string, unknown>,
    scheduleId?: string | null,
  ): Promise<string>;
  listSchedules(userId: string): Promise<ScheduleRecord[]>;
  getSchedule(userId: string, scheduleId: string): Promise<ScheduleRecord | null>;
  deleteSchedule(userId: string, scheduleId: string): Promise<boolean>;

  // ── Knowledge Bases ────────────────────────────────────────
  upsertKnowledgeBase(
    userId: string,
    kbData: Record<string, unknown>,
  ): Promise<string>;
  listKnowledgeBases(userId: string): Promise<KnowledgeBaseRecord[]>;
  getKnowledgeBase(userId: string, kbId: string): Promise<KnowledgeBaseRecord | null>;
  deleteKnowledgeBase(userId: string, kbId: string): Promise<boolean>;

  // ── Knowledge Documents ────────────────────────────────────
  upsertKnowledgeDocument(
    userId: string,
    knowledgeBaseId: string,
    docData: Record<string, unknown>,
    documentId?: string | null,
  ): Promise<string>;
  listKnowledgeDocuments(
    userId: string,
    knowledgeBaseId: string,
  ): Promise<KnowledgeDocumentRecord[]>;
  getKnowledgeDocument(
    userId: string,
    knowledgeBaseId: string,
    documentId: string,
  ): Promise<KnowledgeDocumentRecord | null>;
  deleteKnowledgeDocument(
    userId: string,
    knowledgeBaseId: string,
    documentId: string,
  ): Promise<boolean>;
  updateKnowledgeDocumentStatus(
    userId: string,
    knowledgeBaseId: string,
    documentId: string,
    status: KnowledgeDocumentStatus,
    error?: string | null,
    chunkCount?: number | null,
  ): Promise<void>;
  acquireKnowledgeDocumentLease(
    userId: string,
    knowledgeBaseId: string,
    documentId: string,
    processingNode: string,
    leaseTtlMs: number,
    now?: Date | null,
  ): Promise<boolean>;
  renewKnowledgeDocumentLease(
    userId: string,
    knowledgeBaseId: string,
    documentId: string,
    processingNode: string,
    leaseTtlMs: number,
    now?: Date | null,
  ): Promise<boolean>;
  releaseKnowledgeDocumentLease(
    userId: string,
    knowledgeBaseId: string,
    documentId: string,
    processingNode: string,
  ): Promise<void>;
  listKnowledgeDocumentsWithExpiredLease(
    now?: Date | null,
  ): Promise<KnowledgeDocumentRecord[]>;
  listKnowledgeDocumentsPendingSince(
    threshold: Date,
  ): Promise<KnowledgeDocumentRecord[]>;
}
