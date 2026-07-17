/**
 * SessionProjection — shared primitive for cross-session UI projection.
 *
 * Port of agentscope.app._service._session_projection.SessionProjection
 */

export interface ProjectedEntry {
  kind: string;
  entryId: string;
  payload: Record<string, unknown>;
  createdAt: Date;
}

export interface SessionProjection {
  /** Write a durable entry + live notification onto the target session. */
  project(
    targetSessionId: string,
    kind: string,
    entryId: string,
    payload: Record<string, unknown>,
  ): Promise<void>;

  /** List entries for a given projection kind on a session. */
  listEntries(
    targetSessionId: string,
    kind: string,
    limit?: number,
  ): Promise<ProjectedEntry[]>;

  /** Remove a single projected entry. */
  removeEntry(
    targetSessionId: string,
    kind: string,
    entryId: string,
  ): Promise<void>;

  /** Remove all entries of a given kind from a session. */
  purgeKind(targetSessionId: string, kind: string): Promise<void>;
}
