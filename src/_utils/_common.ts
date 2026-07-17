/**
 * Common utilities from agentscope._utils._common
 */

export { getTimestamp } from '../utils/id.js';

/**
 * Estimate the number of tokens from text length.
 */
export function estimateTokens(text: string): number {
  return Math.round(new TextEncoder().encode(text).length / 4 + 0.5);
}

/**
 * Estimate the number of bytes from tokens.
 */
export function estimateBytes(tokens: number): number {
  return tokens * 4;
}
