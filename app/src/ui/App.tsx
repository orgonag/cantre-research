import { useEffect, useMemo, useReducer, useRef, useState } from 'preact/hooks';
import { CoreInputError } from '@cantre/core';
import type { Fix, Lock, NetworkAsset, NetworkView, Result } from '@cantre/core';
import { DataClientError, ensureNetwork } from '@cantre/data-client';
import type { AssetDetails, InstalledSnapshot, LoadedNetwork } from '@cantre/data-client';
import { getLang, setLang, t } from '../i18n/index.js';
import { errorCode, isFatalUncaught } from '../logic/errorCode.js';
import { watchFixes } from '../logic/geolocation.js';
import type { GeoLike } from '../logic/geolocation.js';
import { lockFlagIn } from '../logic/lockFlag.js';
import {
  IDLE,
  DATA_BASE_URL,
  dataClientDeps,
  errorMessageKey,
  offlineReducer,
  readManifest,
  runDownload,
} from '../logic/offline.js';
import type { ManifestResult, OfflineDeps } from '../logic/offline.js';
import { directionTracker, present } from '../logic/present.js';
import type { CardModel } from '../logic/present.js';
import { mainlines, autoCandidate, referenceLabels, trackDistance } from '../logic/mainlines.js';
import { MainlineChooser } from './MainlineChooser.js';
import { activeCompany, companiesOf, companyIndex, companyLabel } from '../logic/companies.js';
import { CompanyLayers } from './CompanyLayers.js';
import { CompanyLabel } from './CompanyLabel.js';
import { createSession } from '../logic/session.js';
import type { Session } from '../logic/session.js';
import { updateSettings } from '../logic/settings.js';
import type { Settings as SettingsValue } from '../logic/settings.js';
import { onResume } from '../logic/visibility.js';
import { Icon } from './Icon.js';
import { MapPreview } from './MapPreview.js';
import type { MapDestination } from '../logic/find.js';
import { About } from './About.js';
import { VisibleAssets } from './VisibleAssets.js';
import { ASSET_KINDS, DEFAULT_ASSET_KINDS } from '../logic/visibleAssets.js';
import { FindLocation } from './FindLocation.js';
import { Sheet } from './Sheet.js';
import { WakeButton } from './WakeButton.js';
import { BasemapSwitch } from './BasemapSwitch.js';
import { LiveRegion } from './LiveRegion.js';
import { MapView } from './MapView.js';
import type { YouFix } from './MapView.js';
import { OfflineData } from './OfflineData.js';
import { RouteChooser } from './RouteChooser.js';
import { Settings } from './Settings.js';
import { StatusCard } from './StatusCard.js';

/** The card is recomputed from the clock this often (ms). */
const TICK_MS = 1000;
const EMPTY_NETWORK: NetworkView = {
  datasetVersion: '',
  coverage: [],
  chains: [],
  segments: [],
  intervals: [],
  diamonds: [],
  assets: [],
};

/** The real data client, with the data folder next to the app (see `DATA_BASE_URL`). */
const DEFAULT_DEPS: OfflineDeps = dataClientDeps();

type Loaded = {
  readonly session: Session;
  readonly net: NetworkView;
  readonly details: AssetDetails;
  readonly snapshotDate: string;
};

type Phase =
  | { readonly kind: 'loading' }
  | { readonly kind: 'ready'; readonly data: Loaded }
  /** The user removed the cached data; the HUD offers Retry. */
  | { readonly kind: 'firstRun' }
  /** Something is installed but cannot be used (damaged or unreadable): remove it and start again. */
  | { readonly kind: 'unavailable'; readonly code: string };

type Screen =
  | 'main'
  | 'menu'
  | 'route'
  | 'find'
  | 'assets'
  | 'details'
  | 'layers'
  | 'offline'
  | 'settings'
  | 'about';

type View = {
  readonly model: CardModel;
  readonly direction: 'up' | 'down' | null;
  readonly result: Result;
  readonly speedMps: number | null;
  readonly conflict: boolean;
  readonly nowMs: number;
  /** The last accepted fix for the "you" marker; null when none, or when it is historical. */
  readonly fix: YouFix | null;
};

/**
 * The fix for the "you" marker: the session's last accepted fix, hidden once it is historical
 * (STALE), so an old fix is never drawn as the current position.
 */
function youFixOf(fix: Fix | null, status: string): YouFix | null {
  return fix === null || ['STALE', 'NO_PERMISSION', 'NO_FIX'].includes(status)
    ? null
    : { lat: fix.lat, lon: fix.lon, accuracyM: fix.accuracyM };
}

/** True for the errors a failed load can show as a message (the rest go to the error boundary). */
function isShownLoadError(error: unknown): boolean {
  return error instanceof DataClientError || error instanceof CoreInputError;
}

/**
 * The map-first app. It automatically loads verified rail data alongside the
 * geolocation watch, and re-renders the status card on each fix and once a second from
 * `session.result(Date.now())`. The app is the only place the clock is read.
 *
 * Without a usable cache it fetches the hosted snapshot. Data, Settings and About are
 * sheets reached from the menu; the matcher session and the geolocation watch keep running
 * underneath them.
 *
 * One settings object is held here and saved whole on every change (`updateSettings` merges into
 * the latest, never into a copy captured earlier). The active language is switched during render,
 * so every string on every screen follows the setting at once.
 *
 * Errors that happen outside rendering (a rejected promise, an uncaught event handler error)
 * are turned into a render-time throw, so the error boundary around the app shows them too.
 */
export function App(props: {
  readonly settings: SettingsValue;
  readonly lockClearedOnReload: boolean;
  /** Test seam: how the network is loaded at start-up. Defaults to the data client. */
  readonly load?: OfflineDeps['loadNetwork'];
  /** Test seam: the device geolocation. Defaults to `navigator.geolocation`. */
  readonly geo?: GeoLike | null;
  /** Test seam: the data client. Defaults to the real one. */
  readonly offline?: OfflineDeps;
}) {
  const { lockClearedOnReload, load, geo } = props;
  const deps = props.offline ?? DEFAULT_DEPS;

  const [online, setOnline] = useState(navigator.onLine);
  useEffect(() => {
    const update = () => {
      setOnline(navigator.onLine);
    };
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => {
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
    };
  }, []);
  const [settings, setSettings] = useState(props.settings);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  // Switch the language before anything below renders, so all text follows it immediately.
  if (getLang() !== settings.lang) {
    setLang(settings.lang);
  }
  useEffect(() => {
    document.documentElement.lang = settings.lang;
  }, [settings.lang]);

  const [asyncError, setAsyncError] = useState<unknown>(null);
  const [phase, setPhase] = useState<Phase>({ kind: 'loading' });
  const [view, setView] = useState<View | null>(null);
  const tracker = useRef(directionTracker());
  const tickRef = useRef<(() => void) | null>(null);
  const kinds = settings.assetKinds ?? DEFAULT_ASSET_KINDS;
  const [assets, setAssets] = useState<readonly NetworkAsset[]>([]);
  const [selectedAsset, setSelectedAsset] = useState<string | null>(null);
  const [following, setFollowing] = useState(true);
  const [recenter, setRecenter] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const [gpsAttempt, setGpsAttempt] = useState(0);
  const [removal, setRemoval] = useState<'idle' | 'removing' | 'failed'>('idle');
  // A tiny empty-network session validates and retains only the latest fix during loading.
  const [liveSession] = useState(() => createSession(EMPTY_NETWORK, '', lockFlagIn()));
  const [destination, setDestination] = useState<MapDestination | null>(null);
  const [review, setReview] = useState<{ target: MapDestination; text: string | undefined } | null>(
    null,
  );
  const [mapFailed, setMapFailed] = useState(false);
  const [tapOpen, setTapOpen] = useState(false);
  const [earlyFix, setEarlyFix] = useState<YouFix | null>(null);
  const [percent, setPercent] = useState<number | null>(null);
  const [detailsState, setDetailsState] = useState<'pending' | 'ready' | 'failed'>('pending');
  const detailsRetry = useRef<(() => Promise<LoadedNetwork>) | null>(null);
  const sheetOpener = useRef<HTMLElement | null>(null);
  const [screen, setScreen] = useState<Screen>('main');
  const [offline, dispatchOffline] = useReducer(offlineReducer, IDLE);
  const [manifest, setManifest] = useState<ManifestResult | null>(null);
  const [installed, setInstalled] = useState<InstalledSnapshot | null>(null);
  const [reloadNotice, setReloadNotice] = useState(lockClearedOnReload);
  const [updateNotice, setUpdateNotice] = useState(false);

  /** Runs async work from an event handler; an unexpected failure goes to the error boundary. */
  const guard = (work: Promise<unknown>): void => {
    work.catch((error: unknown) => {
      setAsyncError(error);
    });
  };

  useEffect(() => {
    const onFailure = (event: ErrorEvent | PromiseRejectionEvent): void => {
      const value: unknown = 'reason' in event ? event.reason : event.error;
      if (!isFatalUncaught(value)) {
        // No value, so no code: a typed non-fatal note in the local console only (nothing is
        // sent anywhere), and the app keeps running.
        console.warn(`cantre: NON_FATAL_UNCAUGHT (${event.type} with no value)`);
        return;
      }
      setAsyncError(value);
    };
    window.addEventListener('error', onFailure);
    window.addEventListener('unhandledrejection', onFailure);
    return () => {
      window.removeEventListener('error', onFailure);
      window.removeEventListener('unhandledrejection', onFailure);
    };
  }, []);

  // Startup, repair and updates must all use the same session as the GPS callback.
  // Re-evaluate the actual fix (including its original timestamp) on the new network.
  // A prior result, direction or route lock cannot be transferred to different data.
  const switchNetwork = (net: NetworkView, datasetVersion: string): void => {
    const { lastFix, permission, result } = liveSession.state;
    if (liveSession.state.datasetVersion !== datasetVersion) {
      tickRef.current = null;
      tracker.current = directionTracker();
      setDestination(null);
      setReview(null);
      setView(null);
      liveSession.replaceNetwork(net, datasetVersion);
      if (permission === 'denied') liveSession.dispatch({ type: 'permission', state: 'denied' });
      else if (lastFix !== null) liveSession.dispatch({ type: 'fix', fix: lastFix });
      else if (result.reasons.includes('LOCATION_UNAVAILABLE'))
        liveSession.dispatch({ type: 'locationError', code: 'UNAVAILABLE' });
    }
  };
  const activate = (loaded: LoadedNetwork, complete = true): void => {
    if (complete) {
      detailsRetry.current = null;
      setDetailsState('ready');
    }
    setEarlyFix(null);
    const { net, datasetVersion, details, snapshotDate } = loaded;
    switchNetwork(net, datasetVersion);
    setRemoval('idle');
    setUpdateNotice(liveSession.state.lockClearedByUpdate);
    setInstalled(loaded.installed);
    setPhase({ kind: 'ready', data: { session: liveSession, net, details, snapshotDate } });
  };

  // A verified snapshot is enough to search and follow. Keep its immutable network
  // active even when supplementary records fail. Never cache a partial installation.
  useEffect(() => {
    let cancelled = false;
    setPhase({ kind: 'loading' });
    setDetailsState('pending');
    detailsRetry.current = null;
    setPercent(null);
    const startup = load
      ? load()
      : ensureNetwork(DATA_BASE_URL, undefined, {
          onTracks: (tracks) => {
            if (!cancelled) activate(tracks, false);
          },
          onProgress: ({ receivedBytes, totalBytes }) => {
            // Throttle rerenders to whole percent changes across both compressed files.
            if (!cancelled && totalBytes > 0)
              setPercent(Math.floor((100 * receivedBytes) / totalBytes));
          },
          onDetailsFailed: (retry) => {
            if (!cancelled) detailsRetry.current = retry;
          },
        });
    void startup
      .then((loaded) => {
        if (!cancelled) activate(loaded);
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        if (detailsRetry.current) setDetailsState('failed');
        else if (isShownLoadError(error)) setPhase({ kind: 'unavailable', code: errorCode(error) });
        else setAsyncError(error);
      });
    return () => {
      cancelled = true;
    };
  }, [load, attempt]);
  const retryDetails = () => {
    const retry = detailsRetry.current;
    if (!retry) return;
    detailsRetry.current = null;
    setDetailsState('pending');
    void retry()
      .then((loaded) => {
        activate(loaded);
      })
      .catch(() => {
        detailsRetry.current = retry;
        setDetailsState('failed');
      });
  };

  // The manifest: needed for the first-run button's size, and for the Offline data screen's
  // "Update data". It is the same small file for everyone; it carries no position.
  const checkManifest = (): void => {
    setManifest(null);
    guard(
      readManifest(deps).then((result) => {
        setManifest(result);
      }),
    );
  };
  useEffect(() => {
    if (phase.kind === 'firstRun' || screen === 'offline') {
      checkManifest();
    }
    // `checkManifest` only reads `deps`; it is re-run when the screen or first-run state changes.
  }, [phase.kind === 'firstRun', screen === 'offline']);

  // Leaving a screen forgets a finished or failed download, so an old error does not linger.
  useEffect(() => {
    dispatchOffline({ type: 'reset' });
  }, [screen]);

  const data = phase.kind === 'ready' ? phase.data : null;
  const availableKinds = useMemo(() => {
    const present = new Set(data?.net.assets.map((asset) => asset.kind));
    return ASSET_KINDS.filter((kind) => present.has(kind));
  }, [data?.net]);

  // Keep one watch across sheets and dataset changes. An explicit GPS retry cleans
  // up a blocked or stalled watch before starting a fresh one. Never wait for the
  // next clock tick to paint a fix or hide a revoked location.
  useEffect(
    () =>
      watchFixes(
        geo,
        Date.now,
        (event) => {
          const nowMs = Date.now();
          // A new fix can beat the first timer after a suspended tab resumes.
          // Don't infer a direction from positions on opposite sides of a stale gap.
          if (event.type === 'fix' && liveSession.result(nowMs).status === 'STALE') {
            tracker.current = directionTracker();
          }
          if (liveSession.dispatch(event, nowMs) === null) tickRef.current?.();
        },
        undefined,
        liveSession.state.permission,
      ),
    [geo, gpsAttempt, liveSession],
  );

  // Recompute the card from the clock: once a second, and when the page becomes visible again,
  // so a long-backgrounded page shows STALE (historical), never an old fix as current. A change
  // of settings re-ticks at once (below) without restarting the geolocation watch.
  useEffect(() => {
    const tick = (): void => {
      const nowMs = Date.now();
      const result = liveSession.result(nowMs);
      if (!data) {
        // GPS readiness and railway-data readiness are independent. Use the
        // same stale and permission checks even during a slow first download.
        setEarlyFix(youFixOf(liveSession.state.lastFix, result.status));
        return;
      }
      const { session, net, snapshotDate } = data;
      const dir = tracker.current.update(result);
      const current = settingsRef.current;
      setView({
        direction:
          dir === null || result.milepost?.kind !== 'calibrated'
            ? null
            : (result.milepost.upper.mp - result.milepost.lower.mp) *
                  (result.milepost.upper.s - result.milepost.lower.s) >
                  0 ===
                (dir === 'up')
              ? 'up'
              : 'down',
        result,
        speedMps:
          youFixOf(session.state.lastFix, result.status) === null
            ? null
            : (session.state.lastFix?.speedMps ?? null),
        model: present(result, net, current, { snapshotDate }),
        conflict: result.status === 'LOCK_CONFLICT',
        nowMs,
        fix: youFixOf(session.state.lastFix, result.status),
      });
    };
    tickRef.current = tick;
    tick();
    const timer = setInterval(tick, TICK_MS);
    const stopResume = onResume(document, tick);
    return () => {
      tickRef.current = null;
      clearInterval(timer);
      stopResume();
    };
  }, [data?.net, liveSession]);
  useEffect(() => {
    tickRef.current?.();
  }, [settings]);

  if (asyncError !== null) {
    throw asyncError instanceof Error ? asyncError : new Error('unexpected failure');
  }

  const choose = (lock: Lock): void => {
    // The user's explicit choice locks the route. The matcher never switches on its own.
    data?.session.lock(lock);
    tickRef.current?.();
    if (screen === 'route') setScreen('main');
  };
  const unlock = (): void => {
    data?.session.unlock();
    tickRef.current?.();
  };
  const changeSettings = (change: Partial<SettingsValue>): void => {
    // Merge into the LATEST settings and save the whole object (not a copy from an old render).
    const next = updateSettings(settingsRef.current, change);
    settingsRef.current = next;
    setSettings(next);
  };
  const showOnMap = (found: MapDestination | null): void => {
    setDestination(found);
    setReview(null);
    setSelectedAsset(null);
    setFollowing(false);
    setScreen('main');
  };

  // First run or update: download, verify, then use the new network. A failure leaves the
  // current network and session untouched (Review Focus 4). An update to a new dataset version
  // keeps the session but clears any route lock, and says so (Review Focus 5, D6).
  // A transfer can outlive its sheet. Never launch a competing cache write
  // or removal after the user closes (or reopens) the panel.
  const transferBusy =
    offline.kind === 'downloading' || offline.kind === 'verifying' || removal === 'removing';
  const download = (): void => {
    if (manifest?.kind !== 'manifest' || transferBusy) {
      return;
    }
    guard(
      runDownload(deps, manifest.manifest, dispatchOffline).then((loaded) => {
        if (loaded === null) {
          return;
        }
        activate(loaded);
      }),
    );
  };

  // Remove data: delete the cached snapshot and return to first run.
  const remove = (): void => {
    if (transferBusy) return;
    guard(
      (async () => {
        setRemoval('removing');
        try {
          await deps.removeSnapshot();
        } catch {
          // A failed deletion leaves the running network and route lock usable.
          setRemoval('failed');
          return;
        }
        setRemoval('idle');
        switchNetwork(EMPTY_NETWORK, '');
        liveSession.dismissNotice();
        setInstalled(null);
        setView(null);
        setDestination(null);
        setUpdateNotice(false);
        setManifest(null);
        setPhase({ kind: 'firstRun' });
        setScreen('main');
      })(),
    );
  };

  const menu = (target: Screen, label: string) => (
    <button
      type="button"
      onClick={() => {
        if (target === 'find') setReview(null);
        if (target === 'assets') setSelectedAsset(null);
        setScreen(target);
      }}
    >
      {label}
    </button>
  );
  const model = view?.model;
  const companies = companyIndex(data?.net ?? EMPTY_NETWORK).choices;
  const company = activeCompany(data?.net ?? EMPTY_NETWORK, settings.company);
  const filteredCompany = companies.find((c) => c.id === company);
  const result = view?.result;
  const fix = data ? (view?.fix ?? null) : earlyFix;
  const live = fix !== null;
  const preferred = autoCandidate(result);
  const mainlineSearch = useMemo(
    () =>
      data && view?.fix ? mainlines(data.net, view.fix, result?.lock ?? null, preferred) : null,
    [data?.net, view?.fix?.lat, view?.fix?.lon, view?.fix?.accuracyM, result?.lock, preferred],
  );
  const reference = referenceLabels(mainlineSearch, result, settings.units);
  const nearest = mainlineSearch?.selected ?? null;
  const nearestMp = nearest?.milepost?.kind === 'calibrated' ? nearest.milepost.mp : null;
  const numeric = nearestMp;
  // Strict-matcher direction belongs only to the same chain, never a different projected mainline.
  const mainlineDirection =
    nearest &&
    result?.chosen?.chainId &&
    result.chosen.chainId === nearest.candidate.chainId &&
    result.chosen.s === nearest.candidate.s
      ? view?.direction
      : null;
  const number = (n: number, digits = 0) =>
    new Intl.NumberFormat(settings.lang, {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    }).format(n);
  // 1 international foot = 0.3048 m; 1 international mile = 1609.344 m.
  const speed = view?.speedMps;
  const speedText =
    speed === null || speed === undefined || speed < 0
      ? '—'
      : number(speed * (settings.units === 'mi' ? 3600 / 1609.344 : 3.6));
  const accuracyText = live ? number(fix.accuracyM / (settings.units === 'mi' ? 0.3048 : 1)) : '—';

  const tappedAsset = useMemo(
    () =>
      selectedAsset === null
        ? undefined
        : data?.net.assets.find((asset) => asset.id === selectedAsset),
    [data?.net, selectedAsset],
  );
  const inspecting = tapOpen || (screen === 'assets' && !!tappedAsset);
  const gpsLabel =
    result?.status === 'STALE'
      ? 'hud.gpsStale'
      : result?.status === 'NO_PERMISSION'
        ? 'hud.gpsBlocked'
        : result?.reasons.includes('LOCATION_UNAVAILABLE')
          ? 'hud.gpsFailed'
          : 'hud.locating';
  const retryGps = () => {
    setGpsAttempt((n) => n + 1);
  };
  const openSearch = () => {
    setReview(null);
    setScreen('find');
  };
  const detailNotice =
    data &&
    detailsState !== 'ready' &&
    (detailsState === 'pending' ? (
      <p role="status">
        {t('hud.partial')} {percent !== null && String(percent) + '%'}
      </p>
    ) : (
      <button type="button" onClick={retryDetails}>
        {t('hud.degraded')}
      </button>
    ));
  const distance = nearest
    ? t('hud.trackDistance', trackDistance(nearest.candidate.residualM, settings.units))
    : '';
  const routeName =
    nearest?.candidate.subdivisionName ?? (result?.lock ? model?.lockText : null) ?? t('hud.route');
  const summary = nearest
    ? t('hud.detailSummary', {
        route: routeName,
        milepost:
          numeric === null ? t('hud.noTrackMp') : t('card.mp', { value: number(numeric, 3) }),
        distance,
      })
    : '';

  const title =
    screen === 'settings'
      ? t('nav.settings')
      : screen === 'about'
        ? t('nav.about')
        : screen === 'offline'
          ? t('hud.data')
          : screen === 'route'
            ? t('hud.route')
            : screen === 'find'
              ? t('find.heading')
              : screen === 'assets'
                ? tappedAsset
                  ? (tappedAsset.name ?? t(`asset.kind.${tappedAsset.kind}`))
                  : t('hud.assets')
                : screen === 'details'
                  ? t('hud.details')
                  : screen === 'layers'
                    ? t('hud.layers')
                    : t('hud.menu');
  return (
    <main
      class={`rail-app ${following ? 'is-following' : 'is-exploring'} ${inspecting ? 'is-inspecting' : ''} ${destination ? 'has-destination' : ''}`}
      onClickCapture={(event) => {
        // Safari does not focus buttons on pointer click. Remember the actual opener
        // so closing a modal restores focus consistently for mouse, touch and keyboard.
        if (screen === 'main' && event.target instanceof Element) {
          sheetOpener.current = event.target.closest('button');
          // Native dialog dismissal can restore the previously focused element
          // after our own close handler. Keep both focus targets identical.
          sheetOpener.current?.focus({ preventScroll: true });
        }
      }}
    >
      <h1 class="visually-hidden">{t('app.title')}</h1>
      <MapView
        net={data?.net ?? EMPTY_NETWORK}
        fix={fix}
        destination={destination}
        onMapFailed={setMapFailed}
        onInspect={setTapOpen}
        basemap={settings.basemap}
        kinds={kinds}
        company={company}
        onAssets={setAssets}
        onAssetTap={(id) => {
          setFollowing(false);
          setSelectedAsset(id);
          setScreen('assets');
        }}
        selectedAsset={screen === 'assets' ? selectedAsset : null}
        onMapTap={() => {
          setSelectedAsset(null);
          setScreen('main');
        }}
        following={following}
        onExplore={() => {
          setFollowing(false);
        }}
        recenter={recenter}
      />
      <div class="map-tools">
        <div class="search-bar">
          <button
            class="menu-button"
            type="button"
            aria-label={t('hud.menu')}
            onClick={() => {
              setScreen('menu');
            }}
          >
            <Icon name="menu" />
          </button>
          <button class="quick-find" type="button" disabled={!data} onClick={openSearch}>
            <Icon name="search" />
            {t('lookup.find')}
          </button>
        </div>
        <button
          type="button"
          class="layer-button"
          aria-label={t('hud.layers') + ' ▴'}
          title={t('hud.layers')}
          aria-describedby={filteredCompany ? 'map-company-filter' : undefined}
          onClick={() => {
            setScreen('layers');
          }}
        >
          <Icon name="layers" />
          {filteredCompany && (
            <span id="map-company-filter" class="hud-filter-label">
              {companyLabel(filteredCompany)}
            </span>
          )}
        </button>
      </div>
      <div class="hud-dock">
        <div class="hud-controls">
          <WakeButton />
          {!settings.basemap && (
            <button
              class="hud-basemap"
              aria-label={t('hud.background')}
              title={t('hud.background')}
              type="button"
              onClick={() => {
                setScreen('layers');
              }}
            >
              <Icon name="map" />
              <span>{t('hud.background')}</span>
            </button>
          )}
          <button
            type="button"
            class="hud-recenter"
            aria-label={t('hud.recenter')}
            aria-pressed={following}
            disabled={!live || mapFailed}
            onClick={() => {
              setScreen('main');
              setSelectedAsset(null);
              setDestination(null);
              setReview(null);
              setFollowing(true);
              setRecenter((n) => n + 1);
            }}
          >
            <Icon name="locate" />
            <span>{t(following ? 'hud.myLocation' : 'hud.follow')}</span>
          </button>
        </div>
        <section class="rail-hud" aria-label={t('app.statusHeading')}>
          {data && destination && !inspecting && (
            <MapPreview
              key={
                destination.kind === 'coordinates'
                  ? 'coords'
                  : destination.kind + destination.option.nid
              }
              net={data.net}
              target={destination}
              company={company}
              onChange={showOnMap}
              onReview={(text) => {
                setReview({ target: destination, text });
                setScreen('find');
              }}
              onLayers={() => {
                setScreen('layers');
              }}
            />
          )}
          <div class="gps-panel">
            <div class="hud-head">
              <div class="hud-stats">
                <span class={live ? 'hud-live' : 'hud-wait'}>
                  {t(live ? 'hud.myGps' : result?.status === 'STALE' ? 'hud.stale' : 'hud.noFix')}
                </span>
                {nearest && (
                  <span class="gps-kind">
                    {t(reference.warning ? 'hud.referenceShort' : 'hud.calculatedShort')}
                  </span>
                )}
                {!live && <span class="gps-kind">{t(gpsLabel)}</span>}
              </div>
              <button
                class="hud-route"
                type="button"
                disabled={!data}
                onClick={() => {
                  setScreen('route');
                }}
                aria-label={t('hud.route') + (result?.lock || nearest ? ' · ' + routeName : '')}
              >
                <span class="route-name">
                  {routeName}
                  {mainlineDirection && (
                    <span
                      aria-label={t(
                        mainlineDirection === 'up' ? 'asset.side.higherMp' : 'asset.side.lowerMp',
                      )}
                    >
                      {mainlineDirection === 'up' ? ' ↗' : ' ↘'}
                    </span>
                  )}
                </span>
                <span
                  class={`route-mode ${result?.lock || (reference.mode && reference.mode !== t('mainline.auto')) ? 'is-long' : ''}`}
                >
                  {result?.lock ? (
                    <span class="hud-lock">{reference.mode || t('hud.locked')}</span>
                  ) : reference.mode && reference.mode !== t('mainline.auto') ? (
                    reference.mode
                  ) : (
                    t('hud.auto')
                  )}
                  <Icon name="down" />
                </span>
              </button>
            </div>
            <div class="hud-value">
              <button
                class="hud-reading"
                type="button"
                aria-label={t('hud.details')}
                aria-describedby="position-summary"
                onClick={() => {
                  setScreen('details');
                }}
                disabled={!data}
              >
                {nearest && (
                  <span class="mp-prefix" aria-hidden="true">
                    {getLang() === 'fr' ? 'PM' : 'MP'}
                  </span>
                )}
                <span class="hud-mp">{numeric !== null ? number(numeric, 3) : '—'}</span>
                <span class="visually-hidden hud-caption">{reference.caption}</span>
              </button>
              <span class="visually-hidden" id="position-summary">
                {summary || t(gpsLabel)} {reference.warning}
              </span>
              {nearest && (
                <div class="hud-company" aria-label={t('company.heading')}>
                  {companiesOf(nearest.candidate.operator.split('+')).map((c) => (
                    <CompanyLabel key={c.id} company={c} compact />
                  ))}
                </div>
              )}
              {!live && data && (
                <button type="button" class="retry-gps" onClick={retryGps}>
                  {t('hud.retryGps')}
                </button>
              )}
            </div>
            {live && (
              <div class="hud-metrics">
                {nearest && <span class="hud-exploring">{distance}</span>}
                <span class="accuracy">
                  GPS ±{accuracyText} {t(settings.units === 'mi' ? 'unit.ft' : 'unit.m')}
                </span>
                {speedText !== '—' && (
                  <span class="speed">
                    {speedText} {t(settings.units === 'mi' ? 'hud.mph' : 'hud.kmh')}
                  </span>
                )}
              </div>
            )}
            {nearest && nearestMp === null && <div class="caution">{t('hud.noTrackMp')}</div>}
            {nearest?.tier === 'unverified' && (
              <div class="caution">{t('mainline.unverified')}</div>
            )}
            {reference.warning && (
              <button
                class="hud-warning"
                type="button"
                onClick={() => {
                  setScreen('route');
                }}
              >
                {reference.warning}
              </button>
            )}
            {data && live && !nearest && <p class="caution">{t('mainline.none')}</p>}
          </div>
          {phase.kind === 'loading' && (
            <div class="hud-notice" role="status">
              {t('hud.loading')} {percent !== null && String(percent) + '%'}
            </div>
          )}
          {(phase.kind === 'unavailable' || phase.kind === 'firstRun') && (
            <div class="hud-notice" role="alert">
              {t(phase.kind === 'unavailable' ? errorMessageKey(phase.code) : 'app.noDataBody')}
              <button
                type="button"
                disabled={transferBusy}
                onClick={() => {
                  if (!transferBusy) setAttempt((n) => n + 1);
                }}
              >
                {t('hud.retry')}
              </button>
            </div>
          )}
          {detailNotice}
          {!online && (
            <div role="status" class="hud-notice">
              {t(data ? 'hud.offline' : 'hud.noNetwork')}
            </div>
          )}
          {reloadNotice && (
            <button
              class="hud-notice"
              type="button"
              onClick={() => {
                setReloadNotice(false);
              }}
            >
              {t('lock.clearedOnReload')} · {t('lock.dismiss')}
            </button>
          )}
          {updateNotice && (
            <button
              class="hud-notice"
              type="button"
              onClick={() => {
                data?.session.dismissNotice();
                setUpdateNotice(false);
              }}
            >
              {t('lock.clearedByUpdate')} · {t('lock.dismiss')}
            </button>
          )}
        </section>
      </div>
      {view && <LiveRegion model={view.model} nowMs={view.nowMs} />}
      {screen !== 'main' && (
        <Sheet
          modal={!(screen === 'assets' && selectedAsset !== null)}
          opener={sheetOpener.current}
          title={title}
          onClose={() => {
            setScreen('main');
            setSelectedAsset(null);
          }}
        >
          {screen === 'menu' && (
            <nav class="sheet-menu" aria-label={t('nav.label')}>
              {menu('find', t('find.heading'))}
              {menu('route', t('hud.route'))}
              {menu('assets', t('hud.assets'))}
              {menu('details', t('hud.details'))}
              {menu('settings', t('nav.settings'))}
              {menu('offline', t('hud.data'))}
              {menu('about', t('nav.about'))}
            </nav>
          )}
          {screen === 'route' && (
            <>
              <p>{model?.lockText}</p>
              <MainlineChooser
                net={data?.net ?? EMPTY_NETWORK}
                choices={mainlineSearch?.choices ?? []}
                lock={result?.lock ?? null}
                units={settings.units}
                onChoose={choose}
                onAuto={() => {
                  unlock();
                  setScreen('main');
                }}
              />
            </>
          )}
          {screen === 'find' &&
            (data ? (
              <>
                {mapFailed && <p role="status">{t('hud.noMap')}</p>}
                <FindLocation
                  net={data.net}
                  initial={review?.target}
                  initialMpText={review?.text}
                  {...(mapFailed ? {} : { onShowOnMap: showOnMap })}
                />
              </>
            ) : (
              <p>{t('hud.loading')}</p>
            ))}
          {screen === 'assets' &&
            (view && data ? (
              <>
                {detailNotice}
                <VisibleAssets
                  net={data.net}
                  assets={selectedAsset === null ? assets : tappedAsset ? [tappedAsset] : []}
                  details={detailsState === 'ready' ? data.details : null}
                  selected={selectedAsset}
                />
              </>
            ) : (
              <p>{t('hud.loading')}</p>
            ))}
          {screen === 'details' &&
            (model ? (
              <>
                {nearest && (
                  <p>
                    {reference.caption} · {nearest.candidate.subdivisionName} ·{' '}
                    {nearestMp === null ? t('hud.noTrackMp') : number(nearestMp, 3)}
                  </p>
                )}
                <StatusCard model={model} onUnlock={unlock} />
                {result?.status === 'NO_PERMISSION' && <p>{t('hud.permission')}</p>}
                {!live && (
                  <button type="button" onClick={retryGps}>
                    {t('hud.retryGps')}
                  </button>
                )}
                <RouteChooser
                  choices={view.model.choices}
                  conflict={view.conflict}
                  singleRoute={view.model.singleRoute}
                  onChoose={choose}
                />
              </>
            ) : (
              <p>{t('hud.waiting')}</p>
            ))}
          {screen === 'layers' && (
            <>
              <CompanyLayers
                companies={companies}
                selected={company}
                onChange={(id) => {
                  changeSettings({ company: id });
                }}
              />
              <fieldset>
                <legend>{t('hud.layers')}</legend>
                {availableKinds.map((kind) => (
                  <label class="layer-choice" key={kind}>
                    <input
                      type="checkbox"
                      checked={kinds.includes(kind)}
                      onChange={(e) => {
                        const checked = e.currentTarget.checked;
                        changeSettings({
                          assetKinds: checked ? [...kinds, kind] : kinds.filter((k) => k !== kind),
                        });
                      }}
                    />
                    {t(`asset.kind.${kind}`)}
                  </label>
                ))}
              </fieldset>
              <BasemapSwitch
                basemap={settings.basemap}
                onChange={(basemap) => {
                  changeSettings({ basemap });
                }}
              />
            </>
          )}
          {screen === 'settings' && <Settings settings={settings} onChange={changeSettings} />}
          {screen === 'about' && <About installed={installed} />}
          {screen === 'offline' && (
            <>
              <p>{t('hud.notice')}</p>
              {data && (
                <p>
                  {data.net.datasetVersion} · {data.snapshotDate}
                </p>
              )}
              {installed === null && data && detailsState === 'ready' && <p>{t('hud.notSaved')}</p>}
              {data && detailsState === 'failed' && <p>{t('hud.noDetails')}</p>}
              {detailNotice}
              {removal === 'failed' && <p role="alert">{t('offline.removeFailed')}</p>}
              {phase.kind === 'loading' ? (
                <p>{t('hud.loading')}</p>
              ) : data && detailsState !== 'ready' ? null : removal === 'removing' ? (
                <p role="status">{t('offline.removing')}</p>
              ) : (
                <OfflineData
                  installed={installed}
                  damagedCode={phase.kind === 'unavailable' ? phase.code : null}
                  remote={manifest}
                  state={offline}
                  onUpdate={download}
                  onCheck={checkManifest}
                  onRemove={remove}
                />
              )}
            </>
          )}
        </Sheet>
      )}
    </main>
  );
}
