/**
 * KnowledgeBaseService — business logic for knowledge bases.
 *
 * Port of agentscope.app._service._knowledge_base.KnowledgeBaseService
 */

export interface KnowledgeBaseService {
  createKnowledgeBase(
    userId: string,
    data: Record<string, unknown>,
  ): Promise<Record<string, unknown>>;

  listKnowledgeBases(userId: string): Promise<Record<string, unknown>[]>;

  getKnowledgeBase(userId: string, kbId: string): Promise<Record<string, unknown> | null>;

  deleteKnowledgeBase(userId: string, kbId: string): Promise<boolean>;

  uploadDocument(
    userId: string,
    kbId: string,
    filename: string,
    content: Buffer | string,
    contentType?: string,
  ): Promise<Record<string, unknown>>;

  listDocuments(
    userId: string,
    kbId: string,
  ): Promise<Record<string, unknown>[]>;

  deleteDocument(
    userId: string,
    kbId: string,
    documentId: string,
  ): Promise<boolean>;
}
