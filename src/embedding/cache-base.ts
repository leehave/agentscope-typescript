/**
 * EmbeddingCacheBase — interface for embedding caches.
 *
 * Port of agentscope.embedding._cache_base.EmbeddingCacheBase
 */

/** Serializable identifier type — string, number, Array, or plain object. */
export type CacheIdentifier =
  | string
  | number
  | boolean
  | null
  | CacheIdentifier[]
  | { [key: string]: CacheIdentifier };

export interface EmbeddingCacheBase {
  /**
   * Store embeddings with the given identifier.
   * @param embeddings  The vectors to cache.
   * @param identifier  Cache key.
   * @param overwrite   Whether to replace existing entries.
   */
  store(
    embeddings: number[][],
    identifier: CacheIdentifier,
    overwrite?: boolean,
  ): Promise<void>;

  /**
   * Retrieve cached embeddings, or undefined.
   */
  retrieve(identifier: CacheIdentifier): Promise<number[][] | undefined>;

  /** Remove a single cache entry. */
  remove(identifier: CacheIdentifier): Promise<void>;

  /** Clear all cached embeddings. */
  clear(): Promise<void>;
}
