/**
 * Workspace manager type stub.
 */

export interface WorkspaceManagerBase {
  assignWorkspaceId(userId: string, agentId: string): Promise<string>;
  getWorkspace(workspaceId: string): Promise<Record<string, unknown> | null>;
  destroyWorkspace(workspaceId: string): Promise<void>;
}
