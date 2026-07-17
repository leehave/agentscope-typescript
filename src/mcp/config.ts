/**
 * MCP server configuration types.
 *
 * Port of agentscope.mcp._config
 */

/** STDIO-based MCP server configuration. Runs a local process. */
export interface StdioMCPConfig {
  type: 'stdio_mcp';

  /** Command to start the MCP server (e.g. "npx", "uvx"). */
  command: string;

  /** Command-line arguments. */
  args?: string[];

  /** Environment variables for the subprocess. */
  env?: Record<string, string>;

  /** Working directory for the subprocess. */
  cwd?: string;

  /** Text encoding error handler. */
  encodingErrorHandler?: 'strict' | 'ignore' | 'replace';
}

/** HTTP-based MCP server configuration. Connects to a remote endpoint. */
export interface HttpMCPConfig {
  type: 'http_mcp';

  /** URL of the MCP server. */
  url: string;

  /** Additional HTTP headers. */
  headers?: Record<string, string>;

  /** Request timeout in seconds. Defaults to 30. */
  timeout?: number;
}

/** Union type for all MCP config types. */
export type MCPConfig = StdioMCPConfig | HttpMCPConfig;

/** Type guard for StdioMCPConfig. */
export function isStdioMCPConfig(config: MCPConfig): config is StdioMCPConfig {
  return config.type === 'stdio_mcp';
}

/** Type guard for HttpMCPConfig. */
export function isHttpMCPConfig(config: MCPConfig): config is HttpMCPConfig {
  return config.type === 'http_mcp';
}
