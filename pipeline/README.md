# cantre-pipeline

Deterministic Python pipeline that turns the NRCan National Railway Network (NRWN) and the
Transport Canada Grade Crossings Inventory into chains, anchors, calibrated intervals, assets,
regional tiles, a manifest, an audit log and a per-subdivision coverage report for CANTRE.
Every NRWN province and territory with a published package is registered (see
`NO_PACKAGE` in `provinces.py` for any without one); `build` is run per province, and a national
build stamps one dataset version with `national_dataset_version` (M4).

**Research use only.** Every threshold below is experimental, chosen by inspecting Saskatchewan
data and not validated against ground truth. The coverage report measures internal coverage, not
surveyed accuracy.

## Run it

You need Python 3.12 or later. Work in the repository's top folder. Make a virtual environment
once, and turn it on in every new terminal, so that `python` means the one with this package.

On macOS and Linux:

```sh
python3 -m venv .venv
. .venv/bin/activate
```

On Windows:

```powershell
py -3.12 -m venv .venv
.venv\Scripts\activate
```

Then, on any of them, install once:

```sh
python -m pip install --require-hashes -r pipeline/requirements-dev.txt
python -m pip install --no-deps --no-build-isolation -e pipeline
```

Build one province, or every province in one snapshot. Both download what is missing and check
it. The `acquire` lines do only that, so they can be left out:

```sh
python -m cantre_pipeline acquire --source sk
python -m cantre_pipeline acquire --source tc-gci
python -m cantre_pipeline build --province sk --out build/sk --check-budget
python -m cantre_pipeline national --out build/national
```

- The two `pip` lines install the tested versions and check every downloaded file
  ([locked requirements](#locked-requirements)). To build data without the test tools,
  `pipeline/requirements.txt` is enough.
- `acquire --source ID` takes a province code or `tc-gci`. It checks the cached bytes against
  `pipeline/sources/<id>.json` and fails with `HASH_MISMATCH` on any difference. `--record`
  measures a source and rewrites its record instead (a deliberate, reviewed act).
- A file's hash can be checked only when all of it has arrived, and with `--record` there is no
  hash to check it against. So `acquire` stops a download at 100 MB (`DOWNLOAD_FAILED`). It refuses
  an archive (`UNSAFE_ARCHIVE`) that holds more than 1,000 files and folders or 500 MB, or a file
  name that points outside the archive's own folder. A link in an archive is written as an ordinary
  file. The largest package today is a download of 8 MB that holds 43 files and 69 MB.
- Downloads try up to 5 times, waiting 1, 2, 4 and 8 s, after a timeout, a connection error, a
  download that was cut short or a busy server (HTTP 429, 500, 502, 503 or 504). A hash mismatch
  or any other HTTP error (such as 404) is never retried.
- `build --province PR --out DIR [--raw DIR] [--check-budget]` acquires both sources in verify
  mode, so a changed cached copy stops the build before anything is written. It exits 0 on
  success, 2 on a `PipelineError` and 3 when `--check-budget` finds a tile over the budget (the
  output is still written for inspection).
- `national --out DIR [--raw DIR] [--snapshot-date YYYY-MM-DD] [--check-budget]` builds every
  registered province as `build` does, stamps all of them with one national dataset version, merges
  them into one network and writes `snapshot.bin.gz`, `asset-details.json.gz` and `manifest.json`
  (see "National output"). The exit codes are those of `build`; a published file over 100 MB stops
  the build (`SIZE_GATE`), and an id that two provinces describe differently stops it
  (`MERGE_CONFLICT`). `snapshotDate` is the latest `retrievedUtc` date among the source records
  used, not the wall clock, unless `--snapshot-date` overrides it.
- Raw bytes are cached in `.cache/raw/` (override with `--raw` or `CANTRE_RAW_DIR`); build output
  goes where you say. Both are git-ignored. **Windows deep checkouts need a short
  `CANTRE_RAW_DIR`** (for example `C:\cv-raw`): the extracted NRWN files sit under a 64-character
  hash directory and a long repository path can pass `MAX_PATH` (260), which `acquire` reports as
  `INCOMPLETE_EXTRACTION`.

### Output tree

```
DIR/manifest.json            versions, config and its SHA-256, sources, totals, per-tile SHA-256
DIR/tiles/<key>.json         regional tiles, key = "<floor(lat/0.25)>_<floor(lon/0.5)>"
DIR/audit/<pr>.jsonl         every stage's audit lines (one canonical JSON object per line)
DIR/reports/coverage-<pr>.json   per-subdivision coverage, machine readable
DIR/reports/coverage-<pr>.md     the same as a table, with the dataset version and source hashes
```

Tile and manifest formats are the JSON Schemas in [`schema/`](schema/) (`cantre.tile/1`,
`cantre.manifest/1`). `latE6`, `lonE6` and a chain piece's `sMm` are delta-encoded integers
(first value absolute, then differences); anchor `sMm` and asset `sStartMm`/`sEndMm` are absolute.
`s` is millimetres along the chain; `mp` is miles as published. Each tile segment carries
`geoAccuracyM`, the source's `GEOACCURA` in whole metres (`null` when the source says `-1` or
nothing); it is the source's stated figure, not a verified accuracy. A tile asset's `posted`
carries a `tier` and can be `unverified` (a marker post or station whose qualifier is `Unknown`).

`snapshotDate` is the day of the download. The track records are older, and the manifest gives
their age in `provinces.<code>.trackRecordYears`: the `oldest` and the `newest` year in which one
of the province's track records was created or revised
([record dates](../docs/DATA.md#record-dates)). The key is absent when no track record has a usable
date.

A line asset (bridge, tunnel) has `sStartMm <= sEndMm`: **its direction is not preserved**, and
neither is the stored vertex direction of a segment or line asset (vertices are written in a
canonical direction so reversing a record cannot change a byte).

### National output

```
DIR/snapshot.bin.gz          the whole network in one lean binary file (schema/snapshot.md)
DIR/asset-details.json.gz    layer and source attributes of every asset, by asset id
DIR/manifest.json            cantre.manifest/1 with snapshot, assetDetails, snapshotDate; tiles: []
DIR/build/<pr>/              each province's ordinary build tree (tiles, audit, reports)
```

The byte layout of the snapshot is the contract in [`schema/snapshot.md`](schema/snapshot.md); the
app's decoder is written from it. The provinces' tiles are built (and size-checked against the
tile budget) but not published: the manifest lists no tiles. Provinces are merged by id; chains
are never joined across a province border, because NRWN clips each province at its border.

**Dataset version and the release rule.** The national dataset version is
`nrwn-national-<sha8>+cantre.<pipeline version>`, where `sha8` is the first 8 hex characters of
the SHA-256 over every input package hash (each province and `tc-gci`) and the configuration's
SHA-256 (`configSha256`), so a new input or a changed threshold is a new version. The pipeline's
code is not hashed. **Release rule: any change to pipeline code that changes the output bytes must
bump `__version__` in `cantre_pipeline/__init__.py`.** Otherwise two different data sets would
have one version, and nobody could tell which one a device has. A deployment compares the new data
with the live data and stops when this rule was forgotten (`scripts/check-version.mjs`). The
manifest also records `snapshotFormat`, the snapshot's byte-layout version
(`schema/snapshot.md`), so an app can refuse a layout it cannot decode before downloading anything.

A package may leave a layer out when NRCan has no features for it (`MARKERPOST` in NL and YT,
`STRUCTURE_0` in MB). Such a layer reads as empty and the build writes one `LAYER_ABSENT` audit
line; any other missing layer, or a layer with only some of its files, is still `SCHEMA_DRIFT`.

### Site layout

`python pipeline/scripts/lay_out_site_data.py NATIONAL_DIR SITE_DIR` writes the site's `data/` folder
from a national output: `SITE_DIR/data/manifest.json` (at a fixed path) and
`SITE_DIR/data/<datasetVersion with + as ->/` holding the snapshot and the asset-details file. Only
the two `path` values of the manifest change; the data files are copied byte for byte. The layout
code (`cantre_pipeline.site_layout`) is shared with the browser-test fixture generator, and the
deploy workflow uses it before it
[checks the site](../docs/RELEASING.md#what-the-run-checks-by-itself).

### Pipeline stages

`acquire` -> `reader` -> `validate` -> `chains` -> `anchors` -> `intervals` -> `assets` ->
`tiles` -> `manifest` + `report`, orchestrated by `build.py`. Each stage is a pure function over
typed dataclasses; only `acquire`, the CLI and the writers touch the disk or network.

## Determinism

The same raw bytes and the same configuration give **byte-identical** output, whatever the input
record order, the vertex direction of a record or `PYTHONHASHSEED`, with one exception: when
several TRACK records share a `TRACKSEGID`, the `~1`, `~2` suffixes that keep their keys distinct
follow file order (Decision 1), so reordering those records can change their keys. JSON is canonical (sorted
keys, `separators=(",", ":")`, UTF-8, LF, one trailing newline), gzip size is measured at level 9
with every header byte pinned (`mtime=0`, OS byte 255, so the bytes do not depend on the platform), chain ids are content hashes and no wall-clock time is written. Tests: the
synthetic build under `tests/golden/synthetic/` (regenerate with
`python pipeline/scripts/make_golden.py`; it contains no NRWN data) is compared by tree hash
against fresh builds made with two hash seeds and with shuffled and reversed input. CI builds
Saskatchewan twice with different seeds and runs `diff -r`. A Vitest contract test
(`packages/core/test/pipeline-contract.test.ts`) runs `@cantre/core` on the golden tiles.

## Geodesy

`cantre_pipeline.geodesy` is a line-for-line port of `@cantre/core` (GRS80, tangent plane at the
segment mid-latitude, segments over 2 km subdivided for distance only, clamped projection).
`fixtures/geodesy-golden.json` is checked by both pytest and Vitest: the two languages agree
within 1e-6 m and both are within 1 mm of GeographicLib on segments of 2 km or less.

**Datum note.** Shapefile coordinates are (x = longitude, y = latitude) in NAD83(CSRS98) and are
used as-is, with no datum transformation, as if they were WGS 84 (spec section 3): a bias of
roughly 1 to 2 m that the v1 evaluation measures rather than corrects.
**Z values are read and ignored.** All distances and `s` are computed from coordinates quantised
to integer microdegrees.

## Configuration

One frozen `PipelineConfig` (`config.py`). The manifest records every value and the SHA-256 of
the canonical JSON. **Every threshold is experimental**; only the two format constants are not
judgements.

| Field | Default | Meaning |
|---|---|---|
| `snap_deg` | 1e-7 deg | topology snap tolerance for segment endpoints (about 1 cm) |
| `coord_scale` | 1,000,000 | integer units per degree in tiles (format constant) |
| `s_scale` | 1000 | integer units per metre of `s` in tiles (format constant) |
| `anchor_max_residual_m` | 25 m | largest point-to-chain distance for a point to anchor |
| `crossing_merge_max_gap_m` | 200 m | records of one crossing number farther apart than this along a chain stay separate anchors |
| `slope_tolerance` | 0.15 | allowed disagreement between the mileage and the track length of two neighbouring anchors, as a fraction of that length |
| `slope_min_span_m` | 800 m | for closer anchors the allowance stays at `slope_tolerance` times this length (120 m); it is never unlimited (R31) |
| `pair_max_error_mi` | 1.0 mi | at any spacing, the mileage and the track length of two neighbouring anchors may not differ by more than this (R32) |
| `outlier_min_deviation_mi` | 0.25 mi | an anchor farther than this from the straight line between its two neighbours is an outlier when they agree with each other (R32) |
| `outlier_min_deviation_ratio` | 3.0 | the two neighbours agree when their own disagreement with the track length is at most the deviation divided by this (R32) |
| `anchor_collapse_span_m` | 30 m | equal-mileage anchors this close along `s` are merged |
| `mp_equal_tol_mi` | 0.005 mi | mileposts within this are equal (NRWN resolution is 0.01 mi) |
| `posting_step_mi` | 0.01 mi | NRWN mileage posting step; anchors within the collapse span conflict only when their spacing leaves a mileage difference larger than this (R19) |
| `tc_max_disagreement_mi` | 0.05 mi | largest NRWN vs Transport Canada mileage disagreement |
| `unverified_max_deviation_mi` | 0.05 mi | largest deviation of an unverified anchor from the line between the two better anchors around it |
| `tile_lat_deg` / `tile_lon_deg` | 0.25 / 0.5 deg | tile height / width |
| `tile_buffer_m` | 2000 m | margin around a tile that still lists edges and assets |
| `tile_budget_gzip_bytes` | 500,000 | per-tile size budget after gzip (`--check-budget`) |

## Audit reasons

Nothing is dropped silently. Every rejected record gets exactly one `rejected` line; kept
records and informational notes get `info` lines. The set of reasons is closed
(`audit.AuditReason`), and a test compares it with this table:

| Group | Reasons |
|---|---|
| Geometry | `NULL_GEOMETRY`, `MULTIPART_GEOMETRY`, `COORD_OUT_OF_RANGE`, `DEGENERATE_SEGMENT` (rejected); `VERTEX_DEDUPED` (info) |
| Identity | `DUPLICATE_NID`, `DUPLICATE_SEGID`, `UNKNOWN_DOMAIN_VALUE` (info; the last is rejected for an unknown structure type) |
| Anchor value | `NOT_POSTED`, `UNIT_NOT_MILE`, `MILEAGE_SENTINEL`, `POSTED_SENTINEL` (rejected) |
| Anchor location | `TRACK_NOT_FOUND`, `TRACK_NOT_CHAINED`, `SUBDIVISION_MISMATCH`, `RESIDUAL_TOO_LARGE`, `AMBIGUOUS_TRACK` (rejected) |
| Anchor merge and rules | `ANCHOR_CONFLICT`, `ANCHOR_OUTLIER`, `SOURCE_DISAGREEMENT`, `UNVERIFIED_DEVIATION` (rejected); `ANCHOR_MERGED`, `ANCHOR_COLLAPSED` (info) |
| Transport Canada join | `TC_SPUR_CROSSING`, `TC_SUBDIVISION_MISMATCH`, `TC_BAD_MILE` (rejected when they decide the fate of a crossing that is not usable as posted; `info` on a Posted crossing whose TC cross-check could not run), `TC_NO_ROW` (info, same case), `TC_DUPLICATE_NUMBER` (info) |
| Topology | `JUNCTION_OFF_NETWORK`, `CHAIN_CYCLE` (info) |
| Scope | `NOT_CHAINED_CLASS`, `NOT_OPERATIONAL`, `SECOND_SUBDIVISION_IGNORED` (info) |
| Assets | `ASSET_UNPOSITIONED` (info: the asset is kept but has no chain position; the cause is in the detail) |
| Package | `LAYER_ABSENT` (info: an optional layer the package does not publish) |

Audit lines are sorted by `(layer, nid, reason, detail)` so the file does not depend on input
order. The coverage report's `auditByReason` reproduces these counts exactly.

## Development

```
python -m pytest pipeline
python -m ruff check pipeline
python -m ruff format --check pipeline
python -m mypy --strict pipeline/src pipeline/tests pipeline/scripts
```

Six tests read the real Saskatchewan files. They are skipped unless `CANTRE_RAW_DIR` names the
folder that `acquire` filled. On macOS or Linux: `CANTRE_RAW_DIR=.cache/raw python -m pytest pipeline`.

Regenerate the geodesy golden file with `python pipeline/scripts/make_geodesy_golden.py`, the
synthetic build golden with `python pipeline/scripts/make_golden.py` and the browser-test data
with `python pipeline/scripts/make_e2e_fixture.py`. `measure_residuals.py` and
`diagnose_posted_only.py` (both read the acquired raw cache) print the evidence behind two
RESEARCH.md findings.

### Locked requirements

`pyproject.toml` gives one version for each package that is used directly. Two lock files add the
packages which those need in turn, and the SHA-256 of every file. With `--require-hashes`, pip
refuses a file that was changed on the package index.

- `requirements.txt`: what a build of the data needs.
- `requirements-dev.txt`: the test, lint and type tools as well.

They hold a ready-made file (a wheel) of each package for Python 3.12, 3.13 and 3.14 on Linux,
macOS and Windows. They allow nothing else, because building a package from its source would first
download tools that have no hash. Installing the pipeline itself is such a build. Both files
therefore include its build tool, setuptools, and `--no-build-isolation` makes pip use that copy.

After changing a version in `pyproject.toml`, run both commands again with
[uv](https://docs.astral.sh/uv/), in the repository's top folder:

```
uv pip compile --universal --python-version 3.12 --exclude-newer P7D --generate-hashes --only-binary :all: --emit-build-options pipeline/pyproject.toml --group pipeline/pyproject.toml:build -o pipeline/requirements.txt
uv pip compile --universal --python-version 3.12 --exclude-newer P7D --generate-hashes --only-binary :all: --emit-build-options pipeline/pyproject.toml --extra dev --group pipeline/pyproject.toml:build -o pipeline/requirements-dev.txt
```

They change only what has to change, and nothing when the files are up to date. They take no version
that is less than a week old (`P7D`), so that a hijacked release has time to be found. Add
`--upgrade` to take newer versions of the indirect packages too. `test_requirements.py` fails while
a lock file does not match `pyproject.toml`.

### Pipeline 0.2.0: close anchors that disagree, and source names

**Close anchors.** Up to 0.1.1 the slope test was skipped for neighbouring anchors less than
`slope_min_span_m` (800 m) apart. A jump of any size passed, and mileposts were interpolated
across it: over a wrong posting between good ones, and over the point where a subdivision
changes from one mileage system to another. Neighbours at any spacing must now satisfy

`| |Δmp| × 1609.344 − Δs | ≤ slope_tolerance × max(Δs, slope_min_span_m)`

with `Δmp` in miles and `Δs`, the track length between them, in metres. From 800 m up this is the
old test. Below it the allowance is 120 m, which still leaves room for the 0.01 mi posting step
(about 8 m for each anchor). The track between two anchors that fail has no milepost. Where one
anchor disagrees with both of its neighbours and they agree with each other, that anchor is
dropped (`ANCHOR_OUTLIER`). The same measure decides which goes first. Where it is equal, as for two
neighbours that contradict each other, the one farther from the line between its own neighbours goes
(ruling R40). Ruling R31 in [RESEARCH.md](../docs/RESEARCH.md#decision-register) records the
reasoning and the limits.

**Long spans.** 15 % of a long span is several miles. At any spacing, two neighbours may now
differ by at most `pair_max_error_mi` (1 mile). An anchor is also dropped when it lies more than
`outlier_min_deviation_mi` (0.25 mi) from the straight line between its two neighbours and their
own disagreement with the track length is at most a third of that. This holds even if the anchor
passes the test above. See ruling R32 in the same register.

**One tier after the other.** Outliers are now looked for among the `posted` anchors first, then
among the `tc` ones, then among the unverified ones, each time beside the better anchors that were
kept. A marker post can therefore no longer protect a wrong posting that the postings on both sides
contradict. An unverified anchor close to the line between two better ones may make the mileage
finer. Where it would leave a hole in the stretch, it is dropped (`UNVERIFIED_DEVIATION`). See ruling
R39.

**Where a record anchors.** A bridge or tunnel line now anchors at the middle of its length, not
at its first vertex: the source does not say which end its mileage belongs to. Records of one
crossing number more than `crossing_merge_max_gap_m` (200 m) apart along a chain keep separate
anchors, because the chain passes the road twice.

**Source names.** The published attribute tables hold Windows-1252 text but were read as
Latin-1, so dashes and curly apostrophes in names became control characters. They are now read
as Windows-1252, and a byte it does not define stops the build with `SCHEMA_DRIFT`. So does a
table that does not declare this encoding in its header, or whose `.cpg` file names another one:
the names of a package in UTF-8 would otherwise be read with wrong letters. Chains now
carry the operator's full name (`OPERATOENA`) instead of its mark, as unchained track already
did. The crossing inventory's subdivision names are matched by the
[join rule](../docs/DATA.md#tc-grade-crossings-inventory-pipeline-source), which now ignores
accents and reads a French direction as English.

**Unknown codes.** The pipeline compares six coded fields with fixed values: `TRACKCLASS`,
`STATUS`, `SUB1DISTY`, `SUB1UNITDI`, `STRUCTYPE` and `TRAJUNCTYP`. Five or more records of a layer
with an unknown code in one of them now stop the build with `SCHEMA_DRIFT`. A record that is marked
as deleted stops it too, because the reader would give every later record the position of its
neighbour.

**Age of the records.** The manifest now says how old each province's track records are
(`trackRecordYears`, under [Output tree](#output-tree)). Until now it gave only the day of the
download.

Apart from the checks that stop the build, these changes alter the output, so the pipeline version
and the generated fixtures advanced together.

### Pipeline 0.1.1: ID-independent interval calculation

Anchor order is `(s_m, tier rank, mp, id)`. For a collapsed run the representative is
selected by `(tier rank, mp, s_m, id)`; equal-error outliers are processed by ascending
`s_m`, then `mp`, then ID after the existing tier/error priorities. These numeric
orders are deterministic tie-breaks, not evidence that lower mileage is more accurate.
Tier precedence, conflict detection, thresholds and interpolation rules are unchanged.
Previously renaming IDs could change collapse membership and the resulting interval.
The pipeline version and generated fixtures were advanced together to invalidate old
snapshot identities.
