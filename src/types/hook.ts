/**
 * Agent hook type aliases.
 *
 * Port of agentscope.types._hook
 */

/** Hook points available for all agents. */
export type AgentHookType =
  | 'pre_reply'
  | 'post_reply'
  | 'pre_print'
  | 'post_print'
  | 'pre_observe'
  | 'post_observe';

/** Hook points available for ReAct agents. */
export type ReActAgentHookType =
  | AgentHookType
  | 'pre_reasoning'
  | 'post_reasoning'
  | 'pre_acting'
  | 'post_acting';
