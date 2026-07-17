/**
 * Chunker system — splits Section content into indexable Chunks.
 *
 * Port of agentscope.rag._chunker
 *
 * Chunkers are format-agnostic — they operate on the unified
 * TextBlock | DataBlock content carried in each Section.
 * They NEVER combine content across Section boundaries.
 */

import type { Section, Chunk } from './document.js';
import type { TextBlock } from '../types/content-block.js';

// ── ChunkerBase ─────────────────────────────────────────

/**
 * Abstract base class for chunkers.
 *
 * Subclasses implement a specific chunking strategy and must
 * guarantee:
 * - No cross-Section merging
 * - DataBlock pass-through (multimodal data is never sliced)
 * - Continuous chunkIndex across the entire output
 */
export abstract class ChunkerBase {
  abstract chunk(sections: Section[]): Promise<Chunk[]>;
}

// ── ApproxTokenChunker ──────────────────────────────────

const TRANSFORMER_BYTES_PER_TOKEN = 4;

/**
 * Chunker that splits text by an approximate token count.
 *
 * Token count is approximated as `len(text.encode("utf-8")) / 4`,
 * avoiding any tokenizer dependency while staying in the right
 * order of magnitude for most LLM tokenizers.
 */
export class ApproxTokenChunker extends ChunkerBase {
  private _chunkSize: number;
  private _overlap: number;

  constructor(chunkSize = 512, overlap = 50) {
    super();
    if (chunkSize <= 0) {
      throw new Error(`chunkSize must be positive, got ${chunkSize}`);
    }
    if (overlap < 0 || overlap >= chunkSize) {
      throw new Error(
        `overlap must satisfy 0 <= overlap < chunkSize, ` +
        `got overlap=${overlap}, chunkSize=${chunkSize}`,
      );
    }
    this._chunkSize = chunkSize;
    this._overlap = overlap;
  }

  async chunk(sections: Section[]): Promise<Chunk[]> {
    const chunks: Chunk[] = [];

    for (const section of sections) {
      const contents: (typeof section.content)[] = [];

      if (section.content.type === 'text') {
        const pieces = this._splitText((section.content as TextBlock).text);
        for (const piece of pieces) {
          contents.push({ type: 'text', text: piece, id: crypto.randomUUID() });
        }
      } else {
        // DataBlock pass-through: never slice multimodal data
        contents.push(section.content);
      }

      for (const content of contents) {
        chunks.push({
          content,
          source: section.source,
          chunkIndex: 0,    // renumbered below
          totalChunks: 0,   // renumbered below
          metadata: { ...section.metadata },
        });
      }
    }

    // Renumber chunkIndex and totalChunks across the entire output
    for (let i = 0; i < chunks.length; i++) {
      chunks[i].chunkIndex = i;
      chunks[i].totalChunks = chunks.length;
    }

    return chunks;
  }

  private _splitText(text: string): string[] {
    if (approxTokenCount(text) <= this._chunkSize) {
      return [text];
    }

    const encoder = new TextEncoder();
    const decoder = new TextDecoder();
    const encoded = encoder.encode(text);
    const chunkBytes = this._chunkSize * TRANSFORMER_BYTES_PER_TOKEN;
    const overlapBytes = this._overlap * TRANSFORMER_BYTES_PER_TOKEN;

    const pieces: string[] = [];
    let startByte = 0;

    while (startByte < encoded.length) {
      const endByte = Math.min(startByte + chunkBytes, encoded.length);
      const slice = decoder.decode(encoded.slice(startByte, endByte));
      if (slice.length === 0 && startByte < encoded.length) {
        pieces.push(text.slice(startByte, startByte + 1));
        startByte += 1;
        continue;
      }
      pieces.push(slice);

      if (endByte >= encoded.length) break;

      const nextStart = Math.max(startByte, endByte - overlapBytes);
      startByte = nextStart;
      if (startByte >= endByte) {
        startByte = endByte;
      }
    }

    return pieces;
  }
}

function approxTokenCount(text: string): number {
  const encoder = new TextEncoder();
  return encoder.encode(text).length / TRANSFORMER_BYTES_PER_TOKEN;
}

import * as crypto from 'node:crypto';
