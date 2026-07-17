import { Injectable } from "@nestjs/common";

export interface ActiveAgentRun {
  sessionId: string;
  userId: string;
  abortController: AbortController;
  startedAt: string;
}

@Injectable()
export class SessionStreamManagerService {
  private readonly activeRuns = new Map<string, ActiveAgentRun>();

  start(sessionId: string, userId: string): ActiveAgentRun | null {
    if (this.activeRuns.has(sessionId)) {
      return null;
    }
    const run: ActiveAgentRun = {
      sessionId,
      userId,
      abortController: new AbortController(),
      startedAt: new Date().toISOString(),
    };
    this.activeRuns.set(sessionId, run);
    return run;
  }

  stop(sessionId: string, reason = "cancelled"): boolean {
    const run = this.activeRuns.get(sessionId);
    if (!run) {
      return false;
    }
    run.abortController.abort(reason);
    this.activeRuns.delete(sessionId);
    return true;
  }

  finish(sessionId: string): void {
    this.activeRuns.delete(sessionId);
  }

  status(sessionId: string) {
    const run = this.activeRuns.get(sessionId);
    return run
      ? { isRunning: true, startedAt: run.startedAt, userId: run.userId }
      : { isRunning: false };
  }
}
