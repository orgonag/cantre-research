import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { stallGuard } from '../src/index.js';

describe('stallGuard', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('ends a download that sends nothing for 30 s, not one that takes long', () => {
    const guard = stallGuard();
    for (let part = 0; part < 10; part += 1) {
      vi.advanceTimersByTime(29_999);
      guard.progress();
    }
    expect(guard.signal.aborted).toBe(false);
    vi.advanceTimersByTime(30_000);
    expect(guard.signal.aborted).toBe(true);
  });

  it('ends it together with the signal of the caller', () => {
    const caller = new AbortController();
    const guard = stallGuard(caller.signal);
    expect(guard.signal.aborted).toBe(false);
    caller.abort();
    expect(guard.signal.aborted).toBe(true);
    expect(stallGuard(caller.signal).signal.aborted).toBe(true);
  });

  it('breaks off what is still open at the end, and leaves nothing behind', () => {
    const guard = stallGuard();
    guard.progress();
    guard.end();
    expect(guard.signal.aborted).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });
});
