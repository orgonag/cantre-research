import { useEffect, useLayoutEffect, useReducer, useRef, useState } from 'preact/hooks';
import { CoreInputError } from '@cantre/core';
import type { NetworkView } from '@cantre/core';
import { DataClientError, ensureNetwork } from '@cantre/data-client';
import type {
  AssetDetails,
  InstalledSnapshot,
  LoadedNetwork,
  Manifest,
  RetryDetails,
} from '@cantre/data-client';
import type { AppSaved } from '../logic/appUpdate.js';
import { errorCode } from '../logic/errorCode.js';
import {
  DATA_BASE_URL,
  IDLE,
  cannotLayOut,
  dataClientDeps,
  dataNotice,
  downloadBytes,
  offlineReducer,
  readManifest,
  retryDelayMs,
  runDownload,
  withRecordYears,
} from '../logic/offline.js';
import type { DataNotice, ManifestResult, OfflineDeps, OfflineState } from '../logic/offline.js';
import { askToKeep, asksTheUser, protection } from '../logic/persistence.js';
import type { Protection, StorageKeeper } from '../logic/persistence.js';
import { onResume } from '../logic/visibility.js';

/** The real data client, with the data folder next to the app (see `DATA_BASE_URL`). */
const deps: OfflineDeps = dataClientDeps();

/** Look for newer rail data at most this often while the app stays open: 1 day, in ms. */
const LOOK_EVERY_MS = 86_400_000;

/** The rail data in use. */
export type RailData = {
  readonly net: NetworkView;
  readonly details: AssetDetails;
  readonly snapshotDate: string;
};

export type RailPhase =
  | { readonly kind: 'loading' }
  | { readonly kind: 'ready'; readonly data: RailData }
  /** The user removed the data from this device. */
  | { readonly kind: 'removed' }
  /** No usable copy on this device, and none could be downloaded. */
  | { readonly kind: 'unavailable'; readonly code: string };

export type Rail = {
  readonly phase: RailPhase;
  /** The data in use, or null while there is none. */
  readonly data: RailData | null;
  /** The asset details: still on their way, in use, or failed (then nothing has been saved). */
  readonly details: 'pending' | 'ready' | 'failed';
  /** What to say about the data on the main screen, or null. Always set while there is none. */
  readonly notice: DataNotice | null;
  /** Whole percent received of the two files, or null before the first byte. */
  readonly percent: number | null;
  /** The copy saved on this device that is in use, or null. */
  readonly installed: InstalledSnapshot | null;
  /** Why a saved copy could not be used, when one was found. */
  readonly rejected: string | null;
  /** What the server offers; null while it is being asked. */
  readonly remote: ManifestResult | null;
  /** A download started in Data and sources while other data is in use. */
  readonly transfer: OfflineState;
  /** A download that the user asked for has ended well since the sheet was opened. */
  readonly done: boolean;
  readonly removal: 'idle' | 'removing' | 'failed';
  readonly kept: Protection;
  /** A transfer or a removal is running. It can outlive its sheet. */
  readonly busy: boolean;
  /** Ask the server what it offers. */
  readonly check: () => void;
  /** Get the data, or what is missing of it, or the newer build. */
  readonly download: () => void;
  readonly remove: () => void;
  /** Ask the browser to keep the saved copy. */
  readonly keep: () => Promise<Protection>;
  /** Put the notice off for this visit. */
  readonly dismiss: () => void;
};

/** True for the failures that have a message (the rest go to the error boundary). */
const isShown = (error: unknown): boolean =>
  error instanceof DataClientError || error instanceof CoreInputError;

/** `navigator.storage` is missing on an insecure page and in older browsers. */
const keeper = (): StorageKeeper | undefined =>
  (navigator as { readonly storage?: StorageKeeper }).storage;

/**
 * The life of the rail data in the app: loading the saved copy or the hosted one, getting the
 * asset details later when they fail, noticing newer data, updating and removing.
 *
 * What it does by itself is small and never costs the user a large download they did not ask
 * for. The first download starts when the app opens, and again when the connection returns after
 * a failure. Missing asset details (about a tenth of the data) are asked for again on a timer,
 * because nothing is saved for offline use until they arrive. Newer data is only announced: the
 * manifest, a small file that is the same for everyone, is read at most once a day.
 */
export function useRailData(options: {
  /** Take this network into use, before it is shown; null: the user removed the data. */
  readonly onNetwork: (loaded: LoadedNetwork | null) => void;
  /** An unexpected failure, for the error boundary. */
  readonly onError: (error: unknown) => void;
  /** Data and sources is open. */
  readonly sheetOpen: boolean;
  readonly appSaved: AppSaved;
}): Rail {
  const on = useRef(options);
  on.current = options;
  const { sheetOpen, appSaved } = options;

  const [attempt, setAttempt] = useState(0);
  const [phase, setPhase] = useState<RailPhase>({ kind: 'loading' });
  const [details, setDetails] = useState<Rail['details']>('pending');
  /** Failed attempts at the asset details in a row, since the last return. */
  const [failures, setFailures] = useState(0);
  const detailsRetry = useRef<RetryDetails | null>(null);
  /** The last attempt at the asset details: its end, however it ends, and how to break it off. */
  const detailsRun = useRef({ ended: Promise.resolve(), stop: (): void => undefined });
  /** The user has asked for the details. So the next attempt may also load the newer build that
   * has replaced this one, a whole download. */
  const asked = useRef(false);
  const [percent, setPercent] = useState<number | null>(null);
  const [installed, setInstalled] = useState<InstalledSnapshot | null>(null);
  const [rejected, setRejected] = useState<string | null>(null);
  const [remote, setRemote] = useState<ManifestResult | null>(null);
  const [latest, setLatest] = useState<Manifest | null>(null);
  /** When the server was last asked for its newest build (epoch ms). */
  const lookedAt = useRef(0);
  const [transfer, report] = useReducer(offlineReducer, IDLE);
  const [done, setDone] = useState(false);
  const [removal, setRemoval] = useState<Rail['removal']>('idle');
  const [kept, setKept] = useState<Protection>('unknown');
  const [putOff, setPutOff] = useState<readonly string[]>([]);
  const data = phase.kind === 'ready' ? phase.data : null;
  const busy =
    transfer.kind === 'downloading' || transfer.kind === 'verifying' || removal === 'removing';

  const take = (loaded: LoadedNetwork, complete: boolean): void => {
    on.current.onNetwork(loaded);
    const { net, snapshotDate } = loaded;
    setPhase({ kind: 'ready', data: { net, details: loaded.details, snapshotDate } });
    setRemoval('idle');
    if (!complete) return;
    detailsRetry.current = null; // frees the compressed snapshot it holds
    asked.current = false;
    setDetails('ready');
    setFailures(0);
    setDone(true);
    setInstalled(loaded.installed);
    if (loaded.installed === null) return;
    setRejected(null);
    // Firefox asks the user, so there only the button in Data and sources asks.
    void (asksTheUser(navigator.userAgent) ? protection : askToKeep)(keeper()).then(setKept);
  };

  // A phone that moves from Wi-Fi to mobile data breaks off the running download, often after it
  // has announced the new connection. What fails after such an announcement is worth another try.
  const cameBack = useRef(false);
  useEffect(() => {
    const note = (): void => {
      cameBack.current = true;
    };
    window.addEventListener('online', note);
    return () => {
      window.removeEventListener('online', note);
    };
  }, []);

  // A verified snapshot is enough to search and follow. Its network stays in use even when the
  // asset details fail. A partial installation is never saved.
  useEffect(() => {
    let cancelled = false;
    cameBack.current = false;
    setPhase({ kind: 'loading' });
    setDetails('pending');
    detailsRetry.current = null;
    asked.current = false;
    setPercent(null);
    setRejected(null);
    const load = async (): Promise<LoadedNetwork> => {
      // Say so before the large download. Data that is saved already stays in use.
      if (cannotLayOut() && (await deps.installedSnapshot().catch(() => null)) === null) {
        throw new DataClientError('UNSUPPORTED_BROWSER', 'this browser cannot lay out the app');
      }
      return ensureNetwork(DATA_BASE_URL, undefined, {
        onStoredRejected: (code) => {
          if (!cancelled) setRejected(code);
        },
        onTracks: (tracks) => {
          if (cancelled) return;
          lookedAt.current = Date.now(); // this build has just been read from the server
          take(tracks, false);
        },
        onProgress: ({ receivedBytes, totalBytes }) => {
          // Whole percent changes only, so the screen is not redrawn for every chunk.
          if (!cancelled && totalBytes > 0)
            setPercent(Math.floor((100 * receivedBytes) / totalBytes));
        },
        onDetailsFailed: (retry) => {
          if (!cancelled) detailsRetry.current = retry;
        },
      });
    };
    load().then(
      (loaded) => {
        if (!cancelled) take(loaded, true);
      },
      (error: unknown) => {
        if (cancelled) return;
        if (detailsRetry.current !== null) {
          setDetails('failed');
          setFailures(1);
        } else if (isShown(error)) setPhase({ kind: 'unavailable', code: errorCode(error) });
        else on.current.onError(error);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  const loadDetails = (): void => {
    const retry = detailsRetry.current;
    if (retry === null) return; // an attempt is on its way
    detailsRetry.current = null;
    cameBack.current = false;
    const orNewer = asked.current;
    const breaker = new AbortController();
    const ended = retry(orNewer, breaker.signal).then(
      (loaded) => {
        take(loaded, true);
      },
      () => {
        // A newer build that replaced this one on the server has left its own retry.
        detailsRetry.current ??= retry;
        // The user still waits when the tap came during an attempt of the app itself, or when a
        // change of connection has broken the attempt off. So go on with another one.
        if (asked.current && (!orNewer || cameBack.current)) {
          loadDetails();
          return;
        }
        asked.current = false;
        setDetails('failed');
        setFailures((n) => n + 1);
      },
    );
    const stop = (): void => {
      breaker.abort();
    };
    detailsRun.current = { ended, stop };
  };
  // Until the details arrive nothing is saved, and the next start without a connection would
  // find no data. So keep trying, without changing what the screen says while doing so.
  // A layout effect listens from the moment the failure is on the screen. A plain effect waits
  // for the next frame, and a connection that returns within it would go unnoticed.
  useLayoutEffect(() => {
    if (details !== 'failed' || removal === 'removing') return undefined;
    const again = (): void => {
      if (navigator.onLine) loadDetails();
    };
    /** The connection or the user is back: at once, and then with the short waits again. */
    const returned = (): void => {
      setFailures(0);
      again();
    };
    if (cameBack.current) returned();
    const timer = setTimeout(again, retryDelayMs(failures));
    window.addEventListener('online', returned);
    const stopResume = onResume(document, returned);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('online', returned);
      stopResume();
    };
  }, [details, failures, removal]);

  // The whole download is too large to repeat on a timer. The return of the connection is the
  // one sign that it can work now. A layout effect for the same reason as above.
  const disconnected = phase.kind === 'unavailable' && phase.code === 'FETCH_FAILED';
  useLayoutEffect(() => {
    if (!disconnected) return undefined;
    const again = (): void => {
      setAttempt((n) => n + 1);
    };
    if (cameBack.current) again();
    window.addEventListener('online', again);
    return () => {
      window.removeEventListener('online', again);
    };
  }, [disconnected]);

  const heard = (answer: ManifestResult): void => {
    if (answer.kind !== 'manifest') return;
    lookedAt.current = Date.now();
    setLatest(answer.manifest);
  };
  const check = (): void => {
    setRemote(null);
    void readManifest(deps).then((answer) => {
      setRemote(answer);
      heard(answer);
    });
  };
  // The size of the download, and whether there is a newer build.
  useEffect(() => {
    if (sheetOpen || phase.kind === 'removed') check();
  }, [sheetOpen, phase.kind === 'removed']);

  // Without this a phone that opens the saved copy every day would never learn about a
  // correction. It asks when the app has a saved copy in use, then once a day at most.
  const saved = installed !== null;
  useEffect(() => {
    if (!saved) return undefined;
    const look = (): void => {
      if (navigator.onLine && Date.now() - lookedAt.current >= LOOK_EVERY_MS) {
        void readManifest(deps).then(heard); // a failure is not worth a message here
      }
    };
    look();
    window.addEventListener('online', look);
    const stopResume = onResume(document, look);
    return () => {
      window.removeEventListener('online', look);
      stopResume();
    };
  }, [saved]);

  useEffect(() => {
    if (!sheetOpen) return undefined;
    // Another window can have removed the copy, or the browser can have taken the space back.
    if (installed !== null) {
      deps.installedSnapshot().then(
        (found) => {
          if (found === null) setInstalled((now) => (now === installed ? null : now));
        },
        () => undefined,
      );
    }
    setDone(false);
    // On closing, not on opening: a transfer can fail while the sheet is closed.
    return () => {
      report({ type: 'reset' });
    };
  }, [sheetOpen]);

  const download = (): void => {
    if (busy) return;
    if (data === null) {
      setAttempt((n) => n + 1); // the start-up path: it also works when nothing can be saved
      return;
    }
    if (details !== 'ready') {
      asked.current = true;
      setDetails('pending');
      loadDetails();
      return;
    }
    if (remote?.kind !== 'manifest') return;
    const run = async (): Promise<void> => {
      let { manifest } = remote;
      if (transfer.kind === 'error') {
        // A release removes the files of the build before it, so after a failure ask again
        // what the server has.
        report({ type: 'start', totalBytes: downloadBytes(manifest) });
        const answer = await readManifest(deps);
        if (answer.kind === 'error') {
          report({ type: 'fail', code: answer.code });
          return;
        }
        setRemote(answer);
        heard(answer);
        ({ manifest } = answer);
      }
      const loaded = await runDownload(deps, manifest, report);
      if (loaded !== null) take(loaded, true);
    };
    run().catch((error: unknown) => {
      on.current.onError(error);
    });
  };

  const remove = (): void => {
    if (busy) return;
    setRemoval('removing');
    // An attempt at the asset details that succeeds saves the data. So a running one ends first,
    // and no other follows it.
    asked.current = false;
    detailsRun.current.stop();
    const removed = detailsRun.current.ended.then(() => deps.removeSnapshot());
    removed.then(
      () => {
        on.current.onNetwork(null);
        detailsRetry.current = null;
        setDetails('pending');
        setFailures(0);
        setRemoval('idle');
        setInstalled(null);
        setRejected(null);
        setRemote(null);
        setLatest(null);
        setKept('unknown');
        setPhase({ kind: 'removed' });
      },
      () => {
        setRemoval('failed'); // the network in use and a route lock stay
      },
    );
  };

  const keep = async (): Promise<Protection> => {
    const answer = await askToKeep(keeper());
    setKept(answer);
    return answer;
  };

  const notice = dataNotice({
    phase: phase.kind,
    code: phase.kind === 'unavailable' ? phase.code : null,
    rejected,
    details,
    installed,
    latest,
    app: appSaved,
    putOff,
  });

  return {
    phase,
    data,
    details,
    notice,
    percent,
    installed: withRecordYears(installed, latest),
    rejected,
    remote,
    transfer,
    done,
    removal,
    kept,
    busy,
    check,
    download,
    remove,
    keep,
    dismiss: () => {
      if (notice?.kind !== 'newer' && notice?.kind !== 'notSaved') return;
      const { topic } = notice;
      setPutOff((topics) => [...topics, topic]);
    },
  };
}
