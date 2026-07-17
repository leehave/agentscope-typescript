import { existsSync, readFileSync } from 'node:fs';
import type { Section } from '../document.js';
import { ParserBase } from './base.js';

/**
 * Parser for plain-text file formats.
 *
 * Port of agentscope.rag._parser._text.TextParser
 *
 * Reads the entire file as UTF-8 text and returns a single Section.
 * No internal boundaries are inferred.
 */
export class TextParser extends ParserBase {
  supportedMediaTypes: string[] = [
    'text/plain',
    'text/markdown',
    'text/csv',
    'text/html',
    'text/x-rst',
    'application/json',
    'application/xml',
    'application/x-yaml',
  ];

  private _encoding: string;

  constructor(encoding = 'utf-8') {
    super();
    this._encoding = encoding;
  }

  async parse(file: Uint8Array | string, filename: string): Promise<Section[]> {
    let text: string;

    if (typeof file === 'string') {
      if (existsSync(file)) {
        const raw = readFileSync(file);
        text = decode(raw, this._encoding, filename);
      } else {
        text = file;
      }
    } else {
      text = decode(file, this._encoding, filename);
    }

    return [
      {
        content: { type: 'text', text, id: crypto.randomUUID() },
        source: filename,
        metadata: {},
      },
    ];
  }
}

function decode(data: Uint8Array, encoding: string, filename: string): string {
  const decoder = new TextDecoder(encoding, { fatal: true });
  try {
    return decoder.decode(data);
  } catch {
    throw new Error(
      `Failed to decode ${JSON.stringify(filename)} as ${JSON.stringify(encoding)}`,
    );
  }
}

import * as crypto from 'node:crypto';
