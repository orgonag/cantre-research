import { useEffect, useRef, useState } from 'preact/hooks';
import type { AssetKind, LatLon, NetworkAsset, NetworkView } from '@cantre/core';
import type { ExpressionSpecification, GeoJSONSource, Map as MapLibreMap } from 'maplibre-gl';
import { ASSET_KINDS, visibleAssets } from '../logic/visibleAssets.js';
import { t } from '../i18n/index.js';
import { presentTap } from '../logic/find.js';
import type { MapDestination, TapModel } from '../logic/find.js';
import { assetCompanies } from '../logic/companies.js';
import {
  BASEMAP_STYLE_URL,
  SOURCE,
  attributionOf,
  assetPoints,
  cantreLayers,
  cantreSources,
  destinationBounds,
  destinationPadding,
  destinationPins,
  displayDataOf,
  offlineStyle,
  pinsData,
  youData,
} from '../logic/mapdata.js';

/** The last accepted GPS fix, for the "you" marker. Held by the session only; nothing is stored. */
export type YouFix = LatLon & { readonly accuracyM: number };

type SourceData = Parameters<GeoJSONSource['setData']>[0];

/** Opening view when there is no fix: all of Canada, degrees [lon, lat] and zoom level. */
const CANADA_CENTER: [number, number] = [-96, 56];
const CANADA_ZOOM = 3;
/** How long the basemap style may take before the map falls back to the plain background. */
const BASEMAP_TIMEOUT_MS = 10_000;
// On a first visit, give the new worker up to one second to start caching map files.
// An unavailable worker must not prevent map use. GPS and rail-data startup run separately.
const FIRST_WORKER_WAIT_MS = 1000;

async function waitForMapCache(): Promise<void> {
  try {
    if (!('serviceWorker' in navigator) || navigator.serviceWorker.controller) return;
    const workers = navigator.serviceWorker;
    await new Promise<void>((resolve) => {
      const finish = (): void => {
        clearTimeout(timer);
        workers.removeEventListener('controllerchange', finish);
        resolve();
      };
      const timer = setTimeout(finish, FIRST_WORKER_WAIT_MS);
      workers.addEventListener('controllerchange', finish);
    });
  } catch {
    // Storage policies can deny even the serviceWorker getter.
  }
}

/** Zoom for a fix or a found location (about a 5 km view). */
const CLOSE_ZOOM = 12;

const prefersDark = (): boolean =>
  typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: dark)').matches;

/**
 * The map (spec §7, §11). MapLibre GL JS is loaded with a dynamic `import()`, so it is a separate
 * chunk that costs nothing until the map is opened.
 *
 * Privacy (ruling P15, decision D2): with `basemap` false the map uses an inline style with no
 * glyphs, no sprite and no symbol layer, so it fetches nothing. With `basemap` true it loads the
 * OpenFreeMap style, the only extra host. Viewport requests disclose the displayed area.
 *
 * The map is always created with the offline style, which carries the app's own sources and
 * layers. The basemap, whether on at startup or turned on
 * later, is applied by one path: `setStyle(BASEMAP_STYLE_URL, { transformStyle })`, which adds
 * the app's sources and layers on top of the remote style, watched for failure. So the tracks,
 * assets, "you" marker and pins draw in every case.
 * Track geometry is copied once; only visible assets are drawn. The calculation geometry
 * is never changed. The "you" marker uses the last accepted fix only.
 * A tap calls `milepostAtPoint` and shows the result as "from map position, no GPS": it never
 * reaches the matcher and never makes a fix.
 */
export function MapView(props: {
  readonly net: NetworkView;
  readonly fix: YouFix | null;
  readonly destination: MapDestination | null;
  readonly onMapFailed?: (failed: boolean) => void;
  readonly onInspect?: (inspecting: boolean) => void;
  readonly basemap: boolean;
  readonly kinds?: readonly AssetKind[];
  readonly company?: string;
  readonly onAssets?: (assets: readonly NetworkAsset[]) => void;
  readonly onAssetTap?: (id: string) => void;
  readonly onMapTap?: () => void;
  readonly selectedAsset?: string | null;
  readonly following?: boolean;
  readonly onExplore?: () => void;
  readonly recenter?: number;
}) {
  const { net, fix, destination, basemap, following = false, recenter = 0 } = props;
  // Event handlers read the latest props across data, location and style changes.
  const controls = useRef(props);
  controls.current = props;
  const centered = useRef(false);
  const followZoom = useRef<number | null>(null);
  const host = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [tap, setTap] = useState<TapModel | null>(null);
  const [basemapFailed, setBasemapFailed] = useState(false);
  useEffect(() => {
    if (state !== 'loading') controls.current.onMapFailed?.(state === 'failed');
  }, [state]);
  useEffect(() => {
    controls.current.onInspect?.(tap !== null);
  }, [tap]);

  // Basemap watch. The app's own layers are added to the remote style only after it loads, so a
  // failed or slow style fetch would leave the map empty. While a basemap style is loading, an
  // error or a timeout switches to the offline style, so tracks always draw, and says so.
  const watch = useRef<{
    basemap: boolean;
    ready: boolean;
    timer: ReturnType<typeof setTimeout> | null;
  }>({ basemap: false, ready: false, timer: null });
  const stopTimer = (): void => {
    if (watch.current.timer !== null) {
      clearTimeout(watch.current.timer);
      watch.current.timer = null;
    }
  };
  const fallBack = (map: MapLibreMap): void => {
    if (!watch.current.basemap || watch.current.ready) {
      return;
    }
    watch.current.basemap = false;
    stopTimer();
    map.setStyle(offlineStyle(prefersDark()));
    setBasemapFailed(true);
  };
  const watchBasemap = (map: MapLibreMap): void => {
    stopTimer();
    watch.current.basemap = true;
    watch.current.ready = false;
    watch.current.timer = setTimeout(() => {
      fallBack(map);
    }, BASEMAP_TIMEOUT_MS);
  };

  const setSource = (map: MapLibreMap, id: string, data: SourceData): void => {
    // A source that is not loaded yet is skipped; `style.load` pushes everything again.
    void map.getSource<GeoJSONSource>(id)?.setData(data);
  };
  /** The network layers. These are large (national data), so they are pushed only when needed. */
  const pushNetwork = (map: MapLibreMap): void => {
    const display = displayDataOf(controls.current.net);
    setSource(map, SOURCE.tracks, display.tracks);
    filterTracks(map);
    pushAssets(map);
  };
  const filterTracks = (map: MapLibreMap): void => {
    const company = controls.current.company ?? '';
    const filter: ExpressionSpecification | null = company
      ? ['in', company, ['get', 'companyIds']]
      : null;
    const bases: Record<string, ExpressionSpecification | null> = {
      'tracks-halo': null,
      'tracks-other': ['==', ['get', 'kind'], 'other'],
      'tracks-chain': ['all', ['==', ['get', 'kind'], 'chain'], ['!', ['get', 'shared']]],
      'tracks-shared': ['all', ['==', ['get', 'kind'], 'chain'], ['get', 'shared']],
    };
    for (const [id, base] of Object.entries(bases)) {
      if (map.getLayer(id))
        map.setFilter(id, filter ? (base ? ['all', base, filter] : filter) : base);
    }
  };
  const pushAssets = (map: MapLibreMap): void => {
    const bounds = map.getBounds();
    const c = map.getCenter();
    const anchor =
      controls.current.following && controls.current.fix
        ? controls.current.fix
        : { lat: c.lat, lon: c.lng };
    const { net, company } = controls.current;
    const assets = visibleAssets(
      net.assets,
      controls.current.kinds ?? ASSET_KINDS,
      anchor,
      {
        west: bounds.getWest(),
        east: bounds.getEast(),
        south: bounds.getSouth(),
        north: bounds.getNorth(),
      },
      company ? (asset) => assetCompanies(asset, net).some((c) => c.id === company) : undefined,
    );
    setSource(map, SOURCE.assets, assetPoints(controls.current.net, assets));
    controls.current.onAssets?.(assets);
    highlightAsset(map);
  };
  const highlightAsset = (map: MapLibreMap): void => {
    if (!map.getLayer('assets')) return;
    const selected: ExpressionSpecification = [
      '==',
      ['get', 'id'],
      controls.current.selectedAsset ?? '',
    ];
    map.setPaintProperty('assets', 'circle-radius', ['case', selected, 9, 5]);
    map.setPaintProperty('assets', 'circle-stroke-width', ['case', selected, 4, 2]);
    map.setPaintProperty('assets', 'circle-stroke-color', ['case', selected, '#32d9a1', '#ffffff']);
  };
  /** Search and GPS are independent. Moving the blue dot never resets a search or camera. */
  const pushDestination = (map: MapLibreMap): void => {
    const { destination, company } = controls.current;
    setSource(map, SOURCE.pins, pinsData(destinationPins(destination)));
    if (!map.getLayer('tracks-destination')) return;
    const selected: ExpressionSpecification =
      destination && destination.kind !== 'coordinates'
        ? ['==', ['get', 'subdivisionNid'], destination.option.nid]
        : ['literal', false];
    map.setFilter(
      'tracks-destination',
      company ? ['all', selected, ['in', company, ['get', 'companyIds']]] : selected,
    );
  };
  const pushMarkers = (map: MapLibreMap): void => {
    const you = youData(controls.current.fix);
    setSource(map, SOURCE.accuracy, you.accuracy);
    setSource(map, SOURCE.you, you.point);
  };
  const pushAll = (map: MapLibreMap): void => {
    pushNetwork(map);
    pushMarkers(map);
    pushDestination(map);
  };
  const followFix = (map: MapLibreMap): void => {
    const { fix, following } = controls.current;
    if (!fix || !following) return;
    const { clientWidth, clientHeight } = map.getContainer();
    // Normally the fix is centred. In narrow landscape keep it clear of the left card.
    const offsetX = Math.max(
      0,
      destinationPadding(clientWidth, clientHeight).left - clientWidth / 2,
    );
    map.easeTo({
      center: [fix.lon, fix.lat],
      offset: [offsetX, 0],
      zoom: centered.current ? (followZoom.current ?? map.getZoom()) : CLOSE_ZOOM,
      duration: 0,
    });
    centered.current = true;
    followZoom.current = null;
  };

  // Create the map once.
  useEffect(() => {
    const element = host.current;
    if (element === null) {
      return undefined;
    }
    const life = { cancelled: false };
    void (async () => {
      try {
        // The worker can only retain imports it sees. A later offline visit otherwise
        // has the app shell and data but cannot draw rail geometry or the position dot.
        await waitForMapCache();
        const [maplibre, worker] = await Promise.all([
          import('maplibre-gl'),
          import('maplibre-gl/dist/maplibre-gl.css'),
          import('maplibre-gl/dist/maplibre-gl-worker.mjs?url'),
        ]).then(([lib, , url]) => [lib, url] as const);
        if (life.cancelled) {
          return;
        }
        // maplibre-gl 6 finds its worker as a sibling file of the library, which a bundler
        // breaks, so the worker file is bundled as its own asset and its URL is given here.
        maplibre.setWorkerUrl(worker.default);
        const first = controls.current;
        const start = first.following ? first.fix : destinationPins(first.destination)[0]?.at;
        const map = new maplibre.Map({
          container: element,
          // Always the offline style first; the basemap effect below swaps in the remote style
          // through the same path as a later toggle, so the app's layers are always added.
          style: offlineStyle(prefersDark()),
          center: start ? [start.lon, start.lat] : CANADA_CENTER,
          zoom: start ? CLOSE_ZOOM : CANADA_ZOOM,
          // The attribution is drawn by this component, so it can follow the basemap setting.
          attributionControl: false,
          // No device-location control: the map never asks for the position itself.
          dragRotate: false,
        });
        map.addControl(new maplibre.NavigationControl({ showCompass: false }), 'bottom-right');
        mapRef.current = map;
        map.on('resize', () => {
          followFix(map);
        });
        map.on('style.load', () => {
          watch.current.ready = true;
          stopTimer();
          pushAll(map);
        });
        // An error before the basemap style has loaded is a failed basemap. Later errors (one
        // tile that did not load) leave the map as it is.
        map.on('error', () => {
          fallBack(map);
        });
        map.on('dragstart', (event) => {
          if (event.originalEvent) controls.current.onExplore?.();
        });
        map.on('movestart', (event) => {
          if (
            event.originalEvent instanceof KeyboardEvent &&
            ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.originalEvent.key)
          ) {
            controls.current.onExplore?.();
          }
        });
        map.on('moveend', () => {
          if (map.getSource(SOURCE.assets)) pushAssets(map);
        });
        map.on('click', (event) => {
          // A small screen-space target helps fingers without choosing by render order.
          // Rank nearby rendered markers by distance in CSS pixels; source IDs break ties.
          const hits = map.getLayer('assets')
            ? map.queryRenderedFeatures(
                [
                  [event.point.x - 14, event.point.y - 14],
                  [event.point.x + 14, event.point.y + 14],
                ],
                { layers: ['assets'] },
              )
            : [];
          const distance = (feature: (typeof hits)[number]) => {
            const asset = controls.current.net.assets.find(
              (a) => a.id === feature.properties['id'],
            );
            if (!asset) return Infinity;
            const point = map.project([asset.at.lon, asset.at.lat]);
            return Math.hypot(point.x - event.point.x, point.y - event.point.y);
          };
          const asset = hits.sort(
            (a, b) =>
              distance(a) - distance(b) ||
              String(a.properties['id']).localeCompare(String(b.properties['id'])),
          )[0];
          controls.current.onExplore?.();
          const id: unknown = asset?.properties['id'];
          if (typeof id === 'string') {
            setTap(null);
            controls.current.onAssetTap?.(id);
            return;
          }
          controls.current.onMapTap?.();
          setTap(
            presentTap(
              controls.current.net,
              { lat: event.lngLat.lat, lon: event.lngLat.lng },
              controls.current.company,
            ),
          );
        });
        setState('ready');
      } catch {
        if (!life.cancelled) {
          setState('failed');
        }
      }
    })();
    return () => {
      life.cancelled = true;
      stopTimer();
      mapRef.current?.remove();
      mapRef.current = null;
    };
    // `pushAll` reads refs only; the map is created once per mount.
  }, []);

  // Apply the basemap setting to the map: once it exists (it starts with the offline style, so
  // `applied` starts false) and on every later toggle. `applied` records what the map shows, so
  // it is not touched before the map exists: the effect runs again when `state` turns 'ready'.
  // The app's own sources and layers are put back on top of the new style, and their data is
  // pushed again on `style.load`.
  const applied = useRef(false);
  useEffect(() => {
    const map = mapRef.current;
    if (map === null || applied.current === basemap) {
      return;
    }
    applied.current = basemap;
    const dark = prefersDark();
    setBasemapFailed(false);
    if (basemap) {
      watchBasemap(map);
      map.setStyle(BASEMAP_STYLE_URL, {
        transformStyle: (_previous, next) => ({
          ...next,
          sources: { ...next.sources, ...cantreSources() },
          layers: [...next.layers, ...cantreLayers(dark)],
        }),
      });
    } else {
      watch.current.basemap = false;
      stopTimer();
      map.setStyle(offlineStyle(dark));
    }
  }, [basemap, state]);

  // New network: redraw the tracks and assets (large; only when the network object changes).
  useEffect(() => {
    const map = mapRef.current;
    if (map !== null) {
      pushNetwork(map);
    }
  }, [net, state]);

  useEffect(() => {
    const map = mapRef.current;
    if (map !== null) pushAssets(map);
  }, [props.kinds, following, state]);

  useEffect(() => {
    const map = mapRef.current;
    if (map) {
      filterTracks(map);
      pushAssets(map);
    }
    setTap(null);
  }, [props.company, state]);

  useEffect(() => {
    const map = mapRef.current;
    if (map) highlightAsset(map);
  }, [props.selectedAsset, state]);

  useEffect(() => {
    if (following || destination) setTap(null);
  }, [following, recenter, destination]);

  // A new fix: redraw the small layers. Keyed on the numbers, so a fresh object
  // with the same values does not redraw.
  useEffect(() => {
    const map = mapRef.current;
    if (map !== null) {
      pushMarkers(map);
    }
  }, [fix?.lat, fix?.lon, fix?.accuracyM, state]);

  useEffect(() => {
    const map = mapRef.current;
    if (map) pushDestination(map);
  }, [destination, props.company, state]);

  // Follow only accepted, fresh fixes. Panning pauses following; zoom does not.
  useEffect(() => {
    const map = mapRef.current;
    if (map) followFix(map);
  }, [fix?.lat, fix?.lon, following, recenter, state]);

  // Move the camera once for this search. GPS updates, layer changes and ordinary
  // pans never reframe a search, and a late map import cannot override Follow me.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !destination || controls.current.following) return;
    const bounds = destinationBounds(controls.current.net, destination);
    if (!bounds) return;
    const { clientWidth, clientHeight } = map.getContainer();
    // A whole-subdivision overview can span hundreds of kilometres. Restore
    // the user's previous GPS scale when leaving a sequence of searches.
    if (centered.current) followZoom.current ??= map.getZoom();
    map.fitBounds(bounds, {
      maxZoom: CLOSE_ZOOM + 2,
      padding: destinationPadding(clientWidth, clientHeight),
      duration: 0,
    });
  }, [destination, state]);

  return (
    <div class="map">
      <div class="map__frame">
        <div ref={host} class="map__canvas" role="region" aria-label={t('map.label')} />
        {state === 'loading' && <p class="map__status">{t('map.loading')}</p>}
        {state === 'failed' && <p class="map__status">{t('map.loadFailed')}</p>}
        <p class="map__attribution">
          {attributionOf(basemap && !basemapFailed).map((line, i) => (
            <span key={line}>
              {i > 0 && ' | '}
              {line}
            </span>
          ))}
          {' · '}
          {t('hud.notice')}
        </p>
      </div>
      {basemapFailed && (
        <p class="notice" role="status">
          {t('map.basemapFailed')}
        </p>
      )}

      {tap !== null && (
        <div class="map__tap" role="status">
          <button
            type="button"
            aria-label={t('hud.close')}
            onClick={() => {
              setTap(null);
            }}
          >
            ×
          </button>
          <h4>{tap.label}</h4>
          {tap.outside && <p>{t('map.tap.outside')}</p>}
          {!tap.outside && tap.rows.length === 0 && <p>{t('map.tap.none')}</p>}
          <ul class="plain">
            {tap.rows.map((row, i) => (
              <li key={i}>
                <strong>
                  {t('map.tap.row', { subdivision: row.subdivision, trackClass: row.trackClass })}
                </strong>
                <span class="map__company-name">{row.company}</span>
                {': '}
                {row.mpText ?? row.noMpText}
                <span class="muted"> · {row.offsetText}</span>
                {row.tierNote !== null && (
                  <span class="badge badge--unverified">{row.tierNote}</span>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
