import { describe, expect, it, vi } from 'vitest';
import { CoreInputError } from '@cantre/core';
import { DataClientError } from '@cantre/data-client';
import { errorCode, isFatalUncaught, thrownIn } from '../../src/logic/errorCode.js';
import { onResume } from '../../src/logic/visibility.js';
import type { VisibilityDoc } from '../../src/logic/visibility.js';

describe('errorCode', () => {
  it('reads the code of a data-client or core error, and falls back for anything else', () => {
    expect(errorCode(new DataClientError('HASH_MISMATCH'))).toBe('HASH_MISMATCH');
    expect(errorCode(new CoreInputError('NON_FINITE', 'x'))).toBe('NON_FINITE');
    expect(errorCode(new Error('boom'))).toBe('UNEXPECTED');
    expect(errorCode('text')).toBe('UNEXPECTED');
    expect(errorCode(null)).toBe('UNEXPECTED');
  });
});

describe('isFatalUncaught', () => {
  it('ignores an uncaught event with no value, and keeps every other value fatal', () => {
    expect(isFatalUncaught(undefined)).toBe(false);
    expect(isFatalUncaught(null)).toBe(false);
    expect(isFatalUncaught(new Error('boom'))).toBe(true);
    expect(isFatalUncaught(new DataClientError('FETCH_FAILED'))).toBe(true);
    expect(isFatalUncaught('text')).toBe(true);
    expect(isFatalUncaught(0)).toBe(true);
  });
});

describe('thrownIn', () => {
  const LIBRARY = 'https://example.org/app/assets/map-1a2b.mjs';
  const APP = 'https://example.org/app/assets/index-3c4d.js';
  const inLibrary = (event: Parameters<typeof thrownIn>[2]) => thrownIn(LIBRARY, APP, event);
  const withStack = (stack?: string) => Object.assign(new Error('x'), { stack });
  const rejection = (stack?: string) => inLibrary({ reason: withStack(stack) });

  it('goes by the file that the browser names when the error does not say where it was made', () => {
    for (const error of ['text', null, withStack(''), withStack()]) {
      expect(inLibrary({ error, filename: LIBRARY })).toBe(true);
      expect(inLibrary({ error, filename: `${LIBRARY}#2` })).toBe(true); // after a failed start
      expect(inLibrary({ error, filename: APP })).toBe(false);
      expect(inLibrary({ error, filename: '' })).toBe(false);
    }
  });

  it('goes by the first place in the stack when the library passes an error on', () => {
    const own = withStack(`Error: x\n    at a (${APP}:1:20)\n    at b (${LIBRARY}:1:9)`);
    expect(inLibrary({ error: own, filename: LIBRARY })).toBe(false);
    const its = withStack(`b@${LIBRARY}:1:9\na@${APP}:1:20`);
    expect(inLibrary({ error: its, filename: APP })).toBe(true);
  });

  it('goes by the first place in the stack when a promise was rejected', () => {
    // As Chrome writes it, with the message in front, and as Safari and Firefox do.
    expect(rejection(`Error: x\n    at a (${LIBRARY}:1:20)\n    at b (${APP}:1:9)`)).toBe(true);
    expect(rejection(`a@${LIBRARY}:1:20\nb@${APP}:1:9`)).toBe(true);
    expect(rejection(`Error: no answer from https://example.net/1\n    at ${LIBRARY}:1:2`)).toBe(
      true,
    );
    // The app's own error in something that the library calls.
    expect(rejection(`Error: x\n    at a (${APP}:1:20)\n    at b (${LIBRARY}:1:9)`)).toBe(false);
    expect(rejection(`a@${APP}:1:20`)).toBe(false);
  });

  it('knows an error that the library has built again from its worker', () => {
    const rebuilt = Object.assign(Object.create(Error.prototype) as Error, { message: 'x' });
    expect(inLibrary({ reason: rebuilt })).toBe(true);
  });

  it("counts an error that names no place as the app's own", () => {
    // In Safari the error of a failed request has no stack.
    expect(rejection(undefined)).toBe(false);
    expect(inLibrary({ reason: LIBRARY })).toBe(false);
    expect(inLibrary({ reason: undefined })).toBe(false);
  });
});

describe('onResume', () => {
  function fakeDoc(): {
    doc: VisibilityDoc;
    fire: (s: 'visible' | 'hidden') => void;
    size: () => number;
  } {
    const handlers = new Set<() => void>();
    let state: 'visible' | 'hidden' = 'hidden';
    const doc: VisibilityDoc = {
      get visibilityState() {
        return state;
      },
      addEventListener: (_type, h) => {
        handlers.add(h);
      },
      removeEventListener: (_type, h) => {
        handlers.delete(h);
      },
    };
    return {
      doc,
      fire: (s) => {
        state = s;
        handlers.forEach((h) => {
          h();
        });
      },
      size: () => handlers.size,
    };
  }

  it('calls back only when the page becomes visible, and can be stopped', () => {
    const f = fakeDoc();
    const cb = vi.fn();
    const stop = onResume(f.doc, cb);
    f.fire('hidden');
    expect(cb).not.toHaveBeenCalled();
    f.fire('visible');
    expect(cb).toHaveBeenCalledTimes(1);
    stop();
    f.fire('visible');
    expect(cb).toHaveBeenCalledTimes(1);
    expect(f.size()).toBe(0);
  });
});
