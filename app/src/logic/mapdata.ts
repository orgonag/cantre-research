import { fromLocalM } from '@cantre/core';
import type { LatLon, NetworkAsset, NetworkView } from '@cantre/core';
import type {
  ExpressionSpecification,
  GeoJSONSourceSpecification,
  LayerSpecification,
  StyleSpecification,
} from 'maplibre-gl';
import { t } from '../i18n/index.js';
import { BASEMAP_ORIGIN } from './basemapHost.js';
import type { MapDestination, Pin } from './find.js';
import { assetCompanies, companiesOf, companyPaint } from './companies.js';

/**
 * What the map draws, built from the in-memory network (spec §7, §11).
 *
 * Display data is a COPY. The calculation geometry (`NetworkView`) is never altered and is never
 * simplified for drawing: MapLibre simplifies its own copy of these lines for display, while the
 * matcher keeps the full vertices (AGENTS.md: calculation geometry stays separate from display).
 * This module has no maplibre runtime import (types only), so it adds nothing to the app shell.
 *
 * Privacy (ruling P15): with the basemap off the map uses {@link offlineStyle}, an inline style
 * with only inline GeoJSON sources, no `glyphs`, no `sprite` and no symbol or text layer, so the
 * map has nothing to fetch. The default basemap loads {@link BASEMAP_STYLE_URL};
 * viewport requests can reveal the approximate area displayed.
 */

/** GeoJSON coordinate order: [longitude, latitude], degrees. */
type Coord = [number, number];

type Geometry =
  | { type: 'Point'; coordinates: Coord }
  | { type: 'LineString'; coordinates: Coord[] }
  | { type: 'Polygon'; coordinates: Coord[][] };

type Feature<P> = { type: 'Feature'; properties: P; geometry: Geometry };
export type Collection<P> = { type: 'FeatureCollection'; features: Feature<P>[] };

type CompanyProps = {
  companyIds: string[];
  companyLight: string;
  companyDark: string;
  shared: boolean;
};
export type TrackProps = CompanyProps & { kind: 'chain' | 'other'; subdivisionNid: string };
export type AssetProps = CompanyProps & { id: string; kind: string };
type NoProps = Record<string, never>;

export type DisplayData = {
  /** Chains (`kind: 'chain'`) and unchained segments (`kind: 'other'`: sidings, yards, spurs). */
  readonly tracks: Collection<TrackProps>;
};

const line = (pts: readonly LatLon[]): Coord[] => pts.map((p) => [p.lon, p.lat]);

const companyProps = (companies: ReturnType<typeof companiesOf>): CompanyProps => {
  const colour = companyPaint(companies);
  return {
    companyIds: companies.map((c) => c.id),
    companyLight: colour.light,
    companyDark: colour.dark,
    shared: companies.length > 1,
  };
};

/** Only the viewport list needs GeoJSON. Keep the raw national asset records in the network. */
export function assetPoints(
  net: NetworkView,
  visible: readonly NetworkAsset[],
): Collection<AssetProps> {
  return {
    type: 'FeatureCollection',
    features: visible.map((a) => ({
      type: 'Feature',
      properties: { id: a.id, kind: a.kind, ...companyProps([...assetCompanies(a, net)]) },
      geometry: { type: 'Point', coordinates: [a.at.lon, a.at.lat] },
    })),
  };
}

/**
 * Builds the GeoJSON for a network: one line per chain piece and per unchained segment (pieces of
 * a split chain stay separate, so a gap is never drawn as track). A line needs two points.
 */
function build(net: NetworkView): DisplayData {
  const tracks: Collection<TrackProps> = { type: 'FeatureCollection', features: [] };
  for (const c of net.chains) {
    if (c.pts.length >= 2) {
      tracks.features.push({
        type: 'Feature',
        properties: {
          kind: 'chain',
          subdivisionNid: c.subdivisionNid,
          ...companyProps(companiesOf(c.operators)),
        },
        geometry: { type: 'LineString', coordinates: line(c.pts) },
      });
    }
  }
  for (const s of net.segments) {
    if (s.pts.length >= 2) {
      tracks.features.push({
        type: 'Feature',
        properties: {
          kind: 'other',
          subdivisionNid: s.subdivisionNid,
          ...companyProps(companiesOf([s.operator])),
        },
        geometry: { type: 'LineString', coordinates: line(s.pts) },
      });
    }
  }
  return { tracks };
}

const cache = new WeakMap<NetworkView, DisplayData>();

/**
 * The display GeoJSON of a network, built once per network object (the national network has tens
 * of thousands of lines) and reused. The result shares nothing with the network, which is never
 * mutated.
 */
export function displayDataOf(net: NetworkView): DisplayData {
  let data = cache.get(net);
  if (data === undefined) {
    data = build(net);
    cache.set(net, data);
  }
  return data;
}

/** Vertices of the accuracy ring: 64 gives a radius error of 0.12 % (1 - cos(pi / 64)). */
const RING_STEPS = 64;

/**
 * The "you" marker and its accuracy circle from the last accepted fix (nothing is stored).
 * The ring is a circle of radius `accuracyM` metres in the local tangent plane at the fix
 * (`fromLocalM`), as a closed polygon; its radius error is under 0.2 % at these sizes. A zero or
 * non-finite accuracy draws no ring (the marker alone). Units: degrees in and out; metres radius.
 * The circle is the device's reported horizontal accuracy, not a bound on where the train is.
 */
export function youData(fix: (LatLon & { readonly accuracyM: number }) | null): {
  readonly point: Collection<NoProps>;
  readonly accuracy: Collection<NoProps>;
} {
  const point: Collection<NoProps> = { type: 'FeatureCollection', features: [] };
  const accuracy: Collection<NoProps> = { type: 'FeatureCollection', features: [] };
  if (fix === null) {
    return { point, accuracy };
  }
  point.features.push({
    type: 'Feature',
    properties: {},
    geometry: { type: 'Point', coordinates: [fix.lon, fix.lat] },
  });
  if (Number.isFinite(fix.accuracyM) && fix.accuracyM > 0) {
    const ring: Coord[] = [];
    for (let i = 0; i < RING_STEPS; i += 1) {
      const angle = (2 * Math.PI * i) / RING_STEPS; // radians
      const p = fromLocalM(
        fix,
        { x: fix.accuracyM * Math.cos(angle), y: fix.accuracyM * Math.sin(angle) },
        fix.lat,
      );
      ring.push([p.lon, p.lat]);
    }
    ring.push([...(ring[0] as Coord)]); // close the ring
    accuracy.features.push({
      type: 'Feature',
      properties: {},
      geometry: { type: 'Polygon', coordinates: [ring] },
    });
  }
  return { point, accuracy };
}

/** Coordinates and milepost lookups get rings. A whole subdivision has no invented centre pin. */
export function destinationPins(destination: MapDestination | null): readonly Pick<Pin, 'at'>[] {
  if (destination?.kind === 'coordinates') return [destination];
  return destination?.kind === 'milepost' ? destination.pins : [];
}

/** Geographic envelope in degrees, regardless of which operator the user has visible.
 * Scan all vertices, including bends and disconnected pieces, without concatenating lines. */
export function destinationBounds(
  net: NetworkView,
  destination: MapDestination,
): [Coord, Coord] | null {
  let west = Infinity,
    east = -Infinity,
    south = Infinity,
    north = -Infinity;
  const include = ({ lon, lat }: LatLon) => {
    west = Math.min(west, lon);
    east = Math.max(east, lon);
    south = Math.min(south, lat);
    north = Math.max(north, lat);
  };
  if (destination.kind === 'subdivision') {
    for (const pieces of [net.chains, net.segments]) {
      for (const piece of pieces) {
        if (piece.subdivisionNid === destination.option.nid) {
          for (const point of piece.pts) include(point);
        }
      }
    }
  } else {
    for (const pin of destinationPins(destination)) include(pin.at);
  }
  return west === Infinity
    ? null
    : [
        [west, south],
        [east, north],
      ];
}

/** Tell the user when the active railway filter hides part of the result. For an MP,
 * only the actual pin chains matter. A coordinate is independent of all track filters. */
export function destinationFiltered(
  net: NetworkView,
  destination: MapDestination | null,
  company: string,
): boolean {
  if (!company || !destination || destination.kind === 'coordinates') return false;
  const hidden = (operators: readonly string[]) =>
    !companiesOf(operators).some((c) => c.id === company);
  if (destination.kind === 'milepost') {
    return net.chains.some(
      (c) =>
        c.subdivisionNid === destination.option.nid &&
        destination.pins.some((p) => p.chainId === c.chainBaseId) &&
        hidden(c.operators),
    );
  }
  return displayDataOf(net).tracks.features.some(
    ({ properties }) =>
      properties.subdivisionNid === destination.option.nid &&
      !properties.companyIds.includes(company),
  );
}

/** CSS pixels for the search bar, controls and result card. Keep a positive map
 * area on short windows, where a full phone card would consume the whole height.
 * On a sideways phone they stand in a column that ends before the middle of the map:
 * keep that breakpoint in step with style.css. */
export function destinationPadding(width: number, height: number) {
  if (width >= 480 && height <= 500) {
    return { top: 32, left: Math.min(346, width / 2), right: 60, bottom: 90 };
  }
  return {
    top: Math.min(90, height * 0.2),
    left: 28,
    right: 58,
    bottom: Math.min(225, height * 0.45),
  };
}

/** The found locations of find-a-location, as points. */
export function pinsData(pins: readonly Pick<Pin, 'at'>[]): Collection<NoProps> {
  return {
    type: 'FeatureCollection',
    features: pins.map((p) => ({
      type: 'Feature',
      properties: {},
      geometry: { type: 'Point', coordinates: [p.at.lon, p.at.lat] },
    })),
  };
}

// ---------------------------------------------------------------------------------------------
// Style

/** The basemap style, on the only basemap host. Layers allows a persistent opt-out. */
export const BASEMAP_STYLE_URL = `${BASEMAP_ORIGIN}/styles/liberty`;

/**
 * True when the map may fetch `url`: from this app's own address (`page`) or the basemap host.
 * A style names the hosts of its tiles, letters and icons itself, so a changed style could send
 * the area on the screen to someone else. The page's security policy refuses that as well, but not
 * for a request that the map's worker makes by itself.
 */
export function allowedMapUrl(url: string, page: string): boolean {
  return [new URL(page).origin, BASEMAP_ORIGIN].includes(new URL(url, page).origin);
}

/** Source ids of the layers the app adds on top of whatever style is loaded. */
export const SOURCE = {
  tracks: 'cantre-tracks',
  assets: 'cantre-assets',
  accuracy: 'cantre-accuracy',
  you: 'cantre-you',
  pins: 'cantre-pins',
} as const;

/** An empty inline GeoJSON source. Data is set later with `setData`; there is no URL to fetch. */
const emptySource = (): GeoJSONSourceSpecification => ({
  type: 'geojson',
  data: { type: 'FeatureCollection', features: [] },
});

/** The app's own sources, all inline and empty. */
export function cantreSources(): Record<string, GeoJSONSourceSpecification> {
  return Object.fromEntries(Object.values(SOURCE).map((id) => [id, emptySource()]));
}

/**
 * Colours for light and dark. Each is chosen to stand out on the plain background and on the
 * light basemap; the halo (casing) keeps the line readable on either.
 */
const PALETTE = {
  light: { bg: '#f2f1ec', halo: '#ffffff', track: '#0b4f9e', other: '#6b6b6b', asset: '#b03a00' },
  dark: { bg: '#1a1a1a', halo: '#000000', track: '#8ab8f5', other: '#b0b0b0', asset: '#ffb37a' },
} as const;

/** The casing that sets lines and dots off from whatever is under them. */
export const haloOf = (dark: boolean): string => (dark ? PALETTE.dark : PALETTE.light).halo;

/** Which tracks each line style draws. Every track has exactly one. */
const TRACK_STYLES: Readonly<
  Record<'tracks-other' | 'tracks-chain' | 'tracks-shared', ExpressionSpecification>
> = {
  'tracks-other': ['==', ['get', 'kind'], 'other'],
  'tracks-chain': ['all', ['==', ['get', 'kind'], 'chain'], ['!', ['get', 'shared']]],
  'tracks-shared': ['all', ['==', ['get', 'kind'], 'chain'], ['get', 'shared']],
};

/**
 * The filters of the track layers when only the tracks of `company` are shown, or of every company
 * when it is empty. `null` draws all of them: the casing lies under each line style.
 */
export function trackFilters(
  company: string,
): readonly (readonly [layer: string, filter: ExpressionSpecification | null])[] {
  const theirs: ExpressionSpecification | null = company
    ? ['in', company, ['get', 'companyIds']]
    : null;
  return [
    ['tracks-halo', theirs],
    ...Object.entries(TRACK_STYLES).map(
      ([layer, style]): readonly [string, ExpressionSpecification] => [
        layer,
        theirs ? ['all', style, theirs] : style,
      ],
    ),
  ];
}

/**
 * The app's layers. Tracks are lines, assets are circles, the fix is a circle with an accuracy
 * fill, found locations are rings. There is NO symbol layer and no text: drawing text needs a
 * glyph server (a request outside the privacy allowlist, ruling P15), so assets are identified
 * in the list and in the tap result, not by labels on the map.
 */
export function cantreLayers(dark: boolean): LayerSpecification[] {
  const c = dark ? PALETTE.dark : PALETTE.light;
  const colour = ['get', dark ? 'companyDark' : 'companyLight'] as const;
  return [
    {
      // A contrasting casing leaves the original company colour and dashed lines visible.
      id: 'tracks-destination',
      type: 'line',
      source: SOURCE.tracks,
      filter: ['literal', false],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': c.asset, 'line-width': 10, 'line-opacity': 0.85 },
    },
    {
      id: 'tracks-halo',
      type: 'line',
      source: SOURCE.tracks,
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': c.halo, 'line-width': 5, 'line-opacity': 0.75 },
    },
    {
      id: 'tracks-other',
      type: 'line',
      source: SOURCE.tracks,
      filter: TRACK_STYLES['tracks-other'],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': [...colour], 'line-width': 2, 'line-dasharray': [2, 1.5] },
    },
    {
      id: 'tracks-chain',
      type: 'line',
      source: SOURCE.tracks,
      filter: TRACK_STYLES['tracks-chain'],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': [...colour], 'line-width': 3 },
    },
    {
      id: 'tracks-shared',
      type: 'line',
      source: SOURCE.tracks,
      filter: TRACK_STYLES['tracks-shared'],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': [...colour], 'line-width': 3, 'line-dasharray': [3, 1.5] },
    },
    {
      id: 'assets',
      type: 'circle',
      source: SOURCE.assets,
      minzoom: 9,
      paint: {
        'circle-radius': 5,
        'circle-color': [...colour],
        'circle-stroke-color': c.halo,
        'circle-stroke-width': 2,
      },
    },
    {
      id: 'accuracy-fill',
      type: 'fill',
      source: SOURCE.accuracy,
      paint: { 'fill-color': c.track, 'fill-opacity': 0.15 },
    },
    {
      id: 'accuracy-line',
      type: 'line',
      source: SOURCE.accuracy,
      paint: { 'line-color': c.track, 'line-width': 1.5, 'line-dasharray': [3, 2] },
    },
    {
      id: 'you',
      type: 'circle',
      source: SOURCE.you,
      paint: {
        'circle-radius': 8,
        'circle-color': c.track,
        'circle-stroke-color': c.halo,
        'circle-stroke-width': 3,
      },
    },
    {
      id: 'pins',
      type: 'circle',
      source: SOURCE.pins,
      paint: {
        'circle-radius': 13,
        'circle-color': 'rgba(0,0,0,0)',
        'circle-stroke-color': c.asset,
        'circle-stroke-width': 4,
      },
    },
  ];
}

/**
 * The style used while the basemap is off (ruling P15): a plain background plus the app's own
 * inline sources and layers. No `glyphs`, no `sprite`, no URL, no symbol or text layer.
 */
export function offlineStyle(dark: boolean): StyleSpecification {
  return {
    version: 8,
    sources: cantreSources(),
    layers: [
      {
        // Not the usual 'background': basemap styles use that name, and `themePaint` must only
        // recolour the app's own.
        id: 'cantre-background',
        type: 'background',
        paint: { 'background-color': (dark ? PALETTE.dark : PALETTE.light).bg },
      },
      ...cantreLayers(dark),
    ],
  };
}

/**
 * Every colour of the app's own layers in one theme, as [layer id, paint property, value]: what
 * has to change on an open map when the phone switches between light and dark.
 */
export function themePaint(
  dark: boolean,
): readonly (readonly [layer: string, name: string, value: unknown])[] {
  return offlineStyle(dark).layers.flatMap((layer) =>
    Object.entries(layer.paint ?? {})
      .filter(([name]) => name.endsWith('-color'))
      .map(([name, value]: [string, unknown]) => [layer.id, name, value] as const),
  );
}

/** One credit: its text, and the licence or source page it links to. */
export type Credit = { readonly text: string; readonly href: string };

/**
 * The credits for the map corner and About: the Open Government Licence always (both rail
 * sources use it), and the basemap's while it is on. The wording and the links are what the
 * licences ask for; OpenMapTiles and OpenStreetMap require theirs, OpenFreeMap asks for one.
 */
export function attributionOf(basemap: boolean): readonly Credit[] {
  const rail = { text: t('map.attribution.ogl'), href: t('map.attribution.oglUrl') };
  return basemap
    ? [
        rail,
        { text: 'OpenFreeMap', href: 'https://openfreemap.org/' },
        { text: '© OpenMapTiles', href: 'https://www.openmaptiles.org/' },
        { text: t('map.attribution.osm'), href: 'https://www.openstreetmap.org/copyright' },
      ]
    : [rail];
}
