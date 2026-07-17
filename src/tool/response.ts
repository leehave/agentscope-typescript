/**
 * ToolChunk and ToolResponse — streaming tool execution results.
 * Port of agentscope.tool._response
 */

import { ToolResultState } from '../types/content-block.js';
import type { TextBlock, DataBlock, Base64Source } from '../types/content-block.js';
import { generateId } from '../utils/id.js';

// ─── Helper: merge base64 chunks ─────────────────────────────

function _mergeBase64Chunks(existing: string, incoming: string): string {
  try {
    const merged = Buffer.concat([
      Buffer.from(existing, 'base64'),
      Buffer.from(incoming, 'base64'),
    ]);
    return merged.toString('base64');
  } catch {
    return existing + incoming;
  }
}

// ─── ToolChunk ───────────────────────────────────────────────

export class ToolChunk {
  content: (TextBlock | DataBlock)[];
  state: ToolResultState;
  isLast: boolean;
  metadata: Record<string, unknown>;
  id: string;

  constructor(props: {
    content?: (TextBlock | DataBlock)[];
    state?: ToolResultState;
    isLast?: boolean;
    metadata?: Record<string, unknown>;
    id?: string;
  }) {
    this.content = props.content ?? [];
    this.state = props.state ?? ToolResultState.RUNNING;
    this.isLast = props.isLast ?? true;
    this.metadata = props.metadata ?? {};
    this.id = props.id ?? generateId();
  }
}

// ─── ToolResponse ────────────────────────────────────────────

export type FinalToolResultState =
  | ToolResultState.ERROR
  | ToolResultState.DENIED
  | ToolResultState.INTERRUPTED
  | ToolResultState.SUCCESS;

export class ToolResponse {
  content: (TextBlock | DataBlock)[];
  state: FinalToolResultState;
  metadata: Record<string, unknown>;
  id: string;

  constructor(props: {
    content?: (TextBlock | DataBlock)[];
    state?: FinalToolResultState;
    metadata?: Record<string, unknown>;
    id?: string;
  }) {
    this.content = props.content ?? [];
    this.state = props.state ?? ToolResultState.SUCCESS as FinalToolResultState;
    this.metadata = props.metadata ?? {};
    this.id = props.id ?? generateId();
  }

  appendChunk(chunk: ToolChunk): this {
    const currentIdsToIndex = new Map<string, number>();
    for (let i = 0; i < this.content.length; i++) {
      currentIdsToIndex.set(this.content[i].id, i);
    }

    for (const chunkBlock of chunk.content) {
      const existingIdx = currentIdsToIndex.get(chunkBlock.id);
      if (existingIdx !== undefined) {
        const targetBlock = this.content[existingIdx];

        if (targetBlock.type === 'text' && chunkBlock.type === 'text') {
          (targetBlock as TextBlock).text += (chunkBlock as TextBlock).text;
        } else if (targetBlock.type === 'data' && chunkBlock.type === 'data') {
          const tSrc = (targetBlock as DataBlock).source;
          const cSrc = (chunkBlock as DataBlock).source;
          if (tSrc.type === 'base64' && cSrc.type === 'base64') {
            tSrc.data = _mergeBase64Chunks(tSrc.data, cSrc.data);
            const cData = chunkBlock as DataBlock;
            (targetBlock as DataBlock).name = cData.name ?? (targetBlock as DataBlock).name;
            tSrc.mediaType = cSrc.mediaType || tSrc.mediaType;
          } else {
            throw new Error(
              'Cannot append DataBlock with URL source or different source types',
            );
          }
        } else {
          // Different block types with same ID — append with new ID
          const newBlock = { ...chunkBlock, id: generateId() };
          this.content.push(newBlock as TextBlock | DataBlock);
        }
      } else {
        this.content.push({ ...chunkBlock } as TextBlock | DataBlock);
        currentIdsToIndex.set(chunkBlock.id, this.content.length - 1);
      }
    }

    // Update state — keep the worst
    if (chunk.state === ToolResultState.ERROR) {
      this.state = ToolResultState.ERROR as FinalToolResultState;
    } else if (chunk.state === ToolResultState.INTERRUPTED) {
      this.state = ToolResultState.INTERRUPTED as FinalToolResultState;
    } else if (chunk.state === ToolResultState.DENIED) {
      this.state = ToolResultState.DENIED as FinalToolResultState;
    }

    // Merge metadata
    Object.assign(this.metadata, chunk.metadata);

    // Post-process: merge consecutive TextBlocks
    const merged: (TextBlock | DataBlock)[] = [];
    for (const block of this.content) {
      if (block.type === 'text' && merged.length > 0) {
        const last = merged[merged.length - 1];
        if (last.type === 'text') {
          (last as TextBlock).text += (block as TextBlock).text;
          continue;
        }
      }
      merged.push(block);
    }
    this.content = merged;

    return this;
  }
}
