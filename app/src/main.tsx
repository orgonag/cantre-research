import { render } from 'preact';
import { setLang } from './i18n/index.js';
import { watchAppUpdates } from './logic/appUpdate.js';
import { lockFlagIn } from './logic/lockFlag.js';
import { loadSettings } from './logic/settings.js';
import { App } from './ui/App.js';
import { ErrorBoundary } from './ui/ErrorBoundary.js';
import { keepFocus } from './ui/keepFocus.js';
import './style.css';

/**
 * Entry point. Reads the settings, reads and clears the "a lock was set" flag (D6: the lock
 * does not survive a reload, and the app says so), then mounts the layout inside the error
 * boundary. The service worker is registered first and outside the app, so that a release that
 * fails while it starts can still be replaced by the next one from the crash screen.
 */
const updates = watchAppUpdates();
const settings = loadSettings(undefined, navigator.language);
setLang(settings.lang);
document.documentElement.lang = settings.lang;
const lockClearedOnReload = lockFlagIn().consume();

const root = document.getElementById('app');
if (root !== null) {
  root.replaceChildren(); // the "Loading CANTRE" text of index.html
  keepFocus(root);
  render(
    <ErrorBoundary onReset={updates.apply}>
      <App settings={settings} lockClearedOnReload={lockClearedOnReload} updates={updates} />
    </ErrorBoundary>,
    root,
  );
}
