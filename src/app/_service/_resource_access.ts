/**
 * ResourceAccessService — resolves credentials/agents/knowledge bases
 * combining owner-scoped storage with cross-owner access policy.
 *
 * Port of agentscope.app._service._resource_access.ResourceAccessService
 */

export interface ResourceAccessService {
  resolveCredential(
    viewerId: string,
    credentialId: string,
  ): Promise<Record<string, unknown> | null>;

  listAccessibleCredentials(
    viewerId: string,
  ): Promise<Record<string, unknown>[]>;

  resolveAgent(
    viewerId: string,
    agentId: string,
  ): Promise<Record<string, unknown> | null>;

  listAccessibleAgents(
    viewerId: string,
  ): Promise<Record<string, unknown>[]>;

  resolveKnowledgeBase(
    viewerId: string,
    kbId: string,
  ): Promise<Record<string, unknown> | null>;

  listAccessibleKnowledgeBases(
    viewerId: string,
  ): Promise<Record<string, unknown>[]>;
}
