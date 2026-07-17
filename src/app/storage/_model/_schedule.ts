/**
 * Schedule model types for storage.
 * Port of agentscope.app.storage._model._schedule
 */

import type { RecordBase } from './_base.js';
import type { ChatModelConfig } from './_session.js';
import { PermissionMode } from '../../../permission/index.js';

export enum ScheduleSource {
  USER = 'USER',
  AGENT = 'AGENT',
}

export interface ScheduleData {
  name: string;
  description?: string;
  enabled?: boolean;
  timezone?: string;
  cronExpression: string;
  startedAt?: Date;
  endedAt?: Date | null;
  chatModelConfig: ChatModelConfig;
  stateful?: boolean;
  permissionMode?: PermissionMode;
  source?: ScheduleSource;
  sourceSessionId?: string;
}

export interface ScheduleRecord extends RecordBase {
  userId: string;
  agentId: string;
  data: ScheduleData;
}
