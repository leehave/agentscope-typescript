/**
 * Tool-related exceptions.
 *
 * Port of agentscope.exception._tool
 */

import { AgentOrientedException } from './base.js';

/** Raised when a tool was not found. */
export class ToolNotFoundError extends AgentOrientedException {
  constructor(message: string) {
    super(message);
    this.name = 'ToolNotFoundError';
  }
}

/** Raised when a tool call was interrupted by the user. */
export class ToolInterruptedError extends AgentOrientedException {
  constructor(message: string) {
    super(message);
    this.name = 'ToolInterruptedError';
  }
}

/** Raised when tool arguments fail JSON decoding or repair. */
export class ToolJSONDecodeError extends AgentOrientedException {
  constructor(message: string) {
    super(message);
    this.name = 'ToolJSONDecodeError';
  }
}

/** Raised when a tool group is inactive. */
export class ToolGroupInactiveError extends AgentOrientedException {
  constructor(message: string) {
    super(message);
    this.name = 'ToolGroupInactiveError';
  }
}
