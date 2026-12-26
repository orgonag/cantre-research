import { retryDelayMs } from './offline.js';
import { onResume } from './visibility.js';
import type { VisibilityDoc } from './visibility.js';

/**
 * The app's own service worker (built by vite-plugin-pwa, see vite.config.ts): registered here,
 * and watched until it has saved the app on this device, and for a newer release.
 *
 * Why not the plugin's own registration script: it leaves a refused registration as an unhandled
 * rejection, and an unhandled rejection stops this app with the crash screen. A browser that
 * blocks storage, or one dropped request, must only cost offline use.
 *
 * The worker saves all of the app's files or none. The browser tries that once per start, so one
 * dropped file would leave a user without the app at the track, although the rail data is saved.
 * Here it is tried again, and the app says when it is not saved.
 *
 * A new release is stored in the background and then waits. The page is never swapped while it is
 * in use, because a reload loses the route lock (D6): the app says that a new version is ready,
 * and only the user's tap on Update changes it. Closing every CANTRE window does the same.
 */

/** Look for a new release at most this often while the app stays open: 1 hour, in ms. */
export const UPDATE_CHECK_MS = 3_600_000;

/** The parts of the browser this module uses. */
export type UpdateEnv = {
  /** `navigator.serviceWorker`. A function, because reading it can throw when storage is blocked. */
  readonly workers: () => ServiceWorkerContainer | undefined;
  readonly page: VisibilityDoc;
  readonly now: () => number;
  readonly reload: () => void;
  /** Fires `online` when the connection returns. */
  readonly connection: EventTarget;
  /** Calls `callback` once after `ms`. Returns a function that cancels it. */
  readonly after: (ms: number, callback: () => void) => () => void;
};

/** Whether the app itself opens without a connection on this device. */
export type AppSaved =
  | 'pending'
  | 'saved'
  /** It could not be saved so far. It is tried again. */
  | 'failed'
  /** This browser, or this kind of window, has no service workers. */
  | 'unavailable';

export type AppUpdates = {
  /**
   * Calls `listener` when a new release is ready, at once if it already is. Returns a function
   * that stops listening.
   */
  readonly onReady: (listener: () => void) => () => void;
  /** Calls `listener` with the present state, and again after each change. Returns a function
   * that stops listening. */
  readonly onSaved: (listener: (saved: AppSaved) => void) => () => void;
  /** Change to the new release and reload. With none waiting it only reloads. */
  readonly apply: () => void;
};

const browser = (): UpdateEnv => ({
  workers: () => navigator.serviceWorker,
  page: document,
  now: Date.now,
  reload: () => {
    location.reload();
  },
  connection: window,
  after: (ms, callback) => {
    const timer = setTimeout(callback, ms);
    return () => {
      clearTimeout(timer);
    };
  },
});

/** Registers the service worker and watches it. Never throws and never rejects. */
export function watchAppUpdates(env: UpdateEnv = browser()): AppUpdates {
  const readyListeners = new Set<() => void>();
  const savedListeners = new Set<(saved: AppSaved) => void>();
  let registration: ServiceWorkerRegistration | null = null;
  let ready = false;
  let saved: AppSaved = 'pending';
  let applying = false;
  let reloading = false;

  const announce = (): void => {
    if (ready) return;
    ready = true;
    for (const listener of readyListeners) listener();
  };
  const report = (next: AppSaved): void => {
    if (saved === next) return;
    saved = next;
    for (const listener of savedListeners) listener(next);
  };
  const reloadOnce = (): void => {
    if (reloading) return;
    reloading = true;
    env.reload();
  };

  const watch = (workers: ServiceWorkerContainer): void => {
    let controlled = workers.controller !== null;
    if (controlled) report('saved');
    workers.addEventListener('controllerchange', () => {
      if (applying) reloadOnce();
      // Another window changed the release: this page still runs the old one, whose files are
      // gone from the cache. The first worker taking charge of a new page is not a change.
      else if (controlled) announce();
      controlled = true;
    });

    let trying = false;
    let failures = 0;
    let stopWaiting = (): void => undefined;
    /** When a new release was last looked for (epoch ms). */
    let checkedAt = 0;

    const failed = (): void => {
      if (!trying) return;
      trying = false;
      failures += 1;
      if (saved !== 'saved') report('failed');
      stopWaiting = env.after(retryDelayMs(failures), attempt);
    };
    const done = (): void => {
      trying = false;
      report('saved');
    };
    /** Follows a worker that is being installed: the first one, or a new release. */
    const follow = (found: ServiceWorkerRegistration): void => {
      const worker = found.installing ?? found.waiting;
      worker?.addEventListener('statechange', () => {
        // It is a new release only when an older one is already active.
        if (worker.state === 'installed' && found.active !== null) announce();
        if (worker.state === 'activated') done();
        if (worker.state === 'redundant' && found.active === null) failed();
      });
    };
    const register = async (): Promise<void> => {
      // 'none': sw.js and the script it imports are always read from the server, so a copy in the
      // HTTP cache (10 minutes on GitHub Pages) cannot hide a release.
      const found = await workers.register('./sw.js', { scope: './', updateViaCache: 'none' });
      checkedAt = env.now(); // registering has just made the browser look
      if (found !== registration)
        found.addEventListener('updatefound', () => {
          follow(found);
        });
      registration = found;
      follow(found);
      if (found.active !== null) {
        done();
        if (found.waiting !== null) announce();
      } else if (found.installing === null && found.waiting === null) {
        failed(); // it was over before the browser answered
      }
    };
    /** Saves the app. Does nothing while that is under way, or once it is done. */
    function attempt(): void {
      if (trying || (registration !== null && saved === 'saved')) return;
      trying = true;
      stopWaiting();
      register().catch(failed); // refused: blocked storage, a dropped request
    }

    /** The connection or the user is back: at once, and then with the short waits again. */
    const returned = (): void => {
      failures = 0;
      attempt();
    };

    attempt();
    env.connection.addEventListener('online', returned);
    onResume(env.page, () => {
      returned();
      if (saved !== 'saved' || env.now() - checkedAt < UPDATE_CHECK_MS) return;
      checkedAt = env.now();
      registration?.update().catch(() => undefined); // no connection: the next check will do
    });
  };

  try {
    const workers = env.workers();
    if (workers === undefined) report('unavailable');
    else watch(workers);
  } catch {
    report('unavailable'); // reading it is not allowed, for example in a frame without storage
  }

  return {
    onReady(listener) {
      readyListeners.add(listener);
      if (ready) listener();
      return () => {
        readyListeners.delete(listener);
      };
    },
    onSaved(listener) {
      savedListeners.add(listener);
      listener(saved);
      return () => {
        savedListeners.delete(listener);
      };
    },
    apply() {
      if (applying) return;
      const next = registration?.waiting ?? null;
      if (next === null) {
        reloadOnce();
        return;
      }
      applying = true;
      next.addEventListener('statechange', () => {
        if (next.state === 'activated') reloadOnce();
      });
      next.postMessage({ type: 'SKIP_WAITING' }); // the generated sw.js listens for this
    },
  };
}
