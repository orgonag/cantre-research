import { useState } from 'preact/hooks';
import { getLang, t } from '../i18n/index.js';
import { dayText } from '../logic/dates.js';
import {
  errorMessageKey,
  formatMegabytes,
  remedyFor,
  storedData,
  updateAvailable,
} from '../logic/offline.js';
import { Confirm } from './Confirm.js';
import { DataStatus, downloadSize, rejectedText } from './DataStatus.js';
import type { AppSaved } from '../logic/appUpdate.js';
import type { Rail } from './useRailData.js';

const APP_TEXT = {
  pending: 'offline.appPending',
  saved: 'offline.appSaved',
  failed: 'offline.appFailed',
  unavailable: 'offline.appUnavailable',
} as const;

/**
 * Offline data (decision D8): what is saved on this device (its date, version and size), whether
 * the browser has promised to keep it, "Update data" with its download size when the server has
 * another build, and "Remove data", which asks first because the data has to be downloaded again.
 * It also says whether the app itself is saved: without it the saved data cannot be opened.
 *
 * An update that fails (for example a hash mismatch, or no space) shows its error and a retry,
 * and the data in use stays in use: this screen never removes anything on its own.
 *
 * One line, the live region, says where things stand. Everything that changes while the sheet is
 * open is said there, because a region that appears together with its text is often not read.
 */
export function OfflineData(props: {
  readonly rail: Rail;
  readonly appSaved: AppSaved;
  readonly onUpdateApp: () => void;
}) {
  const { rail, appSaved, onUpdateApp } = props;
  const { data, details, installed, rejected, remote, transfer, busy, removal, phase } = rail;
  const lang = getLang();
  const [confirming, setConfirming] = useState(false);
  const [refused, setRefused] = useState(false);
  const stored = storedData(installed, rejected);
  const size = downloadSize(rail);
  const arriving = phase.kind === 'loading' || (data !== null && details === 'pending');
  const settled = data !== null && details === 'ready';
  const newer =
    settled &&
    installed !== null &&
    remote?.kind === 'manifest' &&
    updateAvailable(installed, remote.manifest);
  /** Only the look for newer data failed. That is no problem for the data that is saved. */
  const checkFailed =
    settled &&
    stored.kind === 'installed' &&
    remote?.kind === 'error' &&
    remote.code !== 'UNSUPPORTED_FORMAT';
  const start = (): void => {
    setConfirming(false);
    setRefused(false);
    rail.download();
  };

  const state = (): string => {
    if (removal === 'removing') return t('offline.removing');
    if (transfer.kind === 'downloading') return t('offline.status.downloading');
    if (transfer.kind === 'verifying') return t('offline.status.verifying');
    if (phase.kind === 'loading') return t('hud.loading');
    if (arriving) return t('hud.partial');
    if (refused) return t('offline.keepRefused');
    if (!settled) return '';
    if (rail.done && installed !== null) return t('offline.status.ready');
    if (remote === null) return t('offline.checking');
    if (checkFailed) return t('offline.checkFailed');
    if (newer) {
      // A correction of CANTRE itself has the same government data, so its date says nothing new.
      const { snapshotDate } = remote.manifest;
      return snapshotDate === installed.snapshotDate
        ? t('offline.newerSame')
        : t('offline.newer', { date: dayText(snapshotDate) });
    }
    return remote.kind === 'manifest' && stored.kind === 'installed' ? t('offline.upToDate') : '';
  };

  /** A failure in words, with the button that can help. */
  const failure = (code: string, button: string, onClick: () => void) => {
    const remedy = remedyFor(code);
    return (
      <div role="alert">
        <p>{t(errorMessageKey(code))}</p>
        {installed !== null && data !== null && <p>{t('offline.stillInUse')}</p>}
        {remedy !== 'none' && (
          <button
            type="button"
            disabled={busy}
            onClick={remedy === 'updateApp' ? onUpdateApp : onClick}
          >
            {remedy === 'updateApp' ? t('app.updateNow') : button}
          </button>
        )}
      </div>
    );
  };
  /** With no size known there is nothing in use yet, and the download finds out by itself. */
  const getLabel = (): string =>
    size === null
      ? t('offline.downloadPlain')
      : newer
        ? t('offline.update', { size })
        : stored.kind === 'damaged'
          ? t('offline.redownload', { size })
          : settled
            ? t('offline.save', { size })
            : t('offline.download', { size });
  const canGet = data === null ? !arriving : settled && size !== null;
  const wantsGet = newer || stored.kind !== 'installed';

  return (
    <section class="offline" aria-labelledby="screen-heading">
      <h3 id="screen-heading" tabIndex={-1}>
        {t('offline.heading')}
      </h3>
      {stored.kind === 'damaged' && <p>{rejectedText(stored.code)}</p>}
      {stored.kind === 'none' && !arriving && details !== 'failed' && (
        <p>{t(data === null ? 'offline.none' : 'offline.notSaved')}</p>
      )}
      {data !== null && installed === null && (
        <p class="mono">
          {data.net.datasetVersion} · {dayText(data.snapshotDate)}
        </p>
      )}
      {stored.kind === 'installed' && installed !== null && (
        <>
          <h3>{t('offline.installed')}</h3>
          <dl class="facts">
            <div>
              <dt>{t('offline.date')}</dt>
              <dd>{dayText(installed.snapshotDate)}</dd>
            </div>
            <div>
              <dt>{t('offline.version')}</dt>
              <dd class="mono">{installed.datasetVersion}</dd>
            </div>
            <div>
              <dt>{t('offline.size')}</dt>
              <dd>{t('offline.mb', { size: formatMegabytes(installed.bytes, lang) })}</dd>
            </div>
          </dl>
        </>
      )}
      <p>{t(APP_TEXT[appSaved])}</p>

      <div class="update">
        <p role="status">{state()}</p>
        {transfer.kind === 'downloading' && (
          <p>
            <progress
              aria-label={t('firstRun.progressLabel')}
              value={transfer.receivedBytes}
              max={transfer.totalBytes}
            />{' '}
            <span class="muted">
              {t('firstRun.progress', {
                received: formatMegabytes(transfer.receivedBytes, lang),
                total: formatMegabytes(transfer.totalBytes, lang),
              })}
            </span>
          </p>
        )}
        {arriving && rail.percent !== null && (
          <p>
            <progress aria-label={t('firstRun.progressLabel')} value={rail.percent} max={100} />
          </p>
        )}
        {details === 'failed' && data !== null && (
          <DataStatus rail={rail} onOpenData={() => undefined} onUpdateApp={onUpdateApp} />
        )}
        {phase.kind === 'unavailable' && failure(phase.code, getLabel(), start)}
        {phase.kind === 'removed' && canGet && (
          <button type="button" class="primary" disabled={busy} onClick={start}>
            {getLabel()}
          </button>
        )}
        {transfer.kind === 'error' && failure(transfer.code, t('firstRun.retry'), start)}
        {settled && transfer.kind !== 'error' && (
          <>
            {checkFailed && (
              <button type="button" disabled={busy} onClick={rail.check}>
                {t('offline.check')}
              </button>
            )}
            {remote?.kind === 'error' &&
              !checkFailed &&
              failure(remote.code, t('offline.check'), rail.check)}
            {canGet && wantsGet && (
              <>
                <button type="button" class="primary" disabled={busy} onClick={start}>
                  {getLabel()}
                </button>
                {newer && <p class="muted">{t('offline.updateNote')}</p>}
              </>
            )}
          </>
        )}
      </div>

      {stored.kind === 'installed' && rail.kept === 'kept' && <p>{t('offline.kept')}</p>}
      {stored.kind === 'installed' && rail.kept === 'open' && (
        <>
          <p>{t('offline.notKept')}</p>
          <button
            type="button"
            onClick={() => {
              void rail.keep().then((answer) => {
                setRefused(answer !== 'kept');
              });
            }}
          >
            {t('offline.askKeep')}
          </button>
        </>
      )}

      {removal === 'failed' && <p role="alert">{t('offline.removeFailed')}</p>}
      {stored.kind !== 'none' && !arriving && (
        <div class="remove">
          {confirming && !busy ? (
            <Confirm
              id="remove-confirm"
              question={t('offline.removeConfirm')}
              yes={t('offline.removeYes')}
              no={t('offline.removeNo')}
              onYes={() => {
                setConfirming(false);
                rail.remove();
              }}
              onNo={() => {
                setConfirming(false);
              }}
            />
          ) : (
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setConfirming(true);
              }}
            >
              {t('offline.remove')}
            </button>
          )}
        </div>
      )}
    </section>
  );
}
