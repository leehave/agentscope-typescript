/**
 * Manager type stubs for the app layer.
 */

export interface BackgroundTaskManager {
  start(): Promise<void>;
  stop(): Promise<void>;
}

export interface ChatRunRegistry {
  register(sessionId: string): void;
  unregister(sessionId: string): void;
  isRunning(sessionId: string): boolean;
  listRunning(): string[];
}

export interface SchedulerManager {
  start(): Promise<void>;
  stop(): Promise<void>;
}
