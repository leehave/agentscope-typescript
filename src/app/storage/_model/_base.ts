/**
 * Base record type for all storage models.
 * Port of agentscope.app.storage._model._base._RecordBase
 */

export interface RecordBase {
  id: string;
  updatedAt: Date;
  createdAt: Date;
}
