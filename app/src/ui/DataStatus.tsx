import { getLang, t } from '../i18n/index.js';
import { downloadBytes, errorMessageKey, formatMegabytes, remedyFor } from '../logic/offline.js';
import type { DataNotice } from '../logic/offline.js';
import type { Rail } from './useRailData.js';

const TEXT = {
  loading: 'hud.loading',
  removed: 'offline.none',
  details: 'hud.partial',
  incomplete: 'hud.incomplete',
  notSaved: 'hud.notSaved',
  newer: 'hud.newer',
} as const;

/** Why a saved copy cannot be used. */
export const rejectedText = (code: string): string =>
  t(code === 'UNSUPPORTED_FORMAT' ? 'offline.otherVersion' : 'offline.damaged');

/** The notice in words. */
export function dataNoticeText(notice: DataNotice): string {
  if (notice.kind !== 'failed') return t(TEXT[notice.kind]);
  const why = t(errorMessageKey(notice.code));
  return notice.rejected === null ? why : `${rejectedText(notice.rejected)} ${why}`;
}

/** The size of the download in the active language, once the server has said it. */
export const downloadSize = ({ remote }: Rail): string | null =>
  remote?.kind === 'manifest' ? formatMegabytes(downloadBytes(remote.manifest), getLang()) : null;

/**
 * What the app says about the rail data, and what the user can do about it: on the main screen,
 * and in every sheet that needs the data while there is none. Nothing when there is nothing to
 * say. The percentage changes too often to be read aloud, so it opts out of the live region
 * around it.
 */
export function DataStatus(props: {
  readonly rail: Rail;
  readonly onOpenData: () => void;
  readonly onUpdateApp: () => void;
}) {
  const { rail, onOpenData, onUpdateApp } = props;
  const { notice, percent } = rail;
  if (notice === null) return null;
  const size = downloadSize(rail);
  const arriving = notice.kind === 'loading' || notice.kind === 'details';
  const remedy = notice.kind === 'failed' ? remedyFor(notice.code) : 'retry';
  return (
    <div class="hud-notice" {...(notice.kind === 'failed' ? { role: 'alert' } : {})}>
      {dataNoticeText(notice)}{' '}
      {arriving && percent !== null && (
        <span aria-live="off">
          {new Intl.NumberFormat(getLang(), { style: 'percent' }).format(percent / 100)}
        </span>
      )}
      {remedy === 'updateApp' ? (
        <button type="button" onClick={onUpdateApp}>
          {t('app.updateNow')}
        </button>
      ) : (
        remedy === 'retry' &&
        ['failed', 'incomplete', 'removed'].includes(notice.kind) && (
          <button type="button" disabled={rail.busy} onClick={rail.download}>
            {notice.kind !== 'removed'
              ? t('hud.retry')
              : size === null
                ? t('offline.downloadPlain')
                : t('offline.download', { size })}
          </button>
        )
      )}
      {(notice.kind === 'notSaved' || notice.kind === 'newer') && (
        <>
          <button type="button" onClick={onOpenData}>
            {t('hud.data')}
          </button>{' '}
          <button type="button" onClick={rail.dismiss}>
            {t('lock.dismiss')}
          </button>
        </>
      )}
    </div>
  );
}
