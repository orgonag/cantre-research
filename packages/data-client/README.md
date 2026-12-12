# @cantre/data-client

Downloads, verifies, caches and loads the national CANTRE snapshot in the browser. It has no
third-party dependencies; it uses `fetch`, Cache Storage, Web Crypto (`crypto.subtle`) and
`DecompressionStream` from the browser, and `@cantre/core` for the decoder.

Research code. The data are mostly 2016 vintage, not surveyed, and carry no safety guarantee.

## What it does

| Export | Does |
|---|---|
| `ensureNetwork(baseUrl)` | tries intact compatible cached builds in order, then fetches online if necessary |
| `fetchNetwork(baseUrl, manifest)` | verifies and decodes the two files once, then attempts to save them for offline use |
| `fetchManifest(baseUrl)` | GET `<baseUrl>/manifest.json`, checks it is a national `cantre.manifest/1` |
| `downloadSnapshot(baseUrl, manifest, onProgress?)` | refuses a `snapshotFormat` it cannot decode, GETs the snapshot and the asset-details file, checks each size and SHA-256, decodes both, then stores both under `cantre-data-<datasetVersion>` and deletes older versions |
| `installedSnapshot()` | `{ datasetVersion, snapshotDate, bytes }` of what is stored, or `null` (reads no data file) |
| `loadNetwork()` | re-checks the stored hashes, gunzips, calls `networkFromSnapshot`; returns `{ net, details, datasetVersion, snapshotDate, attribution, gunzipMs, decodeMs, installed }` |
| `removeSnapshot()` | deletes every stored version |
| `DataClientError` | codes `MANIFEST_INVALID`, `FETCH_FAILED`, `HASH_MISMATCH`, `NOT_INSTALLED`, `UNSUPPORTED_FORMAT` |

The loaded network's `installed` field identifies the verified snapshot in use, or
`null` when the online session could not be saved. Network requests time out after
30 seconds without progress. Each chunk of a data file restarts the timer.

Each function takes an optional last argument `{ fetch, caches }` to replace the browser's, for
tests.

## Guarantees

- **Privacy.** This client requests the same national manifest, snapshot and asset
  details for every location. It omits credentials and referrer, sends no GPS
  coordinates and stores no fixes. The host can see the requester's IP address.
  The app's separate basemap requests can reveal the displayed area. See
  [Layers, sources and privacy](../../docs/QUICK-START.md#layers-sources-and-privacy).
- **Integrity.** A body that is shorter or longer than the manifest's `gzipBytes`, or whose stream
  errors, is rejected before hashing. A body whose SHA-256 is not the manifest's is rejected
  before storing. Neither is ever decoded.
- **Only data this app can read is installed.** A manifest whose `snapshotFormat` is not the
  layout this decoder reads is refused with `UNSUPPORTED_FORMAT` before any request. Files that
  pass their hash are decoded in full before they are stored; a snapshot that does not decode
  (`INVALID_SNAPSHOT`) is never stored and the previous version stays. On a cache miss,
  `ensureNetwork` uses `fetchNetwork` to decode once and return the in-memory result.
  Calling `downloadSnapshot` for a new build and then `loadNetwork` decodes twice.
- **Old data stays.** A new version is stored completely, with the manifest entry last, before
  any other version is deleted. A failed download or a refused write leaves the previous version
  in use. Limit: re-installing the version already installed overwrites it in place, so a
  failure part-way through leaves that version not installed (it is then reported as
  `NOT_INSTALLED`, never decoded half-written).
- **Hash is of the bytes as served.** The SHA-256 in the manifest is of the gzip file. A host that
  adds `Content-Encoding: gzip` to a `.gz` file makes the browser unzip it before the client sees
  it, and the hash check then fails; serve the files as plain `application/gzip` downloads.

Layout of the files: [snapshot.md](../../pipeline/schema/snapshot.md).
