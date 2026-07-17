/**
 * Centralised registry of message-bus key/namespace conventions.
 *
 * Port of agentscope.app.message_bus._keys.MessageBusKeys
 */

export class MessageBusKeys {
  static readonly WAKEUP_KIND_WAKE = 'wake';
  static readonly WAKEUP_KIND_RESUME = 'resume';

  private static readonly _PROJECTION_NS = 'agentscope:session:projection:{sid}';
  private static readonly _SESSION_EVENTS = 'agentscope:session:events:{sid}';
  private static readonly _SESSION_LOCK = 'agentscope:session:lock:{sid}';
  private static readonly _INBOX = 'agentscope:inbox:{sid}';
  private static readonly _WAKEUP_QUEUE = 'agentscope:wakeups';
  private static readonly _WAKEUP_SIGNAL = 'agentscope:wakeup_signal';
  private static readonly _SESSION_CANCEL = 'agentscope:session:cancel';
  private static readonly _TASK_CANCEL = 'agentscope:task:cancel';
  private static readonly _SESSION_INTERRUPT = 'agentscope:session:interrupt';
  private static readonly _BG_TASKS = 'agentscope:bg_tasks:{sid}';
  private static readonly _INDEX_TASKS_QUEUE = 'agentscope:index:tasks';
  private static readonly _INDEX_TASKS_SIGNAL = 'agentscope:index:tasks:wake';

  static readonly SESSION_REPLAY_MAX_LEN = 1000;
  static readonly SESSION_RUN_TTL_SECS = 600;
  static readonly BG_TASKS_TTL_SECS = 86400;

  static projectionNamespace(targetSessionId: string): string {
    return this._PROJECTION_NS.replace('{sid}', targetSessionId);
  }

  static projectionField(kind: string, entryId: string): string {
    return `${kind}:${entryId}`;
  }

  static projectionFieldPrefix(kind: string): string {
    return `${kind}:`;
  }

  static sessionEvents(sessionId: string): string {
    return this._SESSION_EVENTS.replace('{sid}', sessionId);
  }

  static sessionLock(sessionId: string): string {
    return this._SESSION_LOCK.replace('{sid}', sessionId);
  }

  static inbox(sessionId: string): string {
    return this._INBOX.replace('{sid}', sessionId);
  }

  static wakeupQueue(): string {
    return this._WAKEUP_QUEUE;
  }

  static wakeupSignal(): string {
    return this._WAKEUP_SIGNAL;
  }

  static sessionCancelChannel(): string {
    return this._SESSION_CANCEL;
  }

  static taskCancelChannel(): string {
    return this._TASK_CANCEL;
  }

  static sessionInterruptChannel(): string {
    return this._SESSION_INTERRUPT;
  }

  static bgTasks(sessionId: string): string {
    return this._BG_TASKS.replace('{sid}', sessionId);
  }

  static indexTasksQueue(): string {
    return this._INDEX_TASKS_QUEUE;
  }

  static indexTasksSignal(): string {
    return this._INDEX_TASKS_SIGNAL;
  }
}
