/**
 * Asking the browser to keep what CANTRE saves for offline use.
 *
 * The saved app and rail data are "best effort" storage: a browser may delete everything a site
 * has stored when the device runs low on space, and Safari also does so after seven days of
 * browsing without a visit to the site (WebKit, "Full Third-Party Cookie Blocking and More",
 * 2020; an app on the Home Screen has its own count, which starts again with each use).
 * `navigator.storage.persist()` asks for an exception. Chrome, Edge and Safari decide by
 * themselves, from how the site is used; WebKit names being opened from the Home Screen as one
 * reason to agree. Firefox asks the user, so there CANTRE waits for a tap (MDN, "Storage quotas
 * and eviction criteria"; both read on 2026-12-24). The request sends nothing anywhere.
 */

/** `kept`: the browser has promised. `open`: it has not. `unknown`: it cannot say. */
export type Protection = 'kept' | 'open' | 'unknown';

/** The two methods used of `navigator.storage`, which some browsers lack. */
export type StorageKeeper = Partial<Pick<StorageManager, 'persist' | 'persisted'>>;

/** What the browser has promised so far. Asks for nothing and never rejects. */
export async function protection(storage: StorageKeeper | undefined): Promise<Protection> {
  try {
    const kept = await storage?.persisted?.();
    return kept === undefined ? 'unknown' : kept ? 'kept' : 'open';
  } catch {
    return 'unknown';
  }
}

/** Asks the browser to keep the storage, unless it already does. Never rejects. */
export async function askToKeep(storage: StorageKeeper | undefined): Promise<Protection> {
  if ((await protection(storage)) === 'kept') return 'kept';
  try {
    const kept = await storage?.persist?.();
    return kept === undefined ? 'unknown' : kept ? 'kept' : 'open';
  } catch {
    return 'unknown';
  }
}

/** True for Firefox, the one browser that puts the question to the user. No feature tells it. */
export function asksTheUser(userAgent: string): boolean {
  return /\bFirefox\//.test(userAgent);
}
