import { useMemo, useState } from 'preact/hooks';
import type { NetworkView } from '@cantre/core';
import { getLang, t } from '../i18n/index.js';
import {
  findBySubdivision,
  formatSearchMp,
  hasMileage,
  parseMilepost,
  type MapDestination,
} from '../logic/find.js';
import { destinationFiltered } from '../logic/mapdata.js';
import { Icon } from './Icon.js';

/** Exploration has its own result, independent of both the GPS fix and the route lock. */
export function MapPreview({
  net,
  target,
  company,
  onChange,
  onReview,
  onLayers,
}: {
  net: NetworkView;
  target: MapDestination;
  company: string;
  onChange: (next: MapDestination | null) => void;
  onReview: (text?: string) => void;
  onLayers: () => void;
}) {
  const [input, setInput] = useState('');
  const [invalid, setInvalid] = useState(false);
  const filtered = useMemo(() => destinationFiltered(net, target, company), [net, target, company]);
  const point = target.kind === 'coordinates';
  const whole = target.kind === 'subdivision';
  const multiple = target.kind === 'milepost' && target.pins.length > 1;
  const unverified = target.kind === 'milepost' && target.pins.some((p) => p.tier === 'unverified');
  const submit = (event: Event) => {
    event.preventDefault();
    if (!whole) return;
    const mp = parseMilepost(input);
    if (mp === null || !Number.isFinite(mp)) {
      setInvalid(true);
      return;
    }
    const match = findBySubdivision(net, target.option.nid, mp);
    // Let the full text lookup explain gaps or list distinct alternatives before mapping.
    if (match.kind === 'none' || match.pins.length !== 1) {
      onReview(input);
      return;
    }
    onChange({ kind: 'milepost', option: target.option, mp, pins: match.pins });
  };
  return (
    <section class="map-preview" aria-label={t('lookup.result')}>
      <div class="preview-head">
        <div role="status">
          <div class="preview-kind">
            {whole
              ? t('lookup.whole')
              : point
                ? t('lookup.point')
                : t('lookup.mp', { mp: formatSearchMp(target.mp) })}
          </div>
          <strong>
            {point
              ? [target.at.lat, target.at.lon]
                  .map((v) => v.toLocaleString(getLang(), { maximumFractionDigits: 6 }))
                  .join('  ·  ')
              : target.option.label}
          </strong>
        </div>
        <button
          type="button"
          class="clear-preview"
          aria-label={t('lookup.clear')}
          onClick={() => {
            onChange(null);
          }}
        >
          <Icon name="close" />
        </button>
      </div>
      {whole ? (
        hasMileage(net, target.option.nid) ? (
          <form class="preview-form" onSubmit={submit}>
            <input
              value={input}
              inputMode="decimal"
              aria-label={t('find.milepost')}
              autoComplete="off"
              placeholder={t('lookup.optional')}
              onInput={(e) => {
                setInput(e.currentTarget.value);
                setInvalid(false);
              }}
            />
            <button type="submit">{t('lookup.go')}</button>
          </form>
        ) : (
          <p>{t('search.noMileage')}</p>
        )
      ) : (
        <div class="preview-links">
          <button
            type="button"
            onClick={() => {
              onReview();
            }}
          >
            {multiple ? t('search.multiple', { count: target.pins.length }) : t('lookup.details')}
          </button>
          {!point && (
            <button
              type="button"
              onClick={() => {
                onChange({ kind: 'subdivision', option: target.option });
              }}
            >
              {t('search.view')}
            </button>
          )}
        </div>
      )}
      {invalid && <p role="alert">{t('find.invalidMp')}</p>}
      {unverified && <p class="caution">{t('mainline.unverified')}</p>}
      {filtered && (
        <button type="button" class="caution" onClick={onLayers}>
          {t('lookup.filtered')}
        </button>
      )}
    </section>
  );
}
