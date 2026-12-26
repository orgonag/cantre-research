import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { Lock, NetworkAsset, NetworkView, Result } from '@cantre/core';
import { getLang, setLang, t } from '../i18n/index.js';
import type { MessageKey } from '../i18n/index.js';
import type { AppSaved, AppUpdates } from '../logic/appUpdate.js';
import { assetTitle } from '../logic/assetDetails.js';
import { isFatalUncaught } from '../logic/errorCode.js';
import { watchFixes } from '../logic/geolocation.js';
import { gpsStateOf, positionTrouble } from '../logic/gps.js';
import type { GpsState } from '../logic/gps.js';
import { lockFlagIn } from '../logic/lockFlag.js';
import { directionTracker, present } from '../logic/present.js';
import type { CardModel } from '../logic/present.js';
import { mainlines, autoCandidate, referenceLabels } from '../logic/mainlines.js';
import { MainlineChooser } from './MainlineChooser.js';
import { activeCompany, companiesOf, companyIndex, companyLabel } from '../logic/companies.js';
import { CompanyLayers } from './CompanyLayers.js';
import { CompanyLabel } from './CompanyLabel.js';
import { createSession } from '../logic/session.js';
import { counterWords, sentences } from '../logic/spoken.js';
import type { Spoken } from '../logic/spoken.js';
import { remedyFor } from '../logic/offline.js';
import { SETTINGS_KEY, followSettings, updateSettings } from '../logic/settings.js';
import type { Settings as SettingsValue } from '../logic/settings.js';
import { lineName } from '../logic/tracks.js';
import { fmt, shortDistance, trackDistance } from '../logic/units.js';
import { onResume } from '../logic/visibility.js';
import { Icon } from './Icon.js';
import { MapPreview } from './MapPreview.js';
import type { MapDestination } from '../logic/find.js';
import { About } from './About.js';
import { DataStatus, dataNoticeText } from './DataStatus.js';
import { FeatureDetails } from './FeatureDetails.js';
import { VisibleAssets } from './VisibleAssets.js';
import { ASSET_KINDS, DEFAULT_ASSET_KINDS } from '../logic/visibleAssets.js';
import { FindLocation } from './FindLocation.js';
import { Sheet } from './Sheet.js';
import { WakeButton } from './WakeButton.js';
import { BasemapSwitch } from './BasemapSwitch.js';
import { LiveRegion } from './LiveRegion.js';
import { fromMapLibrary } from './mapLibrary.js';
import { MapView } from './MapView.js';
import type { MapMessage, YouFix } from './MapView.js';
import { OfflineData } from './OfflineData.js';
import { RouteChooser } from './RouteChooser.js';
import { Settings } from './Settings.js';
import { StatusCard } from './StatusCard.js';
import { useHeight } from './useHeight.js';
import { useRailData } from './useRailData.js';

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
  readonly conflict: boolean;
};

/** The GPS as the counter and the map show it. It does not wait for the rail data. */
type Gps = {
  readonly state: GpsState;
  /** The last accepted fix, for the "you" marker. Null once it is historical (STALE), so an old
   * fix is never drawn as the current position. */
  readonly fix: YouFix | null;
  readonly speedMps: number | null;
  /** When it was so. */
  readonly nowMs: number;
};

const GPS_LABEL = {
  live: 'hud.myGps',
  waiting: 'hud.locating',
  stale: 'hud.gpsStale',
  blocked: 'hud.gpsBlocked',
  failed: 'hud.gpsFailed',
  clock: 'hud.gpsClock',
  outside: 'hud.gpsOutside',
} as const satisfies Record<GpsState, MessageKey>;
/** What the user can do about it, where waiting does not help. */
const GPS_HELP: Partial<Record<GpsState, MessageKey>> = {
  blocked: 'hud.permission',
  clock: 'hud.clockHelp',
  outside: 'hud.outsideHelp',
};

/**
 * The map-first app. It automatically loads verified rail data (`useRailData`) alongside the
 * geolocation watch, and re-renders the status card on each fix and once a second from
 * `session.result(Date.now())`.
 *
 * Data, Settings and About are sheets reached from the menu; the matcher session and the
 * geolocation watch keep running underneath them.
 *
 * One settings object is held here and saved whole on every change (`updateSettings` merges into
 * the latest, never into a copy captured earlier), and it follows a change made in another
 * window. The active language is switched during render, so every string on every screen follows
 * the setting at once.
 *
 * Errors that happen outside rendering (a rejected promise, an uncaught event handler error)
 * are turned into a render-time throw, so the error boundary around the app shows them too.
 */
export function App(props: {
  readonly settings: SettingsValue;
  readonly lockClearedOnReload: boolean;
  /** Newer releases of the app itself. */
  readonly updates: AppUpdates;
}) {
  const { lockClearedOnReload, updates } = props;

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
    document.title = t('app.pageTitle');
  }, [settings.lang]);

  const [asyncError, setAsyncError] = useState<unknown>(null);
  const [view, setView] = useState<View | null>(null);
  const tracker = useRef(directionTracker());
  const tickRef = useRef<(() => void) | null>(null);
  const kinds = settings.assetKinds ?? DEFAULT_ASSET_KINDS;
  /** The assets drawn on the map; null until it has reported them. */
  const [assets, setAssets] = useState<readonly NetworkAsset[] | null>(null);
  const [selectedAsset, setSelectedAsset] = useState<string | null>(null);
  const [following, setFollowing] = useState(true);
  const [recenter, setRecenter] = useState(0);
  const [gpsAttempt, setGpsAttempt] = useState(0);
  // A tiny empty-network session validates and retains only the latest fix during loading.
  const [liveSession] = useState(() => createSession(EMPTY_NETWORK, '', lockFlagIn()));
  const [positions] = useState(positionTrouble);
  const [gps, setGps] = useState<Gps>(() => ({
    state: 'waiting',
    fix: null,
    speedMps: null,
    nowMs: Date.now(),
  }));
  const [destination, setDestination] = useState<MapDestination | null>(null);
  const [review, setReview] = useState<{ target: MapDestination; text: string | undefined } | null>(
    null,
  );
  const [mapMessage, setMapMessage] = useState<MapMessage | null>(null);
  const mapFailed = mapMessage?.text === 'map.loadFailed';
  const [tapOpen, setTapOpen] = useState(false);
  const sheetOpener = useRef<HTMLElement | null>(null);
  const counter = useRef<HTMLDivElement>(null);
  // The zoom buttons belong to the map library, so they do not stand in the column with these
  // three. They get the space that is left between them.
  const tools = useRef<HTMLDivElement>(null);
  const buttons = useRef<HTMLDivElement>(null);
  const dock = useRef<HTMLDivElement>(null);
  useHeight(tools, '--tools');
  useHeight(buttons, '--buttons');
  useHeight(dock, '--dock');
  const [screen, setScreen] = useState<Screen>('main');
  /** Layers was opened to turn roads and places on. */
  const [askBasemap, setAskBasemap] = useState(false);
  const [reloadNotice, setReloadNotice] = useState(lockClearedOnReload);
  const [wakeFailed, setWakeFailed] = useState(false);
  const [updateNotice, setUpdateNotice] = useState(false);
  const [newVersion, setNewVersion] = useState(false);
  const [appSaved, setAppSaved] = useState<AppSaved>('pending');
  useEffect(
    () =>
      updates.onReady(() => {
        setNewVersion(true);
      }),
    [updates],
  );
  useEffect(() => updates.onSaved(setAppSaved), [updates]);

  // Another window (a browser tab beside the installed app, for example) changed the settings.
  useEffect(() => {
    const follow = (event: StorageEvent): void => {
      if (event.key !== SETTINGS_KEY) return;
      settingsRef.current = followSettings(settingsRef.current);
      setSettings(settingsRef.current);
    };
    window.addEventListener('storage', follow);
    return () => {
      window.removeEventListener('storage', follow);
    };
  }, []);

  useEffect(() => {
    const onFailure = (event: ErrorEvent | PromiseRejectionEvent): void => {
      // The counter does not need the map, which deals with the errors of its library itself.
      if (fromMapLibrary(event)) return;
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
  const switchNetwork = (net: NetworkView, build: string): void => {
    const { lastFix, permission, result } = liveSession.state;
    if (liveSession.state.build !== build) {
      tickRef.current = null;
      tracker.current = directionTracker();
      setDestination(null);
      setReview(null);
      setView(null);
      liveSession.replaceNetwork(net, build);
      if (permission === 'denied') liveSession.dispatch({ type: 'permission', state: 'denied' });
      else if (lastFix !== null) liveSession.dispatch({ type: 'fix', fix: lastFix });
      else if (result.reasons.includes('LOCATION_UNAVAILABLE'))
        liveSession.dispatch({ type: 'locationError', code: 'UNAVAILABLE' });
    }
  };
  const rail = useRailData({
    onNetwork: (loaded) => {
      if (loaded !== null) {
        switchNetwork(loaded.net, loaded.build);
        setUpdateNotice(liveSession.state.lockClearedByUpdate);
        return;
      }
      switchNetwork(EMPTY_NETWORK, '');
      liveSession.dismissNotice();
      setView(null);
      setDestination(null);
      setUpdateNotice(false);
      setScreen('main');
    },
    onError: setAsyncError,
    sheetOpen: screen === 'offline',
    appSaved,
  });
  const { data } = rail;
  const details = rail.details === 'ready' ? (data?.details ?? null) : null;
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
        undefined,
        Date.now,
        (event) => {
          const nowMs = Date.now();
          // A new fix can beat the first timer after a suspended tab resumes.
          // Don't infer a direction from positions on opposite sides of a stale gap.
          if (event.type === 'fix' && liveSession.result(nowMs).status === 'STALE') {
            tracker.current = directionTracker();
          }
          const refused = liveSession.dispatch(event, nowMs);
          if (event.type === 'fix') positions.heard(event.fix, refused, nowMs);
          tickRef.current?.();
        },
        () => {
          positions.future();
          tickRef.current?.();
        },
        liveSession.state.permission,
      ),
    [gpsAttempt, liveSession, positions],
  );

  // Recompute the card from the clock: once a second, and when the page becomes visible again,
  // so a long-backgrounded page shows STALE (historical), never an old fix as current. A change
  // of settings re-ticks at once (below) without restarting the geolocation watch.
  useEffect(() => {
    const tick = (): void => {
      const nowMs = Date.now();
      const result = liveSession.result(nowMs);
      // GPS readiness and railway-data readiness are independent. The same stale and
      // permission checks hold during a slow first download.
      const state = gpsStateOf(result, positions.trouble);
      const fix = state === 'live' ? liveSession.state.lastFix : null;
      setGps({
        state,
        fix: fix && { lat: fix.lat, lon: fix.lon, accuracyM: fix.accuracyM },
        speedMps: fix?.speedMps ?? null,
        nowMs,
      });
      if (!data) return;
      const { net, snapshotDate } = data;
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
        model: present(result, net, current, { snapshotDate }),
        conflict: result.status === 'LOCK_CONFLICT',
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
  }, [data?.net, liveSession, positions]);
  useEffect(() => {
    tickRef.current?.();
  }, [settings]);

  if (asyncError !== null) {
    throw asyncError instanceof Error ? asyncError : new Error('unexpected failure');
  }

  const choose = (lock: Lock): void => {
    // The user's explicit choice locks the route. The matcher never switches on its own.
    liveSession.lock(lock);
    setReloadNotice(false);
    setUpdateNotice(false);
    tickRef.current?.();
    if (screen === 'route') setScreen('main');
  };
  const unlock = (): void => {
    liveSession.unlock();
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
  const { fix } = gps;
  const live = fix !== null;
  const preferred = autoCandidate(result);
  const mainlineSearch = useMemo(
    () => (data && result && fix ? mainlines(data.net, fix, result.lock, preferred) : null),
    [data?.net, result === undefined, fix?.lat, fix?.lon, fix?.accuracyM, result?.lock, preferred],
  );
  const reference = referenceLabels(
    data?.net ?? EMPTY_NETWORK,
    mainlineSearch,
    result,
    settings.units,
  );
  const nearest = mainlineSearch?.selected ?? null;
  const nearestMp = nearest?.milepost?.kind === 'calibrated' ? nearest.milepost.mp : null;
  // Strict-matcher direction belongs only to the same chain, never a different projected mainline.
  const mainlineDirection =
    nearest &&
    result?.chosen?.chainId &&
    result.chosen.chainId === nearest.candidate.chainId &&
    result.chosen.s === nearest.candidate.s
      ? view?.direction
      : null;
  // 1 international mile = 1609.344 m.
  const speedText =
    gps.speedMps === null
      ? null
      : fmt(gps.speedMps * (settings.units === 'mi' ? 3600 / 1609.344 : 3.6), 0);
  const accuracy = live ? shortDistance(fix.accuracyM, settings.units) : null;

  const tappedAsset = useMemo(
    () =>
      selectedAsset === null
        ? undefined
        : data?.net.assets.find((asset) => asset.id === selectedAsset),
    [data?.net, selectedAsset],
  );
  const inspecting = tapOpen || (screen === 'assets' && !!tappedAsset);
  const unverified = nearest?.tier === 'unverified' ? [t('mainline.unverified')] : [];
  const about = [...reference.about, ...unverified];
  const warned = useRef(about);
  // A warning comes in above the milepost. Show each new one, also in a card that was scrolled down.
  useEffect(() => {
    if (about.some((text) => !warned.current.includes(text))) counter.current?.scrollTo(0, 0);
    warned.current = about;
  }, [about.join()]);
  const gpsLabel = GPS_LABEL[gps.state];
  const gpsHelp = GPS_HELP[gps.state];
  const retryGps = () => {
    setGpsAttempt((n) => n + 1);
  };
  const openSearch = () => {
    setReview(null);
    setScreen('find');
  };
  /** What to say about the rail data, on the main screen and in the sheets that need it. */
  const dataStatus = (
    <DataStatus
      rail={rail}
      onOpenData={() => {
        setScreen('offline');
      }}
      onUpdateApp={updates.apply}
    />
  );
  /** In a browser that is too old, another try for the map is no help either. */
  const tooOld = rail.notice?.kind === 'failed' && remedyFor(rail.notice.code) === 'none';
  const distance = nearest
    ? t('hud.trackDistance', trackDistance(nearest.candidate.residualM, settings.units))
    : '';
  const routeName =
    (nearest ? lineName(nearest.candidate.subdivisionName) : result?.lock && model?.lockText) ??
    t('hud.route');
  const operators = nearest ? companiesOf(nearest.candidate.operator.split('+')) : [];
  /** What is wrong with the GPS, and the last known milepost. */
  const gpsWords = sentences([
    t(gpsLabel),
    gpsHelp ? t(gpsHelp) : '',
    (model?.historical && model.mpText) || '',
  ]);
  /** The counter in words. Without data, only what is wrong with the GPS. */
  const spoken: Spoken | null = nearest
    ? counterWords({
        line: routeName,
        mp: nearestMp,
        reference: reference.warning !== '',
        distance,
        warnings: [...reference.warnings, ...unverified],
        about,
      })
    : live
      ? view && { text: sentences([t('mainline.none')]), state: 'none', mp: null }
      : { text: gpsWords, state: gpsWords, mp: null, soon: gps.state === 'waiting' };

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
                  ? assetTitle(tappedAsset, details)
                  : t('hud.assets')
                : screen === 'details'
                  ? t('hud.details')
                  : screen === 'layers'
                    ? t('hud.layers')
                    : t('hud.menu');
  return (
    <main
      class={`rail-app ${following ? '' : 'is-exploring'} ${inspecting ? 'is-inspecting' : ''}`}
      onClickCapture={(event) => {
        // Safari does not focus buttons on pointer click. Remember the actual opener
        // so closing a modal restores focus consistently for mouse, touch and keyboard.
        // The panel of a tapped feature leaves the buttons beside it in use.
        const { target } = event;
        if (target instanceof Element && target.closest('[role=dialog]') === null) {
          sheetOpener.current = target.closest('button');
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
        onMessage={setMapMessage}
        onInspect={setTapOpen}
        basemap={settings.basemap}
        kinds={kinds}
        company={company}
        units={settings.units}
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
      <div class="hud-column">
        <div class="map-tools" ref={tools}>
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
              <span>{t('lookup.find')}</span>
            </button>
          </div>
          <button
            type="button"
            class="layer-button"
            aria-label={
              filteredCompany
                ? `${t('hud.layers')}: ${companyLabel(filteredCompany)}`
                : t('hud.layers')
            }
            title={t('hud.layers')}
            onClick={() => {
              setScreen('layers');
            }}
          >
            <Icon name="layers" />
            {filteredCompany && (
              <span class="hud-filter-label">{companyLabel(filteredCompany)}</span>
            )}
          </button>
        </div>
        <div class="map-notices" role="status">
          {mapMessage && !tooOld && (
            <div class={`map__status ${mapMessage.retry ? 'notice' : ''}`}>
              <span>{t(mapMessage.text)}</span>
              {mapMessage.retry && (
                <button type="button" onClick={mapMessage.retry}>
                  {t('hud.retry')}
                </button>
              )}
            </div>
          )}
        </div>
        <div class="hud-controls" ref={buttons}>
          <WakeButton onFailed={setWakeFailed} />
          {!settings.basemap && (
            <button
              class="hud-basemap"
              aria-label={t('hud.background')}
              title={t('hud.background')}
              type="button"
              onClick={() => {
                setAskBasemap(true);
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
            title={t('hud.recenter')}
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
        <div class="hud-dock" ref={dock}>
          <section class={`rail-hud ${data ? '' : 'is-empty'}`} aria-label={t('app.statusHeading')}>
            <div class="rail-hud__body" ref={counter}>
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
                {/* Above the milepost that they qualify: a short window cuts off the end of the card. */}
                {reference.warning && (
                  <button
                    class="hud-warning"
                    type="button"
                    onClick={() => {
                      setScreen(reference.opens);
                    }}
                  >
                    {reference.warning}
                  </button>
                )}
                {nearest && nearestMp === null && <div class="caution">{t('hud.noTrackMp')}</div>}
                {nearest?.tier === 'unverified' && (
                  <div class="caution">{t('mainline.unverified')}</div>
                )}
                {view && live && !nearest && <p class="caution">{t('mainline.none')}</p>}
                {gpsHelp && <p class="caution">{t(gpsHelp)}</p>}
                <div class="hud-head">
                  <div class="hud-stats">
                    <span class={live ? 'hud-live' : 'hud-wait'}>
                      {t(live ? 'hud.myGps' : gps.state === 'stale' ? 'hud.stale' : 'hud.noFix')}
                    </span>
                    {nearestMp !== null && (
                      <span class="gps-kind">
                        {t(reference.warning ? 'hud.referenceShort' : 'hud.calculated')}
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
                  >
                    <span class="route-name">
                      {routeName}{' '}
                      {mainlineDirection && (
                        <>
                          <span aria-hidden="true">{mainlineDirection === 'up' ? '↗' : '↘'}</span>
                          <span class="visually-hidden">
                            {t(
                              mainlineDirection === 'up'
                                ? 'asset.side.higherMp'
                                : 'asset.side.lowerMp',
                            )}
                          </span>
                        </>
                      )}
                    </span>
                    <span
                      class={`route-mode ${result?.lock || (reference.mode && reference.mode !== t('mainline.auto')) ? 'is-long' : ''}`}
                    >
                      {result?.lock ? (
                        <span class="hud-lock">
                          <Icon name="lock" />
                          <span>{reference.mode}</span>
                        </span>
                      ) : reference.mode && reference.mode !== t('mainline.auto') ? (
                        <>
                          <span class="mode-full">{reference.mode}</span>
                          <span class="mode-brief">{t('hud.auto')}</span>
                        </>
                      ) : (
                        t('hud.auto')
                      )}
                      <Icon name="down" />
                    </span>
                    {routeName !== t('hud.route') && (
                      <span class="visually-hidden"> {t('hud.route')}</span>
                    )}
                  </button>
                </div>
                <div class="hud-value">
                  <button
                    class="hud-reading"
                    type="button"
                    aria-describedby="position-summary"
                    onClick={() => {
                      setScreen('details');
                    }}
                    disabled={!data}
                  >
                    {nearest && (
                      <span class="mp-prefix" aria-hidden={nearestMp === null}>
                        {getLang() === 'fr' ? 'PM' : 'MP'}
                      </span>
                    )}{' '}
                    <span class="hud-mp" aria-hidden={nearestMp === null}>
                      {nearestMp === null ? '—' : fmt(nearestMp, 3)}
                    </span>
                    <span class="visually-hidden">
                      {' '}
                      <span class="hud-caption">{reference.caption}</span> {t('hud.details')}
                    </span>
                  </button>
                  <span class="visually-hidden" id="position-summary">
                    {data === null && rail.notice !== null
                      ? dataNoticeText(rail.notice)
                      : spoken?.text}
                  </span>
                  {operators.length > 0 && (
                    <div
                      class="hud-company"
                      role="group"
                      aria-label={t(
                        operators.length > 1 ? 'card.label.operators' : 'card.label.operator',
                      )}
                    >
                      {operators.map((c) => (
                        <CompanyLabel key={c.id} company={c} compact />
                      ))}
                    </div>
                  )}
                  {!live && (data || gps.state !== 'waiting') && (
                    <button type="button" class="retry-gps" onClick={retryGps}>
                      {t('hud.retryGps')}
                    </button>
                  )}
                </div>
                {accuracy && (
                  <div class="hud-metrics">
                    {nearest && <span class="hud-exploring">{distance}</span>}
                    <span class="accuracy">
                      GPS ±{accuracy.distance} {accuracy.unit}
                    </span>
                    {speedText !== null && (
                      <span class="speed">
                        {speedText} {t(settings.units === 'mi' ? 'hud.mph' : 'hud.kmh')}
                      </span>
                    )}
                  </div>
                )}
              </div>
              {/* Always there, so that a screen reader hears each notice as it is added. */}
              <div class="hud-notices" role="status" aria-atomic="false">
                {dataStatus}
                {!online && data && <div class="hud-notice">{t('hud.offline')}</div>}
                {newVersion && (
                  <div class="hud-notice">
                    {t('app.updateReady')} {result?.lock && t('app.updateLock')}{' '}
                    <button type="button" onClick={updates.apply}>
                      {t('app.updateNow')}
                    </button>
                  </div>
                )}
                {wakeFailed && (
                  <div class="hud-notice">
                    {t('hud.wakeFailed')}{' '}
                    <button
                      type="button"
                      onClick={() => {
                        setWakeFailed(false);
                      }}
                    >
                      {t('lock.dismiss')}
                    </button>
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
                      liveSession.dismissNotice();
                      setUpdateNotice(false);
                    }}
                  >
                    {t('lock.clearedByUpdate')} · {t('lock.dismiss')}
                  </button>
                )}
              </div>
            </div>
          </section>
        </div>
      </div>
      {/* A new one for another language or other units: the text at once, and in the new words. */}
      <LiveRegion key={`${settings.lang} ${settings.units}`} spoken={spoken} nowMs={gps.nowMs} />
      {screen !== 'main' && (
        <Sheet
          modal={!(screen === 'assets' && selectedAsset !== null)}
          opener={sheetOpener.current}
          title={title}
          onClose={() => {
            setScreen('main');
            setSelectedAsset(null);
            setAskBasemap(false);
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
          {/* These four need the data. Without it they say why there is none. */}
          {!data && ['route', 'find', 'assets', 'details'].includes(screen) && dataStatus}
          {screen === 'route' && data && (
            <>
              <p>{model?.lockText}</p>
              <MainlineChooser
                net={data.net}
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
          {screen === 'find' && data && (
            <>
              {mapFailed && <p role="status">{t('hud.noMap')}</p>}
              <FindLocation
                net={data.net}
                initial={review?.target}
                initialMpText={review?.text}
                units={settings.units}
                {...(mapFailed ? {} : { onShowOnMap: showOnMap })}
              />
            </>
          )}
          {screen === 'assets' && data && (
            <>
              {rail.details !== 'ready' && dataStatus}
              {tappedAsset ? (
                <FeatureDetails asset={tappedAsset} net={data.net} details={details} />
              ) : (
                <VisibleAssets
                  net={data.net}
                  assets={assets}
                  details={details}
                  mapFailed={mapFailed}
                  layersOff={!availableKinds.some((kind) => kinds.includes(kind))}
                  onLayers={() => {
                    setScreen('layers');
                  }}
                />
              )}
            </>
          )}
          {screen === 'details' && data && model && (
            <>
              {nearest && (
                <p>
                  {reference.caption} · {routeName} ·{' '}
                  {nearestMp === null
                    ? t('hud.noTrackMp')
                    : t('card.mp', { value: fmt(nearestMp, 3) })}{' '}
                  · {distance}
                </p>
              )}
              <StatusCard model={model} onUnlock={unlock} />
              {gpsHelp && <p>{t(gpsHelp)}</p>}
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
          )}
          {screen === 'layers' && (
            <>
              <CompanyLayers
                companies={companies}
                selected={company}
                onChange={(id) => {
                  changeSettings({ company: id });
                }}
              />
              {availableKinds.length > 0 && (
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
                            assetKinds: checked
                              ? [...kinds, kind]
                              : kinds.filter((k) => k !== kind),
                          });
                        }}
                      />
                      {t(`asset.kind.${kind}`)}
                    </label>
                  ))}
                </fieldset>
              )}
              <h3>{t('settings.basemap')}</h3>
              <BasemapSwitch
                basemap={settings.basemap}
                ask={askBasemap}
                onChange={(basemap) => {
                  changeSettings({ basemap });
                }}
              />
            </>
          )}
          {screen === 'settings' && <Settings settings={settings} onChange={changeSettings} />}
          {screen === 'about' && (
            <About installed={rail.installed} datasetVersion={data?.net.datasetVersion ?? null} />
          )}
          {screen === 'offline' && (
            <>
              <p>{t('app.footer')}</p>
              <OfflineData rail={rail} appSaved={appSaved} onUpdateApp={updates.apply} />
            </>
          )}
        </Sheet>
      )}
    </main>
  );
}
