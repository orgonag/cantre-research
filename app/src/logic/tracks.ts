import type { Candidate, CandidateMilepost, NetworkSegment, NetworkView } from '@cantre/core';
import { t } from '../i18n/index.js';

/** What the app says about a track in place of a missing name or milepost. The source values
 * themselves stay as they are. */

/** Subdivision names with which the source says that there is none, or that it is not known. */
const NAMELESS = new Set(['', 'none', 'unknown', '-1']);

/** The name as published, or "Unnamed line". */
export const lineName = (published: string): string =>
  NAMELESS.has(published.trim().toLowerCase()) ? t('track.unnamed') : published;

type Track = Pick<Candidate, 'segmentKey'>;

const segments = new WeakMap<NetworkView, ReadonlyMap<string, NetworkSegment>>();
/** The published status. Only an unchained track can have another one than "Operational": the
 * pipeline builds its chains from operational track (`chains.py`, Decision 2). */
function statusOf(net: NetworkView, { segmentKey }: Track): string | undefined {
  if (segmentKey === null) return undefined;
  let byKey = segments.get(net);
  if (!byKey) {
    byKey = new Map(net.segments.map((segment) => [segment.key, segment]));
    segments.set(net, byKey);
  }
  return byKey.get(segmentKey)?.status;
}

/** "discontinued" (NRWN: still present but no longer in use), "under construction", or null. */
export function outOfService(net: NetworkView, track: Track): string | null {
  const status = statusOf(net, track);
  if (status === 'Discontinued') return t('track.discontinued');
  return status === 'Under Construction' ? t('track.construction') : null;
}

/** The matcher's reasons that say why a track has no milepost. */
const WITHOUT_MILEPOST = ['CHAIN_UNCALIBRATED', 'DISCONTINUITY_GAP', 'UNCHAINED_TRACK'] as const;
export const saysNoMilepost = (reason: string): reason is (typeof WITHOUT_MILEPOST)[number] =>
  (WITHOUT_MILEPOST as readonly string[]).includes(reason);

/** Why a track has no milepost at a place, in one sentence, or null when it has one. */
export function noMilepostText(
  net: NetworkView,
  track: Track,
  { milepost, reasons }: Pick<CandidateMilepost, 'milepost' | 'reasons'>,
): string | null {
  if (milepost?.kind === 'calibrated') return null;
  const status = statusOf(net, track);
  if (status === 'Discontinued') return t('track.noMpDiscontinued');
  if (status === 'Under Construction') return t('track.noMpConstruction');
  // Before the first or after the last reference point. The core gives no reason for that.
  if (milepost) return t('track.noMpPast');
  return t(`reason.${reasons.find(saysNoMilepost) ?? 'CHAIN_UNCALIBRATED'}`);
}
