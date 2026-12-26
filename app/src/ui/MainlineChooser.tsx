import { useMemo, useState } from 'preact/hooks';
import type { Lock, NetworkView } from '@cantre/core';
import { getLang, t } from '../i18n/index.js';
import { filterSubdivisions, mainlineSubdivisions, type mainlines } from '../logic/mainlines.js';
import { companiesOf, operatorMarks } from '../logic/companies.js';
import { lineName } from '../logic/tracks.js';
import { fmt, trackDistance } from '../logic/units.js';
import { CompanyLabel } from './CompanyLabel.js';
import { ResultList, SpokenResult } from './Results.js';

export function MainlineChooser(props: {
  net: NetworkView;
  choices: ReturnType<typeof mainlines>['choices'];
  lock: Lock | null;
  units: 'mi' | 'km';
  onChoose: (lock: Lock) => void;
  onAuto: () => void;
}) {
  const [query, setQuery] = useState('');
  const [browse, setBrowse] = useState(false);
  const lang = getLang();
  const catalogue = useMemo(() => mainlineSubdivisions(props.net), [props.net, lang]);
  const results = useMemo(() => filterSubdivisions(catalogue, query), [catalogue, query]);
  const searching = browse || !!query.trim();
  return (
    <section class="chooser mainline-chooser" aria-label={t('hud.route')}>
      <button type="button" aria-pressed={props.lock === null} onClick={props.onAuto}>
        {t('mainline.auto')}
      </button>
      <p>{t('mainline.help')}</p>
      <div class="field">
        <label for="subdivision-query">{t('mainline.search')}</label>
        <div class="subdivision-search">
          <input
            id="subdivision-query"
            type="search"
            autoComplete="off"
            spellcheck={false}
            placeholder={t('search.placeholder')}
            value={query}
            onInput={(event) => {
              setQuery(event.currentTarget.value);
            }}
          />
          <button
            type="button"
            onClick={() => {
              setBrowse(!searching);
              setQuery('');
            }}
          >
            {t(searching ? 'mainline.nearby' : 'mainline.browse')}
          </button>
        </div>
      </div>
      <SpokenResult
        text={
          !query.trim()
            ? ''
            : results.length
              ? t('search.count', { count: results.length })
              : t('mainline.noResults')
        }
      />
      {searching ? (
        <>
          {!results.length && <p>{t('mainline.noResults')}</p>}
          <ResultList key={query} class="plain subdivision-results" rows={results}>
            {(option) => {
              const locked =
                props.lock?.kind === 'subdivision' && props.lock.subdivisionNid === option.nid;
              return (
                <li key={option.nid}>
                  <button
                    type="button"
                    aria-pressed={locked}
                    onClick={() => {
                      props.onChoose({ kind: 'subdivision', subdivisionNid: option.nid });
                    }}
                  >
                    <strong>{option.label}</strong>{' '}
                    {!option.hasMileage && <span class="muted">{t('hud.noTrackMp')}</span>}{' '}
                    <span>
                      {t(locked ? 'mainline.subdivisionLock' : 'mainline.lockSubdivision')}
                    </span>
                  </button>
                </li>
              );
            }}
          </ResultList>
        </>
      ) : (
        <>
          <h3>{t('mainline.heading')}</h3>
          {!props.choices.length && <p>{t('hud.noRoutes')}</p>}
          <ul class="plain">
            {props.choices.map((option) => {
              const c = option.candidate;
              const base = c.chainBaseId ?? c.chainId;
              return (
                <li key={option.key} class="chooser__item">
                  <div class="chooser__text">
                    <strong>{lineName(c.subdivisionName)}</strong>
                    <div>
                      {companiesOf(c.operator.split('+')).map((company) => (
                        <CompanyLabel key={company.id} company={company} />
                      ))}
                    </div>
                    <p>{t('mainline.distance', trackDistance(c.residualM, props.units))}</p>
                    <p>
                      {option.milepost?.kind === 'calibrated'
                        ? `${t('card.mp', { value: fmt(option.milepost.mp, 3) })} · ${t('hud.calculated')}`
                        : t('hud.noTrackMp')}
                      {option.tier === 'unverified' ? ` · ${t('mainline.unverified')}` : ''}
                    </p>
                  </div>
                  {base === null ? (
                    <span class="muted">{t('route.notLockable')}</span>
                  ) : (
                    <button
                      type="button"
                      aria-pressed={option.selected && props.lock?.kind === 'chain'}
                      onClick={() => {
                        props.onChoose({ kind: 'chain', chainId: base });
                      }}
                    >
                      {t(
                        option.selected && props.lock?.kind === 'chain'
                          ? 'mainline.selected'
                          : 'hud.lockSection',
                      )}
                      {/* Which one, for someone who hears only the buttons. */}
                      <span class="visually-hidden">
                        {' '}
                        {lineName(c.subdivisionName)}, {operatorMarks([c.operator])}
                      </span>
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        </>
      )}
    </section>
  );
}
