import type { AssetKind, LatLon, NetworkAsset } from '@cantre/core';

export const ASSET_KINDS: readonly AssetKind[] = [
  'crossing',
  'bridge',
  'moveableBridge',
  'tunnel',
  'culvert',
  'station',
  'diamond',
];
export const DEFAULT_ASSET_KINDS: readonly AssetKind[] = ['crossing', 'bridge', 'moveableBridge'];
export type ViewBounds = { west: number; east: number; south: number; north: number };
/** Bound both map markers and their accessible list to the same nearest 100 items.
 * Haversine's dimensionless half-chord is monotonic with great-circle distance. It
 * ranks points without converting to metres; no mileage or rail match uses it. */
export function visibleAssets(
  assets: readonly NetworkAsset[],
  kinds: readonly AssetKind[],
  center: LatLon,
  bounds: ViewBounds,
  matchesCompany?: (asset: NetworkAsset) => boolean,
): readonly NetworkAsset[] {
  const rad = Math.PI / 180;
  const rank = (p: LatLon) =>
    Math.sin(((p.lat - center.lat) * rad) / 2) ** 2 +
    Math.cos(p.lat * rad) *
      Math.cos(center.lat * rad) *
      Math.sin(((p.lon - center.lon) * rad) / 2) ** 2;
  return assets
    .filter(
      (a) =>
        kinds.includes(a.kind) &&
        a.at.lat >= bounds.south &&
        a.at.lat <= bounds.north &&
        (bounds.west <= bounds.east
          ? a.at.lon >= bounds.west && a.at.lon <= bounds.east
          : a.at.lon >= bounds.west || a.at.lon <= bounds.east) &&
        // Resolve company associations only for on-screen candidates, before the cap.
        (!matchesCompany || matchesCompany(a)),
    )
    .map((a) => ({ a, rank: rank(a.at) }))
    .sort((a, b) => a.rank - b.rank || a.a.id.localeCompare(b.a.id))
    .slice(0, 100)
    .map((x) => x.a);
}

/**
 * The id of the drawn marker nearest to a tap, or null. `px` gives the distance in CSS pixels
 * from the tap to a [lon, lat]; the lower id wins a tie. It uses the position each marker carries:
 * looking the asset up in the national list (64,000 of them) for every comparison took up to 2 s
 * in a busy yard at a phone's speed.
 */
export function nearestMarker(
  markers: readonly {
    readonly properties: Readonly<Record<string, unknown>>;
    readonly geometry: { readonly type: string; readonly coordinates?: unknown };
  }[],
  px: (at: [number, number]) => number,
): string | null {
  let best: { id: string; distance: number } | null = null;
  for (const { properties, geometry } of markers) {
    const id = properties['id'];
    if (typeof id !== 'string' || geometry.type !== 'Point') continue;
    const distance = px(geometry.coordinates as [number, number]);
    if (
      best === null ||
      distance < best.distance ||
      (distance === best.distance && id.localeCompare(best.id) < 0)
    ) {
      best = { id, distance };
    }
  }
  return best?.id ?? null;
}
