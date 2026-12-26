/**
 * Machine-readable reasons the data client refuses to install or load data. Callers branch on
 * `DataClientError.code`, never on the message.
 *
 * - `MANIFEST_INVALID`: the manifest is not a usable `cantre.manifest/1` national manifest.
 * - `FETCH_FAILED`: a request failed, the download was short, long or interrupted, or the
 *   browser has no SHA-256. The previous install is untouched.
 * - `STORAGE_FAILED`: the browser has no Cache Storage, or would not write or read a copy (no
 *   space left, or storage is blocked). The download itself was sound, so repeating it does not
 *   help. The previous install is untouched.
 * - `HASH_MISMATCH`: a file's SHA-256 is not the manifest's. The file is neither stored nor
 *   decoded.
 * - `NOT_INSTALLED`: `loadNetwork` was called with nothing installed.
 * - `UNSUPPORTED_FORMAT`: the manifest's `snapshotFormat` is not the one this decoder reads (a
 *   newer build needs a newer app). Nothing is downloaded, stored or deleted.
 * - `UNSUPPORTED_BROWSER`: the browser cannot decompress the files (Safari before 16.4). Nothing is
 *   downloaded, stored or deleted, and only a newer browser helps. The app gives the same code
 *   for a browser that cannot lay out its screens.
 *
 * A snapshot that downloads and hashes correctly but cannot be decoded is a core error
 * (`CoreInputError`, code `INVALID_SNAPSHOT`), not one of these. `downloadSnapshot` decodes
 * before it stores, so such a snapshot is never installed and the previous install stays.
 */
export type DataClientCode =
  | 'MANIFEST_INVALID'
  | 'FETCH_FAILED'
  | 'STORAGE_FAILED'
  | 'HASH_MISMATCH'
  | 'NOT_INSTALLED'
  | 'UNSUPPORTED_FORMAT'
  | 'UNSUPPORTED_BROWSER';

/** A short text for a caught value of unknown type (an `Error`'s message, or the value as text). */
export function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** Error thrown by the data client. The message never contains coordinates or user data. */
export class DataClientError extends Error {
  readonly code: DataClientCode;

  /**
   * @param code - Stable reason code.
   * @param message - Optional human-readable detail; defaults to the code.
   */
  constructor(code: DataClientCode, message?: string) {
    super(message ?? code);
    this.name = 'DataClientError';
    this.code = code;
  }
}
