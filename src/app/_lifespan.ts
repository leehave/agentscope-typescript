/**
 * Lifespan management for the app layer.
 *
 * Port of agentscope.app._lifespan
 * Manages startup and shutdown of all application-wide resources.
 */

import type { AppContext } from './deps.js';

export interface LifespanOptions {
  enableIndexWorker?: boolean;
}

/**
 * Start all app resources and return the fully initialized AppContext.
 */
export async function startApp(
  ctx: AppContext,
  _options?: LifespanOptions,
): Promise<AppContext> {
  // Initialize storage, message bus, workspace manager, etc.
  // In a real implementation these would call async initialization methods.
  return ctx;
}

/**
 * Shut down all app resources gracefully.
 */
export async function stopApp(ctx: AppContext): Promise<void> {
  if (ctx.schedulerManager) {
    await ctx.schedulerManager.stop();
  }
  if (ctx.backgroundTaskManager) {
    await ctx.backgroundTaskManager.stop();
  }
  await ctx.storage.close();
  await ctx.messageBus.close();
}

export { startApp as lifespan };
