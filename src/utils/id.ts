/**
 * ID generation utilities mirroring agentscope._utils._common
 */

import { nanoid as _nanoid } from 'nanoid';

let _idFactory: () => string = () => _nanoid();

/**
 * Override the global ID factory used by all entities.
 */
export function setIdFactory(factory: () => string): void {
  _idFactory = factory;
}

/**
 * Generate an ID string using the current global ID factory.
 */
export function generateId(): string {
  return _idFactory();
}

/**
 * Get the current timestamp string (YYYY-MM-DD HH:MM:SS.mmm).
 *
 * Port of agentscope._utils._common._get_timestamp
 *
 * @param addRandomSuffix - If true, append a random hex suffix.
 */
export function getTimestamp(addRandomSuffix = false): string {
  const now = new Date();
  const pad = (n: number, len = 2) => n.toString().padStart(len, '0');
  const ms = pad(now.getMilliseconds(), 3);
  const ts = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}.${ms}`;

  if (addRandomSuffix) {
    const hex = Array.from({ length: 3 }, () =>
      Math.floor(Math.random() * 256)
        .toString(16)
        .padStart(2, '0'),
    ).join('');
    return `${ts}_${hex}`;
  }

  return ts;
}
