/**
 * Team model types for storage.
 * Port of agentscope.app.storage._model._team
 */

import type { RecordBase } from './_base.js';

export interface TeamMember {
  ownerId: string;
  agentId: string;
  sessionId: string;
  role: 'created' | 'invited';
}

export interface TeamData {
  name: string;
  description?: string;
  memberIds?: string[];
  members?: TeamMember[];
}

export interface TeamRecord extends RecordBase {
  userId: string;
  sessionId: string;
  data: TeamData;
}
