import type { NetworkAsset, NetworkView } from '@cantre/core';
import type { AssetDetails } from '@cantre/data-client';
import { getLang, t } from '../i18n/index.js';
import { assetSource } from '../logic/present.js';
import { CODED, featureFields, featureLocations, kindText } from '../logic/assetDetails.js';
import { assetCompanies } from '../logic/companies.js';
import { CompanyLabel } from './CompanyLabel.js';

/** A readable summary backed by the installed record; no per-feature requests. */
export function FeatureDetails(props: {
  asset: NetworkAsset;
  net: NetworkView;
  details: AssetDetails | null;
}) {
  const { asset, net, details } = props;
  const source = assetSource(details, asset.id);
  const fields = featureFields(source.kind === 'found' ? source.attrs : []);
  const locations = featureLocations(asset, net);
  const number = new Intl.NumberFormat(getLang(), { maximumFractionDigits: 3 });
  return (
    <div class="feature-details">
      <dl class="feature-facts">
        <div>
          <dt>{t('feature.assetType')}</dt>
          <dd>{kindText(asset, details)}</dd>
        </div>
        <div>
          <dt>{t('company.associated')}</dt>
          <dd>
            {assetCompanies(asset, net).map((company) => (
              <CompanyLabel key={company.id} company={company} />
            ))}
          </dd>
        </div>
      </dl>
      {locations.length ? (
        locations.map((location) => (
          <dl class="feature-facts" key={location.key}>
            <div>
              <dt>{t('feature.subdivision')}</dt>
              <dd>{location.subdivision}</dd>
            </div>
            {location.mileposts.length ? (
              location.mileposts.map((mp) => (
                <div key={`${mp.label}-${String(mp.value)}`}>
                  <dt>{mp.label}</dt>
                  <dd>{t('card.mp', { value: number.format(mp.value) })}</dd>
                </div>
              ))
            ) : (
              <div>
                <dt>{t('feature.milepost')}</dt>
                <dd>{t('feature.notRecorded')}</dd>
              </div>
            )}
          </dl>
        ))
      ) : (
        <dl class="feature-facts">
          <div>
            <dt>{t('feature.subdivision')}</dt>
            <dd>{t('feature.notRecorded')}</dd>
          </div>
          <div>
            <dt>{t('feature.milepost')}</dt>
            <dd>{t('feature.notRecorded')}</dd>
          </div>
        </dl>
      )}
      <dl class="feature-facts">
        {fields.map((field) => (
          <div key={field.key}>
            <dt>{field.label}</dt>
            <dd>
              <span lang={field.coded ? 'en' : undefined}>{field.value}</span>
              {field.meaning !== null && <span class="muted"> · {field.meaning}</span>}
            </dd>
          </div>
        ))}
        {asset.kind === 'crossing' && !fields.some((f) => f.key === 'TCID') && (
          <div>
            <dt>{t('feature.tcid')}</dt>
            <dd>{t('feature.notRecorded')}</dd>
          </div>
        )}
      </dl>
      <p class="muted">{t('feature.sourceNote')}</p>
      <details class="feature-source">
        <summary>{t('feature.sourceRecord')}</summary>
        <p>
          <a href={t('feature.sourceUrl')} target="_blank" rel="noreferrer">
            {t('feature.sourceName')}
          </a>
        </p>
        <dl class="feature-facts">
          <div>
            <dt>{t('feature.recordId')}</dt>
            <dd>{asset.id}</dd>
          </div>
          <div>
            <dt>{t('feature.dataset')}</dt>
            <dd>{net.datasetVersion}</dd>
          </div>
        </dl>
        {source.kind === 'found' ? (
          <>
            <p>{t('asset.sourceLayer', { layer: source.layer })}</p>
            <dl class="feature-facts">
              {source.attrs.map(([key, value]) => (
                <div key={key}>
                  <dt>{key}</dt>
                  <dd lang={CODED.has(key) ? 'en' : undefined}>{value}</dd>
                </div>
              ))}
            </dl>
          </>
        ) : (
          <p>{t('asset.noSource')}</p>
        )}
      </details>
    </div>
  );
}
