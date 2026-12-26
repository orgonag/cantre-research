import { useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { NetworkView } from '@cantre/core';
import { getLang, t } from '../i18n/index.js';
import {
  findBySubdivision,
  formatSearchMp,
  optionNow,
  parseMilepost,
  pinText,
  presentTap,
  type MapDestination,
} from '../logic/find.js';
import { missingMileage, parseSearch, searchCatalogue, searchMatches } from '../logic/search.js';
import type { Settings } from '../logic/settings.js';
import { coordinates } from '../logic/units.js';
import '../search.css';
import { ResultList, SpokenResult } from './Results.js';

type Row = ReturnType<typeof searchCatalogue>[number];

function coverage(row: Row) {
  const [first] = row.ranges;
  if (!first) return t('search.mapOnly');
  if (row.ranges.length > 1) return t('search.ranges', { count: row.ranges.length });
  return t('find.optionMp', { from: formatSearchMp(first.from), to: formatSearchMp(first.to) });
}

/** Results always belong to the displayed query. Search only moves the camera,
 * never the active GPS reference. All lookups use the installed network. */
export function FindLocation({
  net,
  units,
  onShowOnMap,
  initial,
  initialMpText,
}: {
  readonly net: NetworkView;
  readonly units: Settings['units'];
  readonly onShowOnMap?: (target: MapDestination) => void;
  readonly initial?: MapDestination | undefined;
  readonly initialMpText?: string | undefined;
}) {
  const lang = getLang();
  const catalogue = useMemo(() => searchCatalogue(net), [net, lang]);
  const start =
    initial && initial.kind !== 'coordinates' ? optionNow(net, initial.option) : undefined;
  const mpText = initialMpText ?? (initial?.kind === 'milepost' ? formatSearchMp(initial.mp) : '');
  const [initialText] = useState(() =>
    initial?.kind === 'coordinates'
      ? coordinates(initial.at)
      : [start?.name, mpText].filter(Boolean).join(' '),
  );
  const [text, setText] = useState(initialText);
  const input = useRef<HTMLInputElement>(null);
  // `autoFocus` works when the sheet opens, not when the menu in an open sheet becomes this one.
  useLayoutEffect(() => {
    input.current?.focus();
  }, []);
  // Preserve the chosen identity when two rows share a name. Any edit resets it.
  const [selected, setSelected] = useState(start?.nid);
  const query = useMemo(() => parseSearch(text), [text]);
  const matches = useMemo(
    () => (query.kind === 'name' ? searchMatches(catalogue, query.name) : []),
    [catalogue, query],
  );
  const mp = query.kind === 'name' ? query.mp : null;
  const row = matches.length === 1 ? matches[0] : matches.find((m) => m.option.nid === selected);
  const invalidMp =
    text === initialText &&
    selected !== undefined &&
    !!initialMpText?.trim() &&
    parseMilepost(initialMpText) === null;
  const found = useMemo(
    () => (row && mp !== null && !invalidMp ? findBySubdivision(net, row.option.nid, mp) : null),
    [net, row, mp, invalidMp],
  );
  const point = useMemo(
    () => (query.kind === 'coordinates' ? presentTap(net, query.at, units) : null),
    [net, query, units, lang],
  );
  const target: MapDestination | null =
    query.kind === 'coordinates'
      ? query
      : row && found?.kind === 'pins' && mp !== null
        ? { kind: 'milepost', option: row.option, pins: found.pins, mp }
        : null;
  function choose(match: Row) {
    if (mp !== null) {
      setSelected(match.option.nid);
    } else if (onShowOnMap) {
      onShowOnMap({ kind: 'subdivision', option: match.option });
    } else {
      // WebGL unavailable: prepare a text-only mileage query.
      setText(match.option.name + ' ');
      input.current?.focus();
    }
  }
  return (
    <section class="find" aria-label={t('find.heading')}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (target) onShowOnMap?.(target);
          else if (row && mp === null && !invalidMp) choose(row);
        }}
      >
        <label class="visually-hidden" for="find-query">
          {t('search.label')}
        </label>
        <input
          type="search"
          id="find-query"
          ref={input}
          value={text}
          autoFocus
          maxLength={200}
          autoComplete="off"
          spellcheck={false}
          placeholder={t('search.placeholder')}
          aria-describedby="find-hint"
          onInput={(event) => {
            setSelected(undefined);
            setText(event.currentTarget.value);
          }}
        />
        <p class="muted" id="find-hint">
          {t('search.hint')}
        </p>
        <div class="find__result" role="status">
          {query.kind === 'invalid' && <p>{t('search.invalidCoordinates')}</p>}
          {query.kind === 'mpOnly' && <p>{t('search.mpOnly')}</p>}
          {invalidMp && <p>{t('find.invalidMp')}</p>}
          {query.kind === 'name' && !matches.length && !invalidMp && <p>{t('search.noMatch')}</p>}
          {query.kind === 'coordinates' && point && (
            <>
              <strong>{t('search.coords', { at: coordinates(query.at) })}</strong>
              <p class="muted">{t('map.tap.label')}</p>
              {!point.rows.length && <p>{t('map.tap.none')}</p>}
              <ul class="plain">
                {point.rows.map((item, i) => (
                  <li key={i}>
                    <strong>
                      {item.subdivision}, <span lang="en">{item.trackClass}</span> · {item.company}
                    </strong>
                    <div>
                      {item.mpText ?? item.noMpText} · {item.offsetText}
                    </div>
                    {item.tierNote && (
                      <span class="badge badge--unverified">{t('mainline.unverified')}</span>
                    )}
                  </li>
                ))}
              </ul>
            </>
          )}
          {row && mp !== null && found?.kind === 'none' && (
            <>
              <strong>{row.option.label}</strong>
              <p>{missingMileage(row.ranges, mp)}</p>
              {onShowOnMap && (
                <button
                  type="button"
                  onClick={() => {
                    onShowOnMap({ kind: 'subdivision', option: row.option });
                  }}
                >
                  {t('search.view')}
                </button>
              )}
            </>
          )}
          {target?.kind === 'milepost' && (
            <>
              {target.pins.length > 1 && (
                <strong>{t('search.multiple', { count: target.pins.length })}</strong>
              )}
              <ul class="plain">
                {target.pins.map((pin, index) => (
                  <li key={`${pin.chainId}/${pin.intervalId}`}>
                    {target.pins.length > 1 && (
                      <strong>{t('search.point', { number: index + 1 })}</strong>
                    )}
                    <div>{pinText(pin, target.mp)}</div>
                    <span class={pin.tier === 'unverified' ? 'badge badge--unverified' : 'muted'}>
                      {t(`tier.${pin.tier}`)}
                    </span>
                  </li>
                ))}
              </ul>
              <p class="muted">{t('find.pinNote')}</p>
            </>
          )}
        </div>
        {target && onShowOnMap && (
          <button type="submit" class="find__go">
            {t('find.showOnMap')}
          </button>
        )}
      </form>
      <SpokenResult
        text={
          text.trim() && query.kind === 'name' && !found && matches.length
            ? t('search.count', { count: matches.length })
            : ''
        }
      />
      {query.kind === 'name' && !found && !invalidMp && matches.length > 0 && (
        <>
          <ResultList key={text} class="plain find__options" rows={matches}>
            {(item) => (
              <li key={item.option.nid}>
                <button
                  type="button"
                  disabled={!onShowOnMap && !item.ranges.length && mp === null}
                  onClick={() => {
                    choose(item);
                  }}
                >
                  <span
                    class="company-swatch"
                    aria-hidden="true"
                    style={{
                      '--company-light': item.paint.light,
                      '--company-dark': item.paint.dark,
                    }}
                  />
                  <span>
                    <strong>{item.option.name}</strong>
                    <small>
                      {item.duplicate
                        ? item.option.label.slice(item.option.name.length).trim()
                        : item.company}{' '}
                      · {coverage(item)}
                    </small>
                    {mp !== null && <small>{t('search.match', { mp: formatSearchMp(mp) })}</small>}
                  </span>
                  <span aria-hidden="true">›</span>
                </button>
              </li>
            )}
          </ResultList>
        </>
      )}
    </section>
  );
}
