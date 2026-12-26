import { useState } from 'preact/hooks';
import { t } from '../i18n/index.js';
import { Confirm } from './Confirm.js';

/**
 * Roads and places on or off (decision D2), in Layers and in Settings. They are on for a new
 * visitor, and the text says what that shows to OpenFreeMap. Turning them on AGAIN first shows a
 * notice with the same facts, and nothing is requested until the user accepts it. Turning them off
 * needs no notice. The state itself lives in the app's settings.
 */
export function BasemapSwitch(props: {
  readonly basemap: boolean;
  readonly onChange: (on: boolean) => void;
  /** Opens with the notice, for a button elsewhere that promises to show them. */
  readonly ask?: boolean;
}) {
  const { basemap, onChange, ask = false } = props;
  const [asking, setAsking] = useState(ask);

  return (
    <div class="basemap">
      <p class="muted">{t(basemap ? 'map.basemap.on' : 'map.basemap.off')}</p>
      {basemap ? (
        <button
          type="button"
          onClick={() => {
            onChange(false);
          }}
        >
          {t('map.basemap.disable')}
        </button>
      ) : asking ? (
        <Confirm
          id="basemap-notice"
          question={t('map.basemap.notice')}
          yes={t('map.basemap.enable')}
          no={t('map.basemap.cancel')}
          onYes={() => {
            setAsking(false);
            onChange(true);
          }}
          onNo={() => {
            setAsking(false);
          }}
        />
      ) : (
        <button
          type="button"
          onClick={() => {
            setAsking(true);
          }}
        >
          {t('map.basemap.enable')}
        </button>
      )}
    </div>
  );
}
