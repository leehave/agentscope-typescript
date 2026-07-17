/**
 * Resource access policy primitives for cross-owner resource reads.
 *
 * Port of agentscope.app.access._policy
 */

import type { StorageBase } from '../storage/_base.js';

export enum ResourceKind {
  CREDENTIAL = 'credential',
  AGENT = 'agent',
  KNOWLEDGE_BASE = 'knowledge_base',
}

export enum ResourcePermission {
  READ = 'read',
  EDIT = 'edit',
}

export interface ResourceRef {
  kind: ResourceKind;
  ownerId: string;
  resourceId: string;
  permission?: ResourcePermission;
}

export interface ResourceAccessPolicyBase {
  listAccessible(
    viewerId: string,
    kind: ResourceKind,
    storage: StorageBase,
  ): Promise<ResourceRef[]>;

  canEdit?(
    viewerId: string,
    kind: ResourceKind,
    ownerId: string,
    resourceId: string,
    storage: StorageBase,
  ): Promise<boolean>;
}

export class DenyAllResourceAccessPolicy implements ResourceAccessPolicyBase {
  async listAccessible(
    _viewerId: string,
    _kind: ResourceKind,
    _storage: StorageBase,
  ): Promise<ResourceRef[]> {
    return [];
  }

  async canEdit(
    viewerId: string,
    _kind: ResourceKind,
    ownerId: string,
    _resourceId: string,
    _storage: StorageBase,
  ): Promise<boolean> {
    return viewerId === ownerId;
  }
}
