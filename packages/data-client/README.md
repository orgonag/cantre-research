# @cantre/data-client

Downloads, verifies, caches and loads the national CANTRE snapshot in the browser. It has no
third-party dependencies; it uses `fetch`, Cache Storage, Web Crypto (`crypto.subtle`) and
`DecompressionStream` from the browser, and `@cantre/core` for the decoder.

Research code. The data are not surveyed and carry no safety guarantee. The track records are from
2012 to 2017, depending on the province.

## What it does

| Export | Does |
|---|---|
| `ensureNetwork(baseUrl, env?, hooks?)` | tries intact compatible cached builds, the last one saved first, then fetches online if necessary |
| `fetchNetwork(baseUrl, manifest, env?, hooks?)` | verifies and decodes the two files once, then attempts to save them for offline use |
| `fetchManifest(baseUrl)` | GET `<baseUrl>/manifest.json`, checks it is a national `cantre.manifest/1` |
| `downloadSnapshot(baseUrl, manifest, onProgress?)` | refuses a browser that cannot decompress the files and a `snapshotFormat` it cannot decode, GETs the snapshot and the asset-details file, checks each size and SHA-256, decodes both, then stores both under `cantre-data-<datasetVersion>` and deletes older versions |
| `installedSnapshot()` | `{ datasetVersion, snapshotDate, bytes, packageVersions, trackRecordYears?, sha256 }` of what is stored, or `null` (reads no data file) |
| `loadNetwork()` | re-checks the stored hashes, gunzips, calls `networkFromSnapshot`; returns `{ net, details, build, datasetVersion, snapshotDate, attribution, gunzipMs, decodeMs, installed }` |
| `removeSnapshot()` | deletes every stored version |
| `stallGuard(caller?)` | watches one download: `signal` goes to the request, `progress()` is called whenever something has come, `end()` at the end. After 30 seconds without progress, or when the `AbortSignal` of the caller says so, it breaks the request off |
| `DataClientError` | codes `MANIFEST_INVALID`, `FETCH_FAILED`, `STORAGE_FAILED` (the browser has no Cache Storage, or would not write or read a copy), `HASH_MISMATCH`, `NOT_INSTALLED`, `UNSUPPORTED_FORMAT`, `UNSUPPORTED_BROWSER` (no `DecompressionStream`, as in Safari before 16.4) |

The loaded network's `build` is the SHA-256 of its snapshot file. It names the build exactly,
while two builds could carry the same dataset version. The `installed` field identifies the
verified snapshot in use, or is `null` when the online session could not be saved. Network requests
time out after 30 seconds without progress, and each chunk of a data file restarts the timer. The
app uses the same `stallGuard` for the map's own files and for the tiles of the basemap.

`trackRecordYears` gives the oldest and the newest year of each province's track records, by
province code. It is absent for data that an older pipeline built or an older app saved, and it
leaves out a province whose records have no usable date. A malformed value in a downloaded
manifest is refused (`MANIFEST_INVALID`). In a stored manifest only that value is ignored: nothing
is calculated from the years, and refusing the copy would leave a user who is offline with no data.

The optional environment `{ fetch, caches }` supplies test doubles for browser services.

### Using the map while asset details load

On a download, `hooks.onProgress` reports cumulative compressed bytes across both files.
`hooks.onTracks` receives the rail network after size, hash, decoding and dataset identity
checks, before the client requests the asset details. The app can use that network for
GPS matching and subdivision searches. This first result has `details: {}` and
`installed: null`. Wait for the promise to resolve before displaying full source
attributes or reporting that offline data was saved. The complete result reuses the
same network object.

If the details fail to download or validate after `onTracks`, the client calls
`hooks.onDetailsFailed(retry)` once before the promise rejects. Callers can keep
using the verified tracks in memory. Each `await retry()` requests only the details
from the original manifest and repeats all checks on them. If that fails and the server now
has another build, `await retry(true)` loads that build from the start and calls
`hooks.onTracks` again. That is a whole download, so pass `true` only when the user has asked
for the retry. Run one retry at a time. An `AbortSignal` as the second argument breaks the request
for the details off, and the promise then rejects. Details that had already arrived are still
decoded and stored, and it resolves.
Discard the retry function on success or when changing sessions so the compressed
snapshot can be released. The client never installs a partial build.

On a cache hit, `ensureNetwork` verifies both stored files and returns the complete
result without invoking these callbacks. When a stored copy cannot be used, it calls
`hooks.onStoredRejected(code)` and goes on to the next copy or a download.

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
