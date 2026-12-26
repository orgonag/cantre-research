# CANTRE research

**CANTRE — Canada Track Rail Estimation** (formerly RailHUD).

A free, open-source research web app for exploring Canadian railway locations using
public data. CANTRE can show a calculated milepost relative to a nearby or selected
mainline, highlight a subdivision, find a milepost or coordinates, and show the
source details of mapped crossings and bridges.

**[Open CANTRE](https://orgonag.github.io/cantre-research/)** ·
[Quick guide](docs/QUICK-START.md) · [Data and licences](docs/DATA-LICENSES.md) ·
[Research evidence and limits](docs/RESEARCH.md) ·
[Report a problem](https://github.com/orgonag/cantre-research/issues/new?template=problem.yml)

Built by Orgo Nag. Code is [MIT-licensed](LICENSE); data stays under each source's own
licence. The app runs in the browser, with no account or app installation required.

## What you can try

- Tap **Find subdivision or milepost** at the top of the map. Enter a name or
  railway to see a whole subdivision, add a milepost or paste latitude and
  longitude in decimal degrees. You can do all three without GPS. The map marks
  search results in orange. Multiple locations and missing mileage are explained.
- Open the site and allow location if you want the live GPS counter. The national
  railway data loads automatically (about 14 MB). **Auto** uses proximity and can
  resolve close choices using direction of travel and recent movement. A warning
  flags uncertain routes, distant projections and closer lines that lack mileage.
- Tap the route name to compare nearby sections or **Search subdivisions** by
  name or railway. **Browse all** also works without GPS. Lock a subdivision to
  follow its closest mapped mainline section, or choose one nearby section to
  keep it fixed. Choose **Auto** to unlock. A fresh fix is required for a reading.
- Pan the map and tap an asset to inspect its public source details. GPS processing
  continues in the compact counter as you explore. **Follow me** returns to the
  blue GPS dot. Searching leaves the GPS route lock unchanged.
- Use **Layers** to filter by railway company, see the company colour legend,
  choose crossing/bridge layers and turn the background map (**Roads and places**) on or off.
  Company labels follow the public source; filtering leaves the GPS counter and
  selected mainline unchanged. See [company display](docs/COMPANIES.md).
- The site hosts its own snapshot of the public railway data. The browser
  verifies and saves a copy when storage is available. Search and GPS run
  locally. **Menu → Data and sources** checks for updates. A saved app and
  rail data can work offline. The background map needs a connection.

## Research status and limits

The [changelog](CHANGELOG.md) lists every release, newest first. The
[research log](docs/RESEARCH.md) holds the checks and measurements.
Browser checks use simulated GPS. Independent field validation, the formal
evaluation report and the methods publication remain unfinished.

Mileposts are **calculated, not surveyed**. The mainline counter is a geometric
reference, including when the device is away from track; it does not establish which
track a person occupies. Source coverage and calibration have gaps, and the NRWN track
records are from 2012 to 2017, depending on the province. Nunavut and Prince Edward
Island are absent from the current snapshot. English and draft French are available.

Research use only. CANTRE is not for safety, operations or track access, and grants
no authority to enter railway property. No percentage-accuracy claim is made.

## Location and privacy

GPS calculations happen on the device, with no stored GPS trace, analytics or
telemetry. Everyone downloads the same national rail-data files.

The background map from OpenFreeMap is **on by default**. Its tile requests disclose the displayed
area and the device's internet address to the provider; when following GPS, that area
can reveal approximate location. Tap **Turn off roads and places** in **Layers** to stop
these requests. A saved off choice is respected. See [data and licences](docs/DATA-LICENSES.md).

The repository is public. No private reference application, railway database,
credentials or private photographs are included.

## Run it locally

You need Node 24, as in [`.nvmrc`](.nvmrc). `package.json` accepts 22.13 or later.

```sh
npm ci
npm run -w app build
node app/e2e/server.mjs
```

Then open <http://127.0.0.1:4179/>. It shows the built app with the small invented railway that
the browser tests use. Search for `Alpha`, or set the browser's simulated location to
52.1, -106.05 to see the GPS counter.

For the real network, first build the national data into `build/national` with the
[data pipeline](pipeline/README.md#run-it). Then start the server with
`CANTRE_DATA_ROOT=build/national node app/e2e/server.mjs`. `CANTRE_E2E_PORT` changes the port.
`npm run -w app dev` serves no rail data, so the app it opens shows a data error.

The public site is only files, with no application server. Its host must send the `.gz` data
files unchanged, without a `Content-Encoding: gzip` header (see the
[maintenance notes](docs/CORE-RAILHUD.md#maintenance-gotchas)). It is deployed by hand with the
[GitHub Pages workflow](.github/workflows/deploy.yml), following
[docs/RELEASING.md](docs/RELEASING.md).

### Checks

Run these before you commit. The browser tests use the app you built above. The browsers have to
be installed only once. `check-docs.mjs` looks for broken links between the documents.

```sh
npm run lint
npm run format:check
npm run typecheck
npm run coverage
node scripts/check-docs.mjs
npx playwright install chromium webkit
npm run -w app e2e
```

WebKit draws a blank map on Linux. There, run only the other browser tests, as CI does:
`npm run -w app e2e -- --project=desktop --project=pixel7 --project=iphone13`.

CI runs those tests on the app as it is published, built for a sub-path and served there:

```sh
npm run -w app build -- --base /cantre-research/
CANTRE_E2E_BASE=/cantre-research/ npm run -w app e2e -- --project=pixel7
```

The pipeline has [its own Python set-up](pipeline/README.md#run-it) and
[checks](pipeline/README.md#development).

## How we work — approved method

Since 2026-10-23 CANTRE is built to research grade, milestone by milestone, each on a
branch with a reviewed PR that the owner approves, following the
[v1 spec](docs/superpowers/specs/2026-10-23-cantre-v1-design.md) and the
[plan roadmap](docs/superpowers/plans/2026-10-23-cantre-roadmap.md). Every formula is
commented with its units, source and limits. The earlier teach-and-build-together
method is kept in the [learning roadmap](docs/LEARNING.md).

## Goal and intended experience

Build a phone-accessible web research app that uses a consenting user's GPS fix to
identify a plausible Canadian railway subdivision and calculate a milepost from
public track geometry and qualified calibration evidence. Show available public
crossings and bridges, source vintage, match ambiguity and uncertainty. Begin with
conventional mainline and shortline rail. LRT coverage is optional. Extend to the US
only after finding suitable public sources and confirming rights and calibration.

Research use only: this app grants no railway access authority and provides no
operational safety guarantee. A calculated milepost is not a surveyed position,
movement authority, protection limit or substitute for railway rules.

## Start here

- [Quick guide](docs/QUICK-START.md): how to use the app.
- [Changelog](CHANGELOG.md): what each release changed.
- [Contributing](CONTRIBUTING.md) and [security](SECURITY.md): how to report a problem or propose a change.
- [App behaviour](docs/CORE-RAILHUD.md): the rules for the map, the GPS counter, route choice and recovery.
- [Releasing](docs/RELEASING.md): how a release is checked, deployed and rolled back.
- [v1 design spec](docs/superpowers/specs/2026-10-23-cantre-v1-design.md): what CANTRE v1 will be and how it is built.
- [Calculation core](packages/core/README.md): the built `@cantre/core` package: its API, method and limits, and the matching state machine (statuses, rules, experimental thresholds, reason codes), tested by synthetic scenario replays.
- [Data pipeline](pipeline/README.md): the built `cantre-pipeline` (NRWN and Transport Canada to chains, anchors, intervals, tiles, manifest, audit and coverage report, and the national snapshot), its output formats and determinism guarantee.
- [Data sources and licences](docs/DATA-LICENSES.md): the sources, versions, the required attribution and the optional basemap.
- [Learning roadmap](docs/LEARNING.md): the earlier teach-and-build-together method (superseded 2026-10-23).
- [Controlled source comparison](docs/SOURCE-COMPARISON.md): verified aggregate findings.
- [Prior-art study](docs/PRIOR-ART.md): TrackPilot lessons and limits, without copying.
- [Additional public layers](docs/LAYERS.md): schema evidence and proposed audits.
- [Projection math tutorial](docs/PROJECTION.md): vectors, worked examples and limits.
- [Illustrated learning journal — October 20](docs/lessons/2026-10-20-projection/README.md): projection math, anchors and track choice.
- [Agent instructions](AGENTS.md): scope, privacy and implementation discipline.
- [Implementation brief](docs/IMPLEMENTATION.md): the first proposed architecture and contracts (superseded 2026-10-23).
- [Staged plan](docs/PLAN.md): the first deliverables and stop conditions (superseded 2026-10-23).
- [Acceptance specification](docs/ACCEPTANCE.md): meaningful behavior tests.
- [Data, licensing and reproducibility](docs/DATA.md): provenance and lawful inputs.
- [Research log and decisions](docs/RESEARCH.md): evidence, gaps and decisions.

## Historical pilot calculation method

The sections below preserve the earlier research history; they are not a description
of the current implementation. Start with the package documentation and latest
[research-log status](docs/RESEARCH.md) for the current method and release evidence.

The October 16 pilot used the older reference calculation described here. The current
independently authored core uses a GRS80 segment-local tangent plane, documented in
[packages/core/README.md](packages/core/README.md).

In the historical pilot, represent a track as an ordered polyline. For each consecutive vertex pair,
project the GPS position onto the segment using a local longitude scaling by
cos(latitude), clamp the projection to the segment, and compare haversine distances.
Select the closest projected point on that candidate polyline. Sum the distances
between all vertices before that point plus the partial last segment.

For two calibrated endpoints A and B, calculate:

`MP = MP_A + (distance_along_A_to_projection / distance_along_A_to_B) * (MP_B - MP_A)`

This follows the saved bends. It does not interpolate across a single straight
line between distant anchors. The curve is still a polyline approximation: sparse
vertices can cut across a real bend. No circular arc or spline reconstructs missing
geometry. Spherical distances, local projection and Float32 coordinates also have
limits. Rescaling to endpoint mileposts means this is not simply converting metres
to miles. Decreasing mileposts work with the same expression.

Example: a bending mapped path of 1,600 metres between MP 100 and MP 101 assigns
MP 100.25 at 400 metres along the path, irrespective of the shorter endpoint chord.

The completed local pilot projected qualified crossing anchors onto a preselected
public track, sorted them along the geometry, bracketed each sample, retained the
vertices between anchors and reused the original numerical interpolation locally.
It rejected duplicate-position and nonmonotonic anchors and did not extrapolate
outside the outer anchors. Missing milepost evidence remained missing.

## Verified Sutherland pilot

Exploratory comparison completed October 16, 2026 near Saskatoon. Eight public
crossing anchors explicitly qualified **Posted** span **MP 109.88–112.52**; maximum
adjacent gap is **0.93 mile**. Five numeric crossings with Unknown qualifiers were
excluded as anchors. No overlapping public marker posts were available: the ten
Sutherland marker records were on the Norco spur. A similarly named Tisdale candidate
was rejected because different subdivision identifiers share the name.

The selected main track has 18 crossing records, three bridge line records and an
excluded culvert. Repeated/missing group IDs mean records are not distinct physical
assets. Bridges lack usable source mileposts. Fifteen crossings fall inside anchor
brackets; three are unscored. Bridge vertices are sample points, not authoritative
engineering mileposts.

| Samples | Scored / total | Mean absolute disagreement (m) | Maximum (m) |
| --- | ---: | ---: | ---: |
| Crossing locations | 15 / 18 | 61.20 | 153.08 |
| Bridge vertices | 9 / 9 | 58.62 | 83.92 |
| Synthetic locations | 63 / 63 | **57.91** | **145.56** |

These are differences between public-calibrated and original calculated mileposts,
converted from miles using 1609.344 m/mile. **They are not surveyed accuracy or GPS
position errors.** All scored public-minus-reference differences were negative.
The 63 points were generated along public geometry, nine inside each anchor interval;
they were not recorded phone fixes. Six interior-anchor leave-one-out checks gave
15.61 m mean absolute and 26.44 m maximum disagreement, an internal-consistency test
rather than independent truth. The local harness passed three parsing and eight
calculation tests; these tests and private fixtures are not shipped here.

## Controlled geometry comparison — observed results

A later bounded study kept the same eight NRCan anchors and 63 sample positions,
then substituted NARN or OSM geometry using the same calculation. NARN changed MPs
by 0.0036 m mean absolute / 0.0211 m maximum; OSM by 0.1274 m / 0.5736 m. Their mean
private-reference disagreements remained 57.91 m and 57.88 m respectively.
These are calculation disagreements, **not 58-metre GPS accuracy**.

NRCan and NARN have nearly identical geometry here. OSM differs slightly, but its
MPs borrowed the same NRCan anchors and are not independently sourced mileposts.
No independent field accuracy was established. RAC is a qualitative reference until
export/reuse rights are verified. See [methods, evidence and limitations](docs/SOURCE-COMPARISON.md).

## Route choice and user control

Priority cases include diamonds/perpendicular crossings and different Class I
railways close together, as well as parallel tracks. Automatic subdivision choice
requires unambiguous evidence under a validated policy. A sole candidate in an
incomplete dataset is not proof. If several routes remain plausible, present explicit
choices with source-supported identities and uncertainty. Let the user lock a route
or subdivision; never silently switch the lock. Contradictory or stale fixes produce
a warning/unresolved state, not an automatic route change. User choice constrains
candidates but cannot improve GPS precision. Thresholds remain to be validated.
See the [selection contract](docs/CORE-RAILHUD.md#live-selection-and-recovery).

## What remains unresolved

The discrepancy cause is **unisolated**. Both sides used the same interpolation
function with different geometry/calibration inputs. No experiment demonstrated
that curves, datum, anchors or track choice caused the observed difference. Do not
fit away the offset or present densification as a fix without controlled evidence.

The public pilot used one preselected track; it did not validate automatic selection
among public parallel tracks or junction branches. The private reference comparison
was cold-start, without heading or prior-track state; its bounding-box candidate
query used a linear equivalent, whose exact-tie order may differ from the original
spatial index. Full GPS/UI history and display extrapolation were not exercised.

Selected public feature revisions were historical (2015). The track accuracy field
contains `10`; its units and definition remain unverified (since verified, see
[DATA.md](docs/DATA.md#geoaccura)), so it is not a 10 m
accuracy claim. Asset/marker accuracy was unknown. LL-83 (NAD83 geographic) was used without
a datum transformation beside reference coordinates. Source-derived offsets below
0.24 m do not prove survey quality. Neither whole-network coverage nor current track
status is established.

The requested **1% tolerance has no agreed denominator or near-zero rule**. Do not
measure it against the absolute milepost label. Agree an absolute chainage tolerance,
a meaningful interval denominator, reporting percentiles, source quality and field
validation method before any pass/fail accuracy claim.

## Historical stack observations and proposal

The inspected original app uses React 19, TypeScript/TSX, Vite 7, pnpm, Leaflet,
Flatbush in a Web Worker and browser `navigator.geolocation.watchPosition`.
Its Node/Hono backend uses Zod/OpenAPI, better-sqlite3 and @duckdb/node-api;
supporting libraries include Tailwind 4, Radix UI, Zustand, TanStack Query and React
Router 7. Vitest and Playwright are its test tools. This is descriptive evidence,
not permission to copy its code or a dependency lock for a new app.

**Superseded proposal (current stack: TypeScript core, Python pipeline, Preact and MapLibre):** independently implement a small TypeScript calculation core with a
React/Vite mobile web shell, Leaflet and an indexed matching worker. Consider local
versioned corridor bundles first; add a backend only for a demonstrated requirement.
Evaluate current versions, licences, browser support, bundle size and alternatives
at implementation time. SQLite/DuckDB are optional preparation tools, not required
browser dependencies. No stack decision is settled by this document.

## Hosting and storage

**M4 decision (2026-10-25):** the app and one national data download are hosted on GitHub Pages
at the address above, with Cloudflare R2 as the fallback if a size limit fails. The owner
enabled Pages on 2026-10-25 and the first deploy ran that day. The older
proposal below (Cloudflare Pages, R2 and regional bundles requested by position) is superseded
for v1: a request by region would reveal approximate location to the host, which is why the app
downloads the whole national snapshot instead.

Earlier proposal, kept for the record: Cloudflare Pages for the frontend and R2 for regional public-data bundles.
The website supplies a small versioned manifest/index; phone-local GPS identifies
relevant regions and boundary buffers, then requests those bundles. Raw shapefiles
or other originals need not be served from the Mac mini. Keep immutable source
snapshots and an independent backup separately from processed delivery data; the
backup destination remains undecided. Preserve full calculation geometry separately
from simplified map/display tiles. Exact formats, precision, region boundaries,
cache policy, hosting configuration and costs remain to be evaluated together.
Region requests can reveal approximate location to the host even if GPS is processed
locally; review that privacy boundary before deployment. See the
[storage proposal](docs/IMPLEMENTATION.md#proposed-storage-and-delivery).

## Sources and preservation

Publisher: Natural Resources Canada (NRCan), National Railway Network (NRWN),
GeoBase Series. Do not conflate NRCan with Transport Canada or infer other agencies'
coverage from this dataset.

- [Official catalogue](https://open.canada.ca/data/en/dataset/ac26807e-a1e8-49fa-87bf-451175a859b8)
- [Saskatchewan English GML ZIP](https://ftp.maps.canada.ca/pub/nrcan_rncan/vector/geobase_nrwn_rfn/sk/nrwn_rfn_sk_gml_en.zip)
- [National directory](https://ftp.maps.canada.ca/pub/nrcan_rncan/vector/geobase_nrwn_rfn/)
- [Open Government Licence – Canada](https://open.canada.ca/en/open-government-licence-canada)

Contains information licensed under the Open Government Licence – Canada.
The Saskatchewan raw archive was preserved locally, separate from processed JSON:
3,693,881 bytes compressed, 75,761,891 bytes across its GML/XSD/XML members. The
October 16 size-only inventory of eleven English provincial/territorial SHP ZIPs
was 29,643,408 bytes; PEI and Nunavut were absent from that listing. At that time no
national bulk download had occurred; the M4 national build later acquired all eleven
packages on 2026-10-24 and 2026-10-25 (see [docs/DATA-LICENSES.md](docs/DATA-LICENSES.md)).
These historical counts are not promises of current availability.

The owner made the repository public on 2026-10-25. Public visibility is not a licence
to import employer material or any other unlicensed data. See the data plan for replay
boundaries and provenance requirements.
