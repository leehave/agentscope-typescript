/**
 * Tool-related types mirroring agentscope.tool._types
 */

/**
 * Tool choice configuration.
 */
export interface ToolChoice {
  /**
   * The tool choice mode:
   * - "auto" – the model decides whether to call a tool.
   * - "none" – the model must not call any tool.
   * - "required" – the model must call at least one tool.
   * - string (a tool name) – the model must call exactly that tool.
   */
  mode: 'auto' | 'none' | 'required' | string;
  /**
   * Optional list of tool names to filter the available tools.
   */
  tools?: string[];
}
