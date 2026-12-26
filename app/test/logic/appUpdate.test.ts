import { describe, expect, it, vi } from 'vitest';
import { UPDATE_CHECK_MS, watchAppUpdates } from '../../src/logic/appUpdate.js';
import type { UpdateEnv } from '../../src/logic/appUpdate.js';

/** A stand-in for one service worker: a state, its events and the messages it was sent. */
class FakeWorker extends EventTarget {
  readonly messages: unknown[] = [];
  constructor(public state: ServiceWorkerState) {
    super();
  }
  postMessage(message: unknown): void {
    this.messages.push(message);
  }
  become(state: ServiceWorkerState): void {
    this.state = state;
    this.dispatchEvent(new Event('statechange'));
  }
}

class FakeRegistration extends EventTarget {
  installing: FakeWorker | null = null;
  waiting: FakeWorker | null = null;
  active: FakeWorker | null = null;
  updates = 0;
  updateFails = false;
  update(): Promise<void> {
    this.updates += 1;
    return this.updateFails ? Promise.reject(new Error('offline')) : Promise.resolve();
  }
  /** The browser found a changed sw.js and starts installing it. */
  find(worker: FakeWorker): void {
    this.installing = worker;
    this.dispatchEvent(new Event('updatefound'));
  }
  /** The new worker has stored its files. */
  installed(): void {
    const worker = this.installing as FakeWorker;
    this.installing = null;
    this.waiting = worker;
    worker.become('installed');
  }
}

class FakeContainer extends EventTarget {
  controller: FakeWorker | null = null;
  readonly calls: unknown[][] = [];
  constructor(private readonly result: () => Promise<FakeRegistration>) {
    super();
  }
  register(...args: unknown[]): Promise<FakeRegistration> {
    this.calls.push(args);
    return this.result();
  }
  /** A new worker took over this page. */
  take(worker: FakeWorker): void {
    this.controller = worker;
    this.dispatchEvent(new Event('controllerchange'));
  }
}

class FakePage extends EventTarget {
  visibilityState: DocumentVisibilityState = 'visible';
  show(): void {
    this.visibilityState = 'visible';
    this.dispatchEvent(new Event('visibilitychange'));
  }
  hide(): void {
    this.visibilityState = 'hidden';
    this.dispatchEvent(new Event('visibilitychange'));
  }
}

const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

function setup(registration = new FakeRegistration()) {
  const container = new FakeContainer(() => Promise.resolve(registration));
  const page = new FakePage();
  const clock = { now: 1_000_000 };
  const reload = vi.fn<() => void>();
  const connection = new EventTarget();
  /** Timers that only run when the test says so. */
  const later = {
    waits: [] as number[],
    pending: null as (() => void) | null,
    run(): void {
      const due = later.pending;
      later.pending = null;
      due?.();
    },
  };
  const env: UpdateEnv = {
    workers: () => container as unknown as ServiceWorkerContainer,
    page: page,
    now: () => clock.now,
    reload,
    connection,
    after: (ms, callback) => {
      later.waits.push(ms);
      later.pending = callback;
      return () => {
        later.pending = null;
      };
    },
  };
  return { registration, container, page, clock, reload, connection, later, env };
}

/** A device that already runs release 1. */
function runningRelease1() {
  const parts = setup();
  const first = new FakeWorker('activated');
  parts.registration.active = first;
  parts.container.controller = first;
  return parts;
}

describe('registering the service worker', () => {
  it('registers sw.js next to the page and never reads it from the HTTP cache', async () => {
    const { env, container } = setup();
    watchAppUpdates(env);
    await settle();
    expect(container.calls).toEqual([['./sw.js', { scope: './', updateViaCache: 'none' }]]);
  });

  it('keeps the app running when the browser refuses or has no service worker', async () => {
    const refused = vi.fn();
    process.on('unhandledRejection', refused);
    try {
      const { env } = setup();
      const cases: UpdateEnv['workers'][] = [
        () =>
          new FakeContainer(() =>
            Promise.reject(new DOMException('storage is blocked', 'SecurityError')),
          ) as unknown as ServiceWorkerContainer,
        () => undefined,
        () => {
          throw new DOMException('not allowed here', 'SecurityError');
        },
      ];
      for (const workers of cases) {
        const updates = watchAppUpdates({ ...env, workers });
        const ready = vi.fn();
        updates.onReady(ready);
        await settle();
        expect(ready).not.toHaveBeenCalled();
      }
      expect(refused).not.toHaveBeenCalled();
    } finally {
      process.off('unhandledRejection', refused);
    }
  });
});

describe('noticing a new release', () => {
  it('says nothing about the very first installation', async () => {
    const { env, registration, container } = setup();
    const updates = watchAppUpdates(env);
    const ready = vi.fn();
    updates.onReady(ready);
    await settle();
    const first = new FakeWorker('installing');
    registration.find(first);
    registration.installed();
    registration.waiting = null;
    registration.active = first;
    first.become('activated');
    container.take(first); // the first worker claims the page it was installed from
    expect(ready).not.toHaveBeenCalled();
  });

  it('reports a release that is already waiting when the app starts', async () => {
    const { env, registration } = runningRelease1();
    registration.waiting = new FakeWorker('installed');
    const updates = watchAppUpdates(env);
    const ready = vi.fn();
    updates.onReady(ready);
    await settle();
    expect(ready).toHaveBeenCalledTimes(1);
  });

  it('reports a release found while the app is open, once it is fully stored', async () => {
    const { env, registration } = runningRelease1();
    const updates = watchAppUpdates(env);
    const ready = vi.fn();
    updates.onReady(ready);
    await settle();
    registration.find(new FakeWorker('installing'));
    expect(ready).not.toHaveBeenCalled();
    registration.installed();
    expect(ready).toHaveBeenCalledTimes(1);
  });

  it('follows an installation that had already begun when the app started', async () => {
    const { env, registration } = runningRelease1();
    registration.installing = new FakeWorker('installing');
    const updates = watchAppUpdates(env);
    const ready = vi.fn();
    updates.onReady(ready);
    await settle();
    registration.installed();
    expect(ready).toHaveBeenCalledTimes(1);
  });

  it('says nothing about a release that failed to download', async () => {
    const { env, registration } = runningRelease1();
    const updates = watchAppUpdates(env);
    const ready = vi.fn();
    updates.onReady(ready);
    await settle();
    const broken = new FakeWorker('installing');
    registration.find(broken);
    registration.installing = null;
    broken.become('redundant');
    expect(ready).not.toHaveBeenCalled();
  });

  it('tells a listener that joins late, for example after the crash screen appears', async () => {
    const { env, registration } = runningRelease1();
    registration.waiting = new FakeWorker('installed');
    const updates = watchAppUpdates(env);
    await settle();
    const late = vi.fn();
    updates.onReady(late);
    expect(late).toHaveBeenCalledTimes(1);
  });

  it('stops telling a listener that left', async () => {
    const { env, registration } = runningRelease1();
    const updates = watchAppUpdates(env);
    const ready = vi.fn();
    const leave = updates.onReady(ready);
    await settle();
    leave();
    registration.find(new FakeWorker('installing'));
    registration.installed();
    expect(ready).not.toHaveBeenCalled();
  });
});

describe('looking for a new release', () => {
  it('asks again when the app comes back into view, at most once an hour', async () => {
    const { env, registration, page, clock } = runningRelease1();
    watchAppUpdates(env);
    await settle();
    page.hide();
    page.show();
    expect(registration.updates).toBe(0); // the browser has just checked, at the start
    clock.now += UPDATE_CHECK_MS;
    page.hide();
    expect(registration.updates).toBe(0);
    page.show();
    expect(registration.updates).toBe(1);
    page.show();
    expect(registration.updates).toBe(1);
    clock.now += UPDATE_CHECK_MS;
    page.show();
    expect(registration.updates).toBe(2);
  });

  it('ignores a check that fails without a connection', async () => {
    const refused = vi.fn();
    process.on('unhandledRejection', refused);
    try {
      const { env, registration, page, clock } = runningRelease1();
      registration.updateFails = true;
      watchAppUpdates(env);
      await settle();
      clock.now += UPDATE_CHECK_MS;
      page.show();
      await settle();
      expect(registration.updates).toBe(1);
      expect(refused).not.toHaveBeenCalled();
    } finally {
      process.off('unhandledRejection', refused);
    }
  });
});

describe('saving the app on this device', () => {
  /** What a listener has been told, in order. */
  const told = (updates: ReturnType<typeof watchAppUpdates>) => {
    const states: string[] = [];
    updates.onSaved((state) => states.push(state));
    return states;
  };

  it('is saved once its first worker is active', async () => {
    const { env, registration } = setup();
    const first = new FakeWorker('installing');
    registration.installing = first;
    const states = told(watchAppUpdates(env));
    await settle();
    registration.installed();
    expect(states).toEqual(['pending']);
    registration.waiting = null;
    registration.active = first;
    first.become('activated');
    expect(states).toEqual(['pending', 'saved']);
  });

  it('is saved from the start on a device that has a worker, also during an update', async () => {
    const { env, registration } = runningRelease1();
    const states = told(watchAppUpdates(env));
    expect(states).toEqual(['saved']);
    await settle();
    const broken = new FakeWorker('installing');
    registration.find(broken);
    registration.installing = null;
    broken.become('redundant');
    expect(states).toEqual(['saved']);
  });

  it('says so when the first installation fails, and tries again by itself', async () => {
    const { env, registration, container, later } = setup();
    const broken = new FakeWorker('installing');
    registration.installing = broken;
    const states = told(watchAppUpdates(env));
    await settle();
    registration.installing = null;
    broken.become('redundant'); // one of its files did not arrive
    expect(states).toEqual(['pending', 'failed']);
    expect(later.waits).toEqual([5_000]);
    const second = new FakeWorker('installing');
    registration.installing = second;
    later.run();
    await settle();
    expect(container.calls).toHaveLength(2);
    registration.installed();
    registration.waiting = null;
    registration.active = second;
    second.become('activated');
    expect(states).toEqual(['pending', 'failed', 'saved']);
  });

  it('also notices an installation that failed before the browser answered', async () => {
    const { env, later } = setup(); // no worker is left in the registration
    const states = told(watchAppUpdates(env));
    await settle();
    expect(states).toEqual(['pending', 'failed']);
    expect(later.waits).toEqual([5_000]);
  });

  it('waits longer after each failure, and begins anew when the connection or the user returns', async () => {
    const { env, page, later, connection } = setup();
    const attempts = { count: 0 };
    const container = new FakeContainer(() => {
      attempts.count += 1;
      return Promise.reject(new TypeError('sw.js could not be fetched'));
    });
    const workers = () => container as unknown as ServiceWorkerContainer;
    const states = told(watchAppUpdates({ ...env, workers }));
    await settle();
    for (let i = 0; i < 2; i += 1) {
      later.run();
      await settle();
    }
    expect(later.waits).toEqual([5_000, 10_000, 20_000]);
    expect(attempts.count).toBe(3);
    connection.dispatchEvent(new Event('online'));
    await settle();
    expect(attempts.count).toBe(4);
    page.show();
    await settle();
    expect(attempts.count).toBe(5);
    // The first attempt after a return often comes before the connection works.
    expect(later.waits).toEqual([5_000, 10_000, 20_000, 5_000, 5_000]);
    expect(states).toEqual(['pending', 'failed']);
  });

  it('does not try twice at once, or again after it has worked', async () => {
    const { env, container, later, connection } = runningRelease1();
    watchAppUpdates(env);
    connection.dispatchEvent(new Event('online')); // the first attempt is still running
    await settle();
    connection.dispatchEvent(new Event('online'));
    await settle();
    expect(container.calls).toHaveLength(1);
    expect(later.waits).toEqual([]);
  });

  it('gives up at once in a browser that cannot save it', async () => {
    const { env, later } = setup();
    for (const workers of [
      () => undefined,
      () => {
        throw new DOMException('not allowed here', 'SecurityError');
      },
    ]) {
      expect(told(watchAppUpdates({ ...env, workers }))).toEqual(['unavailable']);
    }
    await settle();
    expect(later.waits).toEqual([]);
  });

  it('stops telling a listener that left', async () => {
    const { env, registration } = setup();
    registration.active = new FakeWorker('activated'); // a page opened with Shift and Reload
    const updates = watchAppUpdates(env);
    const [stays, leaves] = [vi.fn(), vi.fn()];
    updates.onSaved(stays);
    updates.onSaved(leaves)();
    await settle();
    expect(stays.mock.calls).toEqual([['pending'], ['saved']]);
    expect(leaves.mock.calls).toEqual([['pending']]);
  });
});

describe('changing to the new release', () => {
  it('does nothing to the open page until the user asks, then swaps and reloads once', async () => {
    const { env, registration, container, reload } = runningRelease1();
    const next = new FakeWorker('installed');
    registration.waiting = next;
    const updates = watchAppUpdates(env);
    await settle();
    expect(next.messages).toEqual([]);
    updates.apply();
    updates.apply(); // a second tap
    expect(next.messages).toEqual([{ type: 'SKIP_WAITING' }]);
    expect(reload).not.toHaveBeenCalled(); // only once the new worker is in charge
    container.take(next);
    next.become('activated');
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('reloads when the new worker is active even if it never claims this page', async () => {
    const { env, registration, reload } = runningRelease1();
    const next = new FakeWorker('installed');
    registration.waiting = next;
    const updates = watchAppUpdates(env);
    await settle();
    updates.apply();
    next.become('activating');
    expect(reload).not.toHaveBeenCalled();
    next.become('activated');
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('offers a reload, but does not force one, when another tab made the change', async () => {
    const { env, registration, container, reload } = runningRelease1();
    const updates = watchAppUpdates(env);
    const ready = vi.fn();
    updates.onReady(ready);
    await settle();
    const next = new FakeWorker('activated');
    registration.active = next;
    container.take(next);
    expect(ready).toHaveBeenCalledTimes(1);
    expect(reload).not.toHaveBeenCalled();
    updates.apply();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('just reloads when no newer release is known (the crash screen uses it)', async () => {
    const { env, reload } = setup();
    const updates = watchAppUpdates({ ...env, workers: () => undefined });
    await settle();
    updates.apply();
    expect(reload).toHaveBeenCalledTimes(1);
  });
});
