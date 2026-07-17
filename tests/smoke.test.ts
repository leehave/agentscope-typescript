import { describe, it, expect } from 'vitest';
import { VERSION } from '../src/index.js';

describe('smoke test', () => {
  it('should have correct version', () => {
    expect(VERSION).toBe('2.0.4.post1');
  });
});
