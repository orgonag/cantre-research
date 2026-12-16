import { useMemo, useState } from 'preact/hooks';
import type { Lock, NetworkView } from '@cantre/core';
import { getLang, t } from '../i18n/index.js';
import {
  filterSubdivisions,
  mainlineSubdivisions,
  trackDistance,
  type mainlines,
} from '../logic/mainlines.js';
import { companiesOf } from '../logic/companies.js';
import { CompanyLabel } from './CompanyLabel.js';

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
  const [limit, setLimit] = useState(20);
  const lang = getLang();
  const catalogue = useMemo(() => mainlineSubdivisions(props.net), [props.net, lang]);
  const results = useMemo(() => filterSubdivisions(catalogue, query), [catalogue, query]);
  const searching = browse || !!query.trim();
  const number = (value: number, digits: number) =>
    new Intl.NumberFormat(getLang(), {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    }).format(value);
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
            placeholder={t('mainline.placeholder')}
            value={query}
            onInput={(event) => {
              setQuery(event.currentTarget.value);
              setLimit(20);
            }}
          />
          <button
            type="button"
            onClick={() => {
              setBrowse(!searching);
              setQuery('');
              setLimit(20);
            }}
          >
            {t(searching ? 'mainline.nearby' : 'mainline.browse')}
          </button>
        </div>
      </div>
      {searching ? (
        <>
          {!results.length && <p role="status">{t('mainline.noResults')}</p>}
          <ul class="plain subdivision-results">
            {results.slice(0, limit).map((option) => {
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
                    <strong>{option.label}</strong>
                    {!option.hasMileage && <span class="muted">{t('hud.noTrackMp')}</span>}
                    <span>
                      {t(locked ? 'mainline.subdivisionLock' : 'mainline.lockSubdivision')}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
          {results.length > limit && (
            <button
              type="button"
              onClick={() => {
                setLimit(limit + 20);
              }}
            >
              {t('mainline.more')}
            </button>
          )}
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
                    <strong>{c.subdivisionName}</strong>
                    <div>
                      {companiesOf(c.operator.split('+')).map((company) => (
                        <CompanyLabel key={company.id} company={company} />
                      ))}
                    </div>
                    <p>{t('mainline.distance', trackDistance(c.residualM, props.units))}</p>
                    <p>
                      {option.milepost?.kind === 'calibrated'
                        ? `MP ${number(option.milepost.mp, 3)} · ${t('hud.calculated')}`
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
                      aria-label={t('route.chooseAria', {
                        subdivision: c.subdivisionName,
                        operator: c.operator,
                      })}
                      onClick={() => {
                        props.onChoose({ kind: 'chain', chainId: base });
                      }}
                    >
                      {t(
                        option.selected && props.lock?.kind === 'chain'
                          ? 'mainline.selected'
                          : 'hud.lockSection',
                      )}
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
