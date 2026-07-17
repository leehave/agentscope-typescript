/**
 * Base agent-scope exception classes.
 *
 * Port of agentscope.exception._base
 */

/**
 * Agent-oriented exception — expected to be caught and exposed to
 * the agent during runtime so it can handle the error appropriately.
 */
export class AgentOrientedException extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AgentOrientedException';
  }

  override toString(): string {
    return `${this.constructor.name}: ${this.message}`;
  }
}

/**
 * Developer-oriented exception — should be surfaced to the developer,
 * not to the agent.
 */
export class DeveloperOrientedException extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DeveloperOrientedException';
  }
}
