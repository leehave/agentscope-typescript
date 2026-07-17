/**
 * MCP module — MCP client and configuration types.
 *
 * Port of agentscope.mcp
 */

export { MCPClient } from './client.js';
export type { MCPToolDef } from './client.js';

export type {
  StdioMCPConfig,
  HttpMCPConfig,
  MCPConfig,
} from './config.js';
export { isStdioMCPConfig, isHttpMCPConfig } from './config.js';
