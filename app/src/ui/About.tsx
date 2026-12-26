import type { InstalledSnapshot } from '@cantre/data-client';
import { catalogueMeta, t } from '../i18n/index.js';
import { allYears, dayText, yearsText } from '../logic/dates.js';
import { Credits } from './Credits.js';

/** The project's source code (public repository). */
export const REPO_URL = 'https://github.com/orgonag/cantre-research';

/** The commit this build came from (set in vite.config.ts), so a report can name the build. */
declare const __BUILD_ID__: string;

/**
 * The public issue form with its `versions` field filled in. Nothing else goes in the link: a
 * position or a route in it would reach GitHub and stay in the browser history.
 */
function reportUrl(datasetVersion: string | null): string {
  const versions = `app ${__BUILD_ID__}, data ${datasetVersion ?? 'none'}`;
  const query = new URLSearchParams({ template: 'problem.yml', versions });
  return `${REPO_URL}/issues/new?${query.toString()}`;
}

/**
 * About: how the milepost is calculated (in plain words, with no accuracy figures), the data
 * sources and their licences, the installed snapshot's date, each province's NRWN package version
 * and the years of its track records (from the manifest, so it says exactly what is installed), the
 * note that the French text is a draft (D3), the full research disclaimer (D7), where to report a
 * problem with the build that is running, and the link to the code.
 */
export function About(props: {
  readonly installed: InstalledSnapshot | null;
  /** The data in use now, which may not be saved on the device. */
  readonly datasetVersion: string | null;
}) {
  const { installed, datasetVersion } = props;
  const provinces = Object.entries(installed?.packageVersions ?? {}).sort(([a], [b]) =>
    a < b ? -1 : a > b ? 1 : 0,
  );
  // Missing in data from before pipeline 0.2.0, and for a province whose records have no dates.
  const years = installed?.trackRecordYears;
  return (
    <section class="about" aria-labelledby="screen-heading">
      <h3 id="screen-heading" tabIndex={-1}>
        {t('about.heading')}
      </h3>

      <h3>{t('about.methods.heading')}</h3>
      <p>{t('about.methods.body')}</p>
      <p>{t('about.methods.calculation')}</p>
      <p>{t('about.methods.strict')}</p>

      <h3>{t('about.sources.heading')}</h3>
      <ul>
        <li>{t('about.sources.nrwn')}</li>
        <li>{t('about.sources.tc')}</li>
        <li>{t('about.sources.basemap')}</li>
      </ul>
      <p>
        <Credits basemap />
      </p>

      <h3>{t('about.snapshot.heading')}</h3>
      {installed === null ? (
        <p>{t('about.snapshot.none')}</p>
      ) : (
        <>
          <p>{t('about.snapshot.date', { date: dayText(installed.snapshotDate) })}</p>
          {years && <p>{t('about.snapshot.years', { years: yearsText(allYears(years)) })}</p>}
          {provinces.length > 0 && (
            <>
              <h4>{t(years ? 'about.snapshot.packagesYears' : 'about.snapshot.packages')}</h4>
              <ul class="plain provinces">
                {provinces.map(([code, version]) => (
                  <li key={code}>
                    <strong>{code.toUpperCase()}</strong> {version}
                    {years?.[code] && ` · ${yearsText(years[code])}`}
                  </li>
                ))}
              </ul>
            </>
          )}
        </>
      )}

      {catalogueMeta('fr').reviewStatus === 'needs native review' && (
        <>
          <h3>{t('about.french.heading')}</h3>
          <p>{t('about.french')}</p>
        </>
      )}

      <h3>{t('about.disclaimer.heading')}</h3>
      <p>{t('disclaimer.full')}</p>

      <h3>{t('about.report.heading')}</h3>
      <p>{t('about.report.body')}</p>
      <p>
        <a
          href={reportUrl(datasetVersion)}
          target="_blank"
          rel="noopener noreferrer"
          referrerpolicy="no-referrer"
        >
          {t('about.report.link')}
        </a>
      </p>
      <p>{t('about.build', { build: __BUILD_ID__ })}</p>

      <h3>{t('about.code.heading')}</h3>
      <p>
        <a href={REPO_URL} target="_blank" rel="noopener noreferrer" referrerpolicy="no-referrer">
          {t('about.code.link')}
        </a>
      </p>
      <p>
        <a href="third-party-licenses.txt" target="_blank" rel="noopener noreferrer">
          {t('about.thirdParty.link')}
        </a>
      </p>
      <p class="muted">{t('about.licence')}</p>
    </section>
  );
}
