import type { Section } from '../document.js';

/**
 * Abstract base class for file-format parsers.
 *
 * Port of agentscope.rag._parser._base.ParserBase
 *
 * Each subclass handles a single file format (or a related family).
 * Parsers produce Section objects representing natural boundaries
 * of the source (e.g. one PDF page, one PPTX slide, one heading).
 * They do NOT chunk text — splitting happens later in a ChunkerBase.
 */
export abstract class ParserBase {
  /** Standard IANA media types this parser handles. */
  abstract supportedMediaTypes: string[];

  /**
   * Parse a file into a list of Section objects.
   *
   * @param file - The file content (bytes or a path string) or
   *   pre-decoded text (TextParser only).
   * @param filename - The original filename (e.g. "report.pdf").
   * @returns Sections in document order.
   */
  abstract parse(
    file: Uint8Array | string,
    filename: string,
  ): Promise<Section[]>;
}
