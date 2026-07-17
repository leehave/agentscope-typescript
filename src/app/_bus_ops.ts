/**
 * Business-level operations built on top of MessageBus primitives.
 *
 * Port of agentscope.app._bus_ops
 */

import { MessageBusKeys } from './message_bus/_keys.js';
import type { MessageBus } from './message_bus/_base.js';

/**
 * Append an event to the session replay log and fan it out live.
 */
export async function publishSessionEvent(
  bus: MessageBus,
  sessionId: string,
  event: Record<string, unknown>,
): Promise<string> {
  const key = MessageBusKeys.sessionEvents(sessionId);
  const entryId = await bus.logAppend(
    key,
    event,
    null,
    MessageBusKeys.SESSION_REPLAY_MAX_LEN,
  );
  await bus.publish(key, { ...event, _entryId: entryId });
  return entryId;
}

/**
 * Enqueue a typed run trigger and signal dispatchers.
 */
export async function enqueueRunTrigger(
  bus: MessageBus,
  userId: string,
  sessionId: string,
  agentId: string,
  kind: 'wake' | 'resume' = 'wake',
  input?: Record<string, unknown> | null,
): Promise<void> {
  await bus.queuePush(
    MessageBusKeys.wakeupQueue(),
    {
      userId,
      sessionId,
      agentId,
      kind,
      input: input ?? null,
    },
  );
  await bus.publish(MessageBusKeys.wakeupSignal(), {});
}

/**
 * Enqueue a knowledge-document indexing task and signal consumers.
 */
export async function enqueueIndexTask(
  bus: MessageBus,
  userId: string,
  knowledgeBaseId: string,
  documentId: string,
): Promise<void> {
  await bus.queuePush(
    MessageBusKeys.indexTasksQueue(),
    {
      userId,
      knowledgeBaseId,
      documentId,
    },
  );
  await bus.publish(MessageBusKeys.indexTasksSignal(), {});
}
