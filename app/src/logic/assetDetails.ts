import type { NetworkAsset, NetworkView } from '@cantre/core';
import type { AssetDetails } from '@cantre/data-client';
import { getLang, t } from '../i18n/index.js';
import type { MessageKey } from '../i18n/index.js';
import { lineName } from './tracks.js';

/** Public NRWN column labels. Preserve source values; an unknown warning system
 * is not evidence that a crossing has no warnings. See schema_nrwn.py and NRWN docs. */
const LABELS: Readonly<Record<string, MessageKey>> = {
  CROSACCES: 'feature.access',
  TCID: 'feature.tcid',
  CROSSINTYP: 'feature.crossingType',
  LEVELCROSS: 'feature.grade',
  WARNINGSYS: 'feature.warnings',
  ROADCLASS: 'feature.roadClass',
  CROSSTYPNM: 'feature.crossedName',
  ROUTENUMBE: 'feature.routeNumber',
  STNENNAME: 'feature.stationName',
  STNTYPE: 'feature.stationType',
  STNUSR1ENA: 'feature.stationUser',
  STRUCTYPE: 'feature.structureType',
  STRUENNAME: 'feature.structureName',
};
/** Columns filled from a fixed list of English codes. The others hold names and numbers. */
export const CODED = new Set([
  'CROSACCES',
  'CROSSINTYP',
  'LEVELCROSS',
  'WARNINGSYS',
  'ROADCLASS',
  'STNTYPE',
  'STRUCTYPE',
]);

/**
 * What the published codes mean, from the NRWN feature catalogue (edition 1.0, 2012; checked on
 * 2026-12-24): lists `WarningType`, `CrossingLevel` and `CrossingType`, in English at
 * https://ftp.maps.canada.ca/pub/nrcan_rncan/vector/geobase_nrwn_rfn/doc/GeoBase_nrwn_en_Catalogue.pdf
 * and in French in GeoBase_rfn_fr_Catalogue.pdf next to it.
 */
const WARNINGS: Readonly<Record<string, MessageKey>> = {
  FLB: 'warning.flb',
  FLBG: 'warning.flbg',
  SRCS: 'warning.srcs',
  'SRCS and Stop': 'warning.srcsStop',
  Stop: 'warning.stop',
  'Traffic Signal': 'warning.trafficSignal',
  'Closed Gate': 'warning.closedGate',
  "Walk Don't Walk": 'warning.walk',
};
const CROSSED: Readonly<Record<string, MessageKey>> = {
  Road: 'crossing.road',
  Trail: 'crossing.trail',
  Hydrographic: 'crossing.water',
  Track: 'crossing.track',
};

export type FeatureField = {
  readonly key: string;
  readonly label: string;
  /** As published. */
  readonly value: string;
  /** The value is one of the source's English codes. */
  readonly coded: boolean;
  /** What a warning code stands for, or null. */
  readonly meaning: string | null;
};
export function featureFields(attrs: readonly (readonly [string, string])[]): FeatureField[] {
  return attrs.flatMap(([key, value]) => {
    const label = LABELS[key];
    if (!label || ['', 'None', '-1'].includes(value.trim())) return [];
    const warning = key === 'WARNINGSYS' ? WARNINGS[value] : undefined;
    const meaning = warning === undefined ? null : t(warning);
    return [{ key, label: t(label), value, coded: CODED.has(key), meaning }];
  });
}

/**
 * The kind of an asset in words. One crossing in three is not a level crossing: `LEVELCROSS` gives
 * the track's level, "Over" being "Track passes over the infrastructure". Until the record is
 * loaded, or when it gives another level, a crossing is only called that.
 */
export function kindText(asset: NetworkAsset, details: AssetDetails | null): string {
  const attrs = details?.[asset.id]?.attrs ?? {};
  const type = attrs['CROSSINTYP'] ?? '';
  const what = t(CROSSED[type] ?? 'crossing.other');
  if (asset.kind === 'crossing') {
    if (attrs['LEVELCROSS'] === 'Over') return t('crossing.over', { what });
    if (attrs['LEVELCROSS'] === 'Under') return t('crossing.under', { what });
    if (attrs['LEVELCROSS'] === 'At Grade') {
      return type === 'Road' ? t('crossing.level') : t('crossing.levelWith', { what });
    }
  }
  return t(`asset.kind.${asset.kind}`);
}

/** Its own name, the name of the road it crosses or that road's number, as recorded, or null. */
function nameOf(asset: NetworkAsset, details: AssetDetails | null): string | null {
  const attrs = details?.[asset.id]?.attrs ?? {};
  const route = attrs['ROUTENUMBE'];
  return (
    asset.name ??
    attrs['CROSSTYPNM'] ??
    (route === undefined ? null : t('crossing.route', { number: route }))
  );
}

export function assetTitle(asset: NetworkAsset, details: AssetDetails | null): string {
  return nameOf(asset, details) ?? kindText(asset, details);
}

/** One line that tells an asset from its neighbours: name, kind, subdivision and milepost. */
export function assetRow(
  asset: NetworkAsset,
  net: NetworkView,
  details: AssetDetails | null,
): string {
  const places = featureLocations(asset, net);
  // The posted milepost comes first in `places`. A calculated one is called that.
  const place = places.find((p) => p.mileposts.length > 0) ?? places[0];
  const mp = place?.mileposts[0]?.value;
  let milepost: string | null = null;
  if (mp !== undefined) {
    const value = new Intl.NumberFormat(getLang(), { maximumFractionDigits: 2 }).format(mp);
    milepost =
      asset.posted === null
        ? t('asset.derived', { value })
        : asset.posted.tier === 'unverified'
          ? t('asset.postedNote', { value, note: t('asset.note.unverified') })
          : t('card.mp', { value });
  }
  return [nameOf(asset, details), kindText(asset, details), place?.subdivision, milepost]
    .filter((part) => part !== null && part !== undefined)
    .join(' · ');
}

const namesCache = new WeakMap<NetworkView, ReadonlyMap<string, string>>();
/** Subdivision names by id, built once per dataset: the asset list asks for up to 100. */
function subdivisionNames(net: NetworkView): ReadonlyMap<string, string> {
  const cached = namesCache.get(net);
  if (cached) return cached;
  // A chain's name goes before an unconnected track's. (`toReversed` would need Chrome 110.)
  const names = new Map(
    [...net.segments, ...[...net.chains].reverse()].map(
      (line) => [line.subdivisionNid, line.subdivisionName] as const,
    ),
  );
  namesCache.set(net, names);
  return names;
}

const nameOrNone = (name: string | undefined): string =>
  name === undefined ? t('feature.notRecorded') : lineName(name);

export type FeatureLocation = {
  key: string;
  subdivision: string;
  mileposts: { value: number; label: string }[];
};
/** Use explicit asset associations only, never the phone's route or nearest-track
 * projection. Published mileage stays attached to its own subdivision. Derived
 * mileage is the pipeline's calibrated value in miles, not a surveyed posting. */
export function featureLocations(asset: NetworkAsset, net: NetworkView): FeatureLocation[] {
  const groups = new Map<string, FeatureLocation>();
  const add = (key: string, name: string, value: number | null, label: string) => {
    let row = groups.get(key);
    if (!row) {
      row = { key, subdivision: name, mileposts: [] };
      groups.set(key, row);
    }
    if (value !== null && !row.mileposts.some((m) => m.value === value && m.label === label))
      row.mileposts.push({ value, label });
  };
  if (asset.posted) {
    const posted = asset.posted;
    add(
      posted.subdivisionNid,
      nameOrNone(subdivisionNames(net).get(posted.subdivisionNid)),
      posted.mp,
      t(
        posted.tier === 'posted'
          ? 'feature.publishedMp'
          : posted.tier === 'tc'
            ? 'feature.tcMp'
            : 'feature.unverifiedMp',
      ),
    );
  }
  for (const position of asset.positions) {
    const chain = net.chains.find((c) => c.chainBaseId === position.chainId);
    add(
      chain?.subdivisionNid ?? position.chainId,
      nameOrNone(chain?.subdivisionName),
      position.derivedMp,
      t('feature.calculatedMp'),
    );
  }
  return [...groups.values()];
}
