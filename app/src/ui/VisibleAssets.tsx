import type { NetworkAsset, NetworkView } from '@cantre/core';
import type { AssetDetails } from '@cantre/data-client';
import { useState } from 'preact/hooks';
import { t } from '../i18n/index.js';
import { assetRow } from '../logic/assetDetails.js';
import { FeatureDetails } from './FeatureDetails.js';

/** One asset of the list. Its facts are drawn when it is opened: the list can hold 100. */
function Row(props: { asset: NetworkAsset; net: NetworkView; details: AssetDetails | null }) {
  const [open, setOpen] = useState(false);
  return (
    <details
      onToggle={(event) => {
        // The record inside has a <details> of its own.
        if (event.target === event.currentTarget) setOpen(event.currentTarget.open);
      }}
    >
      <summary>{assetRow(props.asset, props.net, props.details)}</summary>
      {open && <FeatureDetails {...props} />}
    </details>
  );
}

/**
 * The assets drawn on the map as a list, which is the map's alternative in text. `assets` is null
 * until the map has reported them. An empty list says why it is empty.
 */
export function VisibleAssets(props: {
  assets: readonly NetworkAsset[] | null;
  details: AssetDetails | null;
  net: NetworkView;
  mapFailed: boolean;
  /** Every asset layer is turned off. */
  layersOff: boolean;
  onLayers: () => void;
}) {
  const { assets, details, net, mapFailed, layersOff, onLayers } = props;
  if (mapFailed) return <p>{t('hud.noMap')}</p>;
  if (assets === null) return <p>{t('map.loading')}</p>;
  if (assets.length === 0) {
    return (
      <>
        <p>{t(layersOff ? 'asset.layersOff' : 'asset.none')}</p>
        <button type="button" onClick={onLayers}>
          {t('hud.layers')}
        </button>
      </>
    );
  }
  return (
    <>
      <p>{t('hud.assetLimit')}</p>
      <ul class="plain">
        {assets.map((asset) => (
          <li key={asset.id}>
            <Row asset={asset} net={net} details={details} />
          </li>
        ))}
      </ul>
    </>
  );
}
