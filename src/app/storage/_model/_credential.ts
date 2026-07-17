/**
 * Credential record for storage.
 * Port of agentscope.app.storage._model._credential.CredentialRecord
 */

import type { RecordBase } from './_base.js';

export interface CredentialRecord extends RecordBase {
  userId: string;
  data: Record<string, unknown>;
}
