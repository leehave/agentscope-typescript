/**
 * Logger utility for AgentScope TypeScript port.
 */

const LOG_LEVELS = ['debug', 'info', 'warn', 'error'] as const;
type LogLevel = (typeof LOG_LEVELS)[number];

class Logger {
  private _level: LogLevel = 'info';
  private _name: string;

  constructor(name: string) {
    this._name = name;
  }

  setLevel(level: LogLevel): void {
    this._level = level;
  }

  debug(msg: string, ...args: unknown[]): void {
    if (LOG_LEVELS.indexOf(this._level) > LOG_LEVELS.indexOf('debug')) return;
    console.debug(`[${this._name}] ${msg}`, ...args);
  }

  info(msg: string, ...args: unknown[]): void {
    if (LOG_LEVELS.indexOf(this._level) > LOG_LEVELS.indexOf('info')) return;
    console.info(`[${this._name}] ${msg}`, ...args);
  }

  warn(msg: string, ...args: unknown[]): void {
    if (LOG_LEVELS.indexOf(this._level) > LOG_LEVELS.indexOf('warn')) return;
    console.warn(`[${this._name}] ${msg}`, ...args);
  }

  error(msg: string, ...args: unknown[]): void {
    if (LOG_LEVELS.indexOf(this._level) > LOG_LEVELS.indexOf('error')) return;
    console.error(`[${this._name}] ${msg}`, ...args);
  }
}

export const logger = new Logger('island-agent');
