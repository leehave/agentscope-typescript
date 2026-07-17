/**
 * FileEmbeddingCache — on-disk embedding cache using NPY-like binary files.
 *
 * Port of agentscope.embedding._file_cache.FileEmbeddingCache
 *
 * Stores each cache entry as a JSON file containing the embedding matrix.
 * Simpler than Python's numpy .npy approach but functionally equivalent.
 */

import * as fs from 'node:fs';
import * as path from 'node:path';
import { createHash } from 'node:crypto';
import type { EmbeddingCacheBase, CacheIdentifier } from './cache-base.js';

export class FileEmbeddingCache implements EmbeddingCacheBase {
  private _cacheDir: string;
  readonly maxFileNumber?: number;
  readonly maxCacheSizeMB?: number;

  constructor(opts?: {
    cacheDir?: string;
    maxFileNumber?: number;
    maxCacheSizeMB?: number;
  }) {
    this._cacheDir = path.resolve(opts?.cacheDir ?? './.cache/embeddings');
    this.maxFileNumber = opts?.maxFileNumber;
    this.maxCacheSizeMB = opts?.maxCacheSizeMB;
  }

  private ensureDir(): string {
    if (!fs.existsSync(this._cacheDir)) {
      fs.mkdirSync(this._cacheDir, { recursive: true });
    }
    return this._cacheDir;
  }

  private hashKey(identifier: CacheIdentifier): string {
    const json = JSON.stringify(identifier);
    return createHash('sha256').update(json).digest('hex') + '.json';
  }

  async store(
    embeddings: number[][],
    identifier: CacheIdentifier,
    overwrite = false,
  ): Promise<void> {
    const dir = this.ensureDir();
    const filePath = path.join(dir, this.hashKey(identifier));

    if (fs.existsSync(filePath) && !overwrite) return;

    fs.writeFileSync(filePath, JSON.stringify(embeddings), 'utf-8');
    this.maintain();
  }

  async retrieve(
    identifier: CacheIdentifier,
  ): Promise<number[][] | undefined> {
    const filePath = path.join(this._cacheDir, this.hashKey(identifier));
    if (!fs.existsSync(filePath)) return undefined;

    const raw = fs.readFileSync(filePath, 'utf-8');
    return JSON.parse(raw) as number[][];
  }

  async remove(identifier: CacheIdentifier): Promise<void> {
    const filePath = path.join(this._cacheDir, this.hashKey(identifier));
    if (!fs.existsSync(filePath)) {
      throw new Error(`Cache entry not found: ${String(identifier)}`);
    }
    fs.unlinkSync(filePath);
  }

  async clear(): Promise<void> {
    if (!fs.existsSync(this._cacheDir)) return;
    for (const entry of fs.readdirSync(this._cacheDir)) {
      if (entry.endsWith('.json')) {
        fs.unlinkSync(path.join(this._cacheDir, entry));
      }
    }
  }

  // ── Cache maintenance ────────────────────────────────

  private maintain(): void {
    if (this.maxFileNumber === undefined && this.maxCacheSizeMB === undefined)
      return;

    let files = fs.readdirSync(this._cacheDir)
      .filter((f) => f.endsWith('.json'))
      .map((f) => ({
        name: f,
        path: path.join(this._cacheDir, f),
        mtime: fs.statSync(path.join(this._cacheDir, f)).mtimeMs,
        size: fs.statSync(path.join(this._cacheDir, f)).size,
      }))
      .sort((a, b) => a.mtime - b.mtime);

    // Limit by file count
    if (this.maxFileNumber !== undefined && files.length > this.maxFileNumber) {
      const toRemove = files.slice(0, files.length - this.maxFileNumber);
      for (const f of toRemove) {
        fs.unlinkSync(f.path);
      }
      files = files.slice(files.length - this.maxFileNumber);
    }

    // Limit by total size
    if (this.maxCacheSizeMB !== undefined) {
      const maxBytes = this.maxCacheSizeMB * 1024 * 1024;
      let totalBytes = files.reduce((s, f) => s + f.size, 0);
      for (const f of files) {
        if (totalBytes <= maxBytes) break;
        fs.unlinkSync(f.path);
        totalBytes -= f.size;
      }
    }
  }
}
