/**
 * MCP Client — unified MCP connection management.
 * Port of agentscope.mcp._mcp_client (minimal stub; full impl in Phase 6).
 */

export interface MCPToolDef {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations?: { readOnlyHint?: boolean };
}

export class MCPClient {
  name: string;
  isStateful: boolean;
  isConnected: boolean = false;

  constructor(props: {
    name: string;
    isStateful?: boolean;
    config?: Record<string, unknown>;
  }) {
    this.name = props.name;
    this.isStateful = props.isStateful ?? false;
  }

  async connect(): Promise<void> {
    this.isConnected = true;
  }

  async close(): Promise<void> {
    this.isConnected = false;
  }

  async listTools(): Promise<MCPToolDef[]> {
    return [];
  }

  async callTool(
    _name: string,
    _args: Record<string, unknown>,
  ): Promise<{ content: unknown[]; isError: boolean }> {
    return { content: [], isError: false };
  }
}
