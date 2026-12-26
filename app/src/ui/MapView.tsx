import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { AssetKind, LatLon, NetworkAsset, NetworkView } from '@cantre/core';
import type {
  ExpressionSpecification,
  GeoJSONSource,
  Map as MapLibreMap,
  MapMovementEvent,
} from 'maplibre-gl';
import { ASSET_KINDS, nearestMarker, visibleAssets } from '../logic/visibleAssets.js';
import { getLang, t } from '../i18n/index.js';
import { Credits } from './Credits.js';
import { presentTap } from '../logic/find.js';
import type { MapDestination } from '../logic/find.js';
import { assetCompanies } from '../logic/companies.js';
import type { Settings } from '../logic/settings.js';
import {
  BASEMAP_STYLE_URL,
  SOURCE,
  allowedMapUrl,
  assetPoints,
  cantreLayers,
  cantreSources,
  destinationBounds,
  destinationPadding,
  destinationPins,
  displayDataOf,
  haloOf,
  offlineStyle,
  pinsData,
  themePaint,
  trackFilters,
  youData,
} from '../logic/mapdata.js';
import { tileLoader } from '../logic/tileLoader.js';
import { onResume } from '../logic/visibility.js';
import { fromMapLibrary, loadMapLibrary } from './mapLibrary.js';
import { useHeight } from './useHeight.js';

/** The last accepted GPS fix, for the "you" marker. Held by the session only; nothing is stored. */
export type YouFix = LatLon & { readonly accuracyM: number };

/** What the map says about itself, and how to ask for the missing files again. */
export type MapMessage = {
  readonly text: 'map.loading' | 'map.loadFailed' | 'map.basemapFailed';
  readonly retry?: () => void;
};

type SourceData = Parameters<GeoJSONSource['setData']>[0];

/** Opening view when there is no fix: all of Canada, degrees [lon, lat] and zoom level. */
const CANADA_CENTER: [number, number] = [-96, 56];
const CANADA_ZOOM = 3;
/** How long the basemap's style, and then the lists of its tiles, may each take before the map
 * falls back to the plain background. */
const BASEMAP_TIMEOUT_MS = 10_000;

/** Stands in front of a tile's address, so that the library asks the app for it (tileLoader.ts). */
const TILE_SCHEME = 'cantre-tile';

/** What the library says about something that failed. `url` names the file when one did not come. */
type Failure = {
  readonly sourceId?: string;
  readonly tile?: object;
  readonly error: { readonly url?: string };
};

/** Zoom for a fix or a found location (about a 5 km view). */
const CLOSE_ZOOM = 12;
/** A tap is answered after this wait (ms), because it can be the first half of a double tap. */
const DOUBLE_TAP_MS = 300;

const darkTheme = (): MediaQueryList | null =>
  typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: dark)') : null;
const prefersDark = (): boolean => darkTheme()?.matches === true;

/** True when two fingers moved the map. A pinch also drags it, because its midpoint drifts. */
function twoFingers({ originalEvent }: MapMovementEvent): boolean {
  return (
    originalEvent !== undefined && 'touches' in originalEvent && originalEvent.touches.length > 1
  );
}

/**
 * The map (spec §7, §11). MapLibre GL JS is loaded by itself (mapLibrary.ts): the counter and the
 * GPS start without waiting for it.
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
 *
 * The map stays north-up and flat: there is no control that would straighten it again. A map or
 * basemap file that does not arrive is said on the screen (`onMessage`), with a retry, and is
 * asked for again when the connection returns.
 */
export function MapView(props: {
  readonly net: NetworkView;
  readonly fix: YouFix | null;
  readonly destination: MapDestination | null;
  readonly onMessage?: (message: MapMessage | null) => void;
  readonly onInspect?: (inspecting: boolean) => void;
  readonly basemap: boolean;
  readonly kinds?: readonly AssetKind[];
  readonly company?: string;
  readonly units: Settings['units'];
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
  const applied = useRef(false);
  const host = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading');
  /** Counts the attempts to load the map. */
  const [attempt, setAttempt] = useState(0);
  const retryMap = (): void => {
    setState('loading');
    setAttempt((n) => n + 1);
  };
  // The tapped spot only. Its card is worked out when it is drawn, so it follows the language.
  const [tapAt, setTapAt] = useState<LatLon | null>(null);
  const lang = getLang();
  const tap = useMemo(
    () => (tapAt === null ? null : presentTap(net, tapAt, props.units, props.company)),
    [tapAt, net, props.units, props.company, lang],
  );
  const [basemapFailed, setBasemapFailed] = useState(false);
  useEffect(() => {
    controls.current.onMessage?.(
      state === 'loading'
        ? { text: 'map.loading' }
        : state === 'failed'
          ? { text: 'map.loadFailed', retry: retryMap }
          : basemapFailed
            ? { text: 'map.basemapFailed', retry: retryBasemap }
            : null,
    );
  }, [state, basemapFailed]);
  useEffect(() => {
    controls.current.onInspect?.(tapAt !== null);
  }, [tapAt]);

  // The credits take one to four lines, by language, width and basemap. The layout stands on top
  // of them.
  const credits = useRef<HTMLParagraphElement>(null);
  useHeight(credits, '--credits');

  // Basemap watch. The app's own layers are added to the remote style only after it loads, so a
  // failed or slow style fetch would leave the map empty. The library then asks once for the list
  // of tiles of each source, and without it no road is ever drawn. An error or a timeout in one of
  // these two steps switches to the offline style, so tracks always draw, and says so.
  // `sources` are the basemap's own, known once its style has arrived. They also tell that style
  // from the offline one, whose "loaded" event can come after the basemap has been asked for.
  // `changed` says that a style was set since the drawing surface was last taken away.
  const watch = useRef<{
    basemap: boolean;
    sources: readonly string[] | null;
    awaiting: 'style' | 'lists' | null;
    timer: ReturnType<typeof setTimeout> | null;
    changed: boolean;
  }>({ basemap: false, sources: null, awaiting: null, timer: null, changed: false });
  const stopTimer = (): void => {
    if (watch.current.timer !== null) {
      clearTimeout(watch.current.timer);
      watch.current.timer = null;
    }
  };
  const tiles = useMemo(() => tileLoader(), []);
  /** The library changes only what differs, so the tracks do not blink. When it stopped halfway in
   * a style that has arrived, as at a part that it does not know, it says nothing and can draw
   * nothing. Then it has to begin again. */
  const dropBasemap = (map: MapLibreMap): void => {
    const unfinished = watch.current.awaiting === 'style' && watch.current.sources !== null;
    watch.current.basemap = false;
    watch.current.changed = true;
    waitFor(map, null);
    map.setStyle(offlineStyle(prefersDark()), { diff: !unfinished });
    // The library cancels its requests, but not those of a worker that the browser has ended.
    tiles.stop();
  };
  const fallBack = (map: MapLibreMap): void => {
    if (!watch.current.basemap) return;
    dropBasemap(map);
    setBasemapFailed(true);
  };
  /** The time runs only while the page is seen: a hidden page draws nothing, and the library
   * needs a drawn frame to finish a style. */
  const startTimer = (map: MapLibreMap): void => {
    stopTimer();
    if (document.visibilityState === 'hidden') return;
    watch.current.timer = setTimeout(() => {
      fallBack(map);
    }, BASEMAP_TIMEOUT_MS);
  };
  const waitFor = (map: MapLibreMap, step: 'style' | 'lists' | null): void => {
    watch.current.awaiting = step;
    if (step === null) stopTimer();
    else startTimer(map);
  };
  const listsMissing = (map: MapLibreMap): boolean =>
    watch.current.sources?.some((id) => map.getSource(id)?.loaded() === false) === true;
  useEffect(() => {
    const change = (): void => {
      if (mapRef.current && watch.current.awaiting !== null) startTimer(mapRef.current);
    };
    document.addEventListener('visibilitychange', change);
    return () => {
      document.removeEventListener('visibilitychange', change);
    };
  }, []);
  const showBasemap = (map: MapLibreMap): void => {
    setBasemapFailed(false);
    watch.current.basemap = true;
    watch.current.changed = true;
    watch.current.sources = null;
    waitFor(map, 'style');
    map.setStyle(BASEMAP_STYLE_URL, {
      transformStyle: (_previous, next) => {
        watch.current.sources = Object.keys(next.sources);
        return {
          ...next,
          sources: { ...next.sources, ...cantreSources() },
          layers: [...next.layers, ...cantreLayers(prefersDark())],
        };
      },
    });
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
    for (const [layer, filter] of trackFilters(controls.current.company ?? '')) {
      if (map.getLayer(layer)) map.setFilter(layer, filter);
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
    // The other rings keep the theme's colour, which sets the dots off from the basemap.
    const ring = haloOf(prefersDark());
    map.setPaintProperty('assets', 'circle-stroke-color', ['case', selected, '#32d9a1', ring]);
  };
  /** Recolours the app's own layers after the phone switched between light and dark. */
  const applyTheme = (map: MapLibreMap): void => {
    for (const [layer, name, value] of themePaint(prefersDark())) {
      if (map.getLayer(layer)) map.setPaintProperty(layer, name as 'line-color', value as string);
    }
    highlightAsset(map);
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
    // Moving the camera would stop a zoom that is under way. The map catches up when it ends.
    if (!fix || !following || map.isZooming()) return;
    // In the middle, which the layout keeps free (style.css).
    map.easeTo({
      center: [fix.lon, fix.lat],
      zoom: centered.current ? (followZoom.current ?? map.getZoom()) : CLOSE_ZOOM,
      duration: 0,
    });
    centered.current = true;
    followZoom.current = null;
  };

  /** Ends the map, and forgets what it showed: the next one starts from the beginning. */
  const removeMap = (): void => {
    const map = mapRef.current;
    mapRef.current = null;
    stopTimer();
    tiles.stop();
    watch.current = { basemap: false, sources: null, awaiting: null, timer: null, changed: false };
    applied.current = false;
    centered.current = false;
    followZoom.current = null;
    try {
      map?.remove();
    } catch {
      // A broken library can fail here too. The next map needs an empty place.
      host.current?.replaceChildren();
    }
  };

  // An error that the library does not catch leaves a half-drawn picture, and the next one would
  // most likely end the same way. So the basemap goes first, because its style can change any day,
  // and after a second error the map. The counter never waits for either.
  const giveUp = (map: MapLibreMap): void => {
    if (watch.current.basemap) {
      try {
        fallBack(map);
        return;
      } catch {
        // The plain background fails as well.
      }
    }
    setState('failed');
    removeMap();
  };
  /** Every call of the library that does not come from one of its own events. */
  const withMap = (work: (map: MapLibreMap) => void): void => {
    const map = mapRef.current;
    if (map === null) return;
    try {
      work(map);
    } catch (error) {
      if (!fromMapLibrary({ reason: error })) throw error;
      giveUp(map);
    }
  };

  // Create the map: once, and again on a retry after it failed.
  useEffect(() => {
    const element = host.current;
    if (element === null) {
      return undefined;
    }
    const life = { cancelled: false };
    // A double tap, and a tap followed by a slide, zoom the map. They read nothing, and the map
    // keeps following. So the answer to a tap waits, and a new press cancels it. Also one beside
    // the map: the answer would close the sheet that a button has just opened.
    let answer: ReturnType<typeof setTimeout> | undefined;
    const cancel = (): void => {
      clearTimeout(answer);
    };
    const presses = ['pointerdown', 'click'] as const; // a key on a button makes a click only
    for (const press of presses) window.addEventListener(press, cancel, true);
    void (async () => {
      try {
        const maplibre = await loadMapLibrary();
        if (life.cancelled) {
          return;
        }
        maplibre.addProtocol(TILE_SCHEME, async ({ url, headers }, { signal }) => {
          const address = url.slice(TILE_SCHEME.length + 3); // without "cantre-tile://"
          const tile = await tiles.load(address, headers as Record<string, string>, signal);
          // For the library this is the answer that it would have had itself.
          if ('status' in tile)
            throw new maplibre.AJAXError(tile.status, tile.statusText, address, new Blob());
          return tile;
        });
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
          // Every request of the library and its worker passes here. A refused one counts as a
          // file that could not be loaded.
          transformRequest: (url, type) => {
            if (!allowedMapUrl(url, location.href)) throw new Error('map request refused');
            return { url: type === 'Tile' ? `${TILE_SCHEME}://${url}` : url };
          },
          // No device-location control: the map never asks for the position itself.
          dragRotate: false,
          touchPitch: false,
          maxPitch: 0,
        });
        map.touchZoomRotate.disableRotation();
        map.keyboard.disableRotation();
        map.addControl(new maplibre.NavigationControl({ showCompass: false }), 'bottom-right');
        mapRef.current = map;
        map.on('resize', () => {
          followFix(map);
        });
        map.on('style.load', () => {
          try {
            const { basemap: shown, sources } = watch.current;
            if (shown && sources) waitFor(map, listsMissing(map) ? 'lists' : null);
            // The library builds the style again after the browser took the page's graphics memory
            // or ended its workers. The phone can have changed its theme since then.
            applyTheme(map);
            pushAll(map);
          } catch (error) {
            reportError(error); // The library would drop it without a word.
          }
        });
        map.on('sourcedata', () => {
          if (watch.current.awaiting === 'lists' && !listsMissing(map)) waitFor(map, null);
        });
        // The browser took the page's graphics memory or ended the library's workers. The map is
        // built again and asks for its tiles again, so nobody waits for the old requests.
        map.on('webglcontextlost', () => {
          tiles.stop();
          watch.current.changed = false;
        });
        // The library builds the map again with the style that it had. It drops the request for one
        // that was on its way, and of several changes in between it knows only the first. Without
        // this, roads that were turned on and off again would be asked for all the same.
        map.on('webglcontextrestored', () => {
          const { basemap: shown, awaiting, changed } = watch.current;
          if (!changed && awaiting !== 'style') return;
          if (shown) showBasemap(map);
          else dropBasemap(map);
        });
        // An error before the basemap's style has loaded is a failed basemap, unless it names
        // another file: that request is left from an earlier attempt. An error about the list of
        // tiles of one of its sources is one too. One bad tile leaves the map as it is.
        map.on('error', (event) => {
          const { sourceId, tile, error } = event as Failure;
          const { awaiting, sources } = watch.current;
          const noStyle =
            awaiting === 'style' && (error.url === undefined || error.url === BASEMAP_STYLE_URL);
          const noList = sourceId !== undefined && sources?.includes(sourceId) === true;
          if (tile === undefined && (noStyle || noList)) fallBack(map);
        });
        // One finger explores. Zooming keeps following, so after it the fix goes back to its
        // place, also when two fingers pushed the map aside.
        map.on('dragstart', (event) => {
          if (event.originalEvent && !twoFingers(event)) controls.current.onExplore?.();
        });
        map.on('boxzoomend', () => {
          controls.current.onExplore?.();
        });
        map.on('dragend', () => {
          followFix(map);
        });
        map.on('zoomend', () => {
          followFix(map);
        });
        map.on('movestart', (event) => {
          if (
            event.originalEvent instanceof KeyboardEvent &&
            !event.originalEvent.shiftKey &&
            ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.originalEvent.key)
          ) {
            controls.current.onExplore?.();
          }
        });
        map.on('moveend', () => {
          if (map.getSource(SOURCE.assets)) pushAssets(map);
        });
        map.on('click', (event) => {
          if (event.originalEvent.detail > 1) return; // the second half of a double click
          // A small screen-space target helps fingers without choosing by render order.
          const hits = map.getLayer('assets')
            ? map.queryRenderedFeatures(
                [
                  [event.point.x - 14, event.point.y - 14],
                  [event.point.x + 14, event.point.y + 14],
                ],
                { layers: ['assets'] },
              )
            : [];
          const id = nearestMarker(hits, (at) => {
            const point = map.project(at);
            return Math.hypot(point.x - event.point.x, point.y - event.point.y);
          });
          const { lat, lng: lon } = event.lngLat;
          answer = setTimeout(() => {
            controls.current.onExplore?.();
            if (id !== null) {
              setTapAt(null);
              controls.current.onAssetTap?.(id);
              return;
            }
            controls.current.onMapTap?.();
            // Before the rail data is here there is nothing to read, so no card says "no track".
            setTapAt(controls.current.net.datasetVersion === '' ? null : { lat, lon });
          }, DOUBLE_TAP_MS);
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
      cancel();
      for (const press of presses) window.removeEventListener(press, cancel, true);
      removeMap();
    };
    // `pushAll` reads refs only; the map is created once per attempt.
  }, [attempt]);

  // Errors in the library's own frames and events. A failed promise of the library stops no
  // drawing, so that one is left alone.
  useEffect(() => {
    const broken = (event: ErrorEvent): void => {
      if (mapRef.current !== null && fromMapLibrary(event)) giveUp(mapRef.current);
    };
    window.addEventListener('error', broken);
    return () => {
      window.removeEventListener('error', broken);
    };
  }, []);

  // Apply the basemap setting to the map: once it exists (it starts with the offline style, so
  // `applied` starts false) and on every later toggle. `applied` records what the map shows, so
  // it is not touched before the map exists: the effect runs again when `state` turns 'ready'.
  // The app's own sources and layers are put back on top of the new style, and their data is
  // pushed again on `style.load`.
  useEffect(() => {
    withMap((map) => {
      if (applied.current === basemap) return;
      applied.current = basemap;
      if (basemap) {
        showBasemap(map);
      } else {
        setBasemapFailed(false);
        dropBasemap(map);
      }
    });
  }, [basemap, state]);

  const retryBasemap = (): void => {
    withMap(showBasemap);
  };
  // What could not be loaded is asked for once more each time the connection returns.
  useEffect(() => {
    const again = (): void => {
      if (state === 'failed') retryMap();
      else if (basemapFailed) retryBasemap();
      else tiles.again();
    };
    window.addEventListener('online', again);
    return () => {
      window.removeEventListener('online', again);
    };
  }, [state, basemapFailed]);
  useEffect(() => {
    return onResume(document, tiles.again);
  }, []);

  useEffect(() => {
    const theme = darkTheme();
    const change = (): void => {
      withMap(applyTheme);
    };
    theme?.addEventListener('change', change);
    return () => {
      theme?.removeEventListener('change', change);
    };
  }, []);

  // MapLibre names its own parts in English. Its `locale` option is read only when the map is
  // created, and the language can change while the map stays open, so the names are set here.
  useEffect(() => {
    withMap((map) => {
      map.getCanvas().setAttribute('aria-label', t('map.canvas'));
    });
    const buttons = { 'zoom-in': t('map.zoomIn'), 'zoom-out': t('map.zoomOut') };
    for (const [name, label] of Object.entries(buttons)) {
      const button = host.current?.querySelector(`.maplibregl-ctrl-${name}`);
      button?.setAttribute('aria-label', label);
      button?.setAttribute('title', label);
    }
  }, [lang, state]);

  // New network: redraw the tracks and assets (large; only when the network object changes).
  useEffect(() => {
    withMap(pushNetwork);
  }, [net, state]);
  // A reading of data that was removed or replaced goes with it.
  useEffect(() => {
    setTapAt(null);
  }, [net]);

  useEffect(() => {
    withMap(pushAssets);
  }, [props.kinds, following, state]);

  useEffect(() => {
    withMap((map) => {
      filterTracks(map);
      pushAssets(map);
    });
    setTapAt(null);
  }, [props.company, state]);

  useEffect(() => {
    withMap(highlightAsset);
  }, [props.selectedAsset, state]);

  useEffect(() => {
    if (following || destination) setTapAt(null);
  }, [following, recenter, destination]);

  // A new fix: redraw the small layers. Keyed on the numbers, so a fresh object
  // with the same values does not redraw.
  useEffect(() => {
    withMap(pushMarkers);
  }, [fix?.lat, fix?.lon, fix?.accuracyM, state]);

  useEffect(() => {
    withMap(pushDestination);
  }, [destination, props.company, state]);

  // Follow only accepted, fresh fixes. Panning pauses following; zoom does not.
  useEffect(() => {
    withMap(followFix);
  }, [fix?.lat, fix?.lon, following, recenter, state]);

  // Move the camera once for this search. GPS updates, layer changes and ordinary
  // pans never reframe a search, and a late map import cannot override Follow me.
  useEffect(() => {
    withMap((map) => {
      if (!destination || controls.current.following) return;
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
    });
  }, [destination, state]);

  return (
    <div class="map">
      <div class="map__frame">
        <div ref={host} class="map__canvas" role="region" aria-label={t('map.label')} />
        <p class="map__attribution" ref={credits}>
          <Credits basemap={basemap && !basemapFailed} />
          {' · '}
          {t('app.footer')}
        </p>
      </div>
      {tap !== null && (
        <div class="map__tap" role="status">
          <div class="map__tap-body">
            <h4>{tap.label}</h4>
            {tap.outside && <p>{t('map.tap.outside')}</p>}
            {!tap.outside && tap.rows.length === 0 && <p>{t('map.tap.none')}</p>}
            <ul class="plain">
              {tap.rows.map((row, i) => (
                <li key={i}>
                  <strong>
                    {row.subdivision}, <span lang="en">{row.trackClass}</span>
                  </strong>
                  <span class="map__company-name">{row.company}</span>
                  <div class="map__tap-mp">
                    {row.mpText ?? row.noMpText}
                    <span class="muted"> · {row.offsetText}</span>
                  </div>
                  {row.tierNote !== null && (
                    <span class="badge badge--unverified">{row.tierNote}</span>
                  )}
                </li>
              ))}
            </ul>
          </div>
          <button
            type="button"
            aria-label={t('hud.close')}
            onClick={() => {
              setTapAt(null);
            }}
          >
            ×
          </button>
        </div>
      )}
    </div>
  );
}
