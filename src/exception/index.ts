/**
 * Exception module — agent-oriented and developer-oriented exceptions.
 *
 * Port of agentscope.exception
 */

export {
  AgentOrientedException,
  DeveloperOrientedException,
} from './base.js';

export {
  ToolNotFoundError,
  ToolInterruptedError,
  ToolJSONDecodeError,
  ToolGroupInactiveError,
} from './tool.js';
