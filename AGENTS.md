# Instructions for implementation agents

Read README.md and all docs before proposing a change. Start with these:

- [README.md](README.md), with the commands that run and check the app.
- [The v1 spec](docs/superpowers/specs/2026-10-23-cantre-v1-design.md), the governing design.
- [docs/CORE-RAILHUD.md](docs/CORE-RAILHUD.md), how the app must behave.
- The README of the package you will change: [core](packages/core/README.md),
  [data client](packages/data-client/README.md) or [pipeline](pipeline/README.md).
- For a calculation or matching rule, the [decision register](docs/RESEARCH.md#decision-register).
- For a data source, [docs/DATA-LICENSES.md](docs/DATA-LICENSES.md) and [docs/DATA.md](docs/DATA.md).

This repository holds the research docs, calculation core, matching engine, public-data
pipeline and browser app. Do not describe planned features as built.

## Scope and rights

- Work in this repository; preserve the archived source application unchanged.
- Independently author implementation. Do not copy employer/private source,
  coordinates, fixtures, database records, photos or credentials without established
  rights and explicit authorization. Never commit downloaded private reference data.
- The repository is public: the owner made it public on 2026-10-25, accepting that
  its full history, commit emails and the private-reference summary are published.
  Treat everything committed as public. Enabling Pages, deploying and external
  telemetry each still need the owner's explicit go-ahead. The owner chose MIT for independently authored code (2026-10-23); data
  stays under each source's own licence (NRWN: OGL-Canada). Never imply rights over
  material we did not author. Downloading every public NRWN province package for the
  pipeline is authorized by the v1 spec, as is the Transport Canada Grade Crossings
  Inventory CSV (owner adopted it 2026-10-24). RAC and any other source still need a
  go-ahead.
- Public source ingestion must preserve publisher, licence, source URL, retrieval
  timestamp, version evidence, CRS, checksums and transformation recipe.
- Do not record or upload phone location by default. Explicit user opt-in is required
  for any retained/exported trace; show what leaves the device.

## Implementation discipline

On 2026-10-23 the owner replaced the line-by-line learning method: build CANTRE to
research grade, "with all the bells and whistles", comment the math and code
thoroughly, and get it ready for release. The governing design is
[the v1 spec](docs/superpowers/specs/2026-10-23-cantre-v1-design.md), and its
implementation plan sets the order of work.

Work milestone by milestone, each on a branch with a reviewable PR that the owner
approves before the next. Comment every formula with its units, source and limits,
so the owner and reviewers can follow the method from the code. Recheck current
dependency versions and licences before adding any. Never copy the old app.
[LEARNING.md](docs/LEARNING.md) remains the record of the earlier lessons.

Keep units explicit. Separate cross-track residual, along-track distance, calculated
milepost, ambiguity and survey accuracy. A small residual is not a confidence interval.
Do not fabricate missing values, silently bridge topology gaps, interpolate across
milepost discontinuities or extrapolate beyond qualified anchors.

Every numerical claim needs a dataset version, metric definition and evidence.
The 57.91 m mean / 145.56 m maximum are diagnostic disagreements, not truth. Do not
claim 1% compliance until its denominator and near-zero rule are agreed.

Run tests appropriate to each change, record commands/results and disclose untested
behavior. PR descriptions must distinguish implemented, tested and deferred work.
Put no attribution lines in commits or PRs (owner rule). The M1 to M3 plans ask for a
`Co-Authored-By` line; that is history.
Do not publish private paths, raw per-location results or original source snippets
in issues, PRs or documentation. Research use conveys no access authority or safety
guarantee. LRT is optional and must not block the conventional-rail pilot.

Owner priority: diamonds/perpendicular crossings and nearby different Class I routes.
Use validated evidence for automatic choice, explicit user selection for ambiguity,
and a visible route/subdivision lock with no silent switching. Stale/conflicting
fixes must not produce a current confident match. Selection does not improve GPS
precision. Read [docs/PROJECTION.md](docs/PROJECTION.md) and the
[selection contract](docs/CORE-RAILHUD.md#live-selection-and-recovery) before implementing.

Preserve full calculation geometry separately from simplified display tiles. Do not
copy TrackPilot code or data; prior-art study is not an import authorization. Treat
GPL code, OSM ODbL data and each upstream source licence separately. The app is hosted
on GitHub Pages and deployed by hand, as [docs/RELEASING.md](docs/RELEASING.md)
describes. Keep raw snapshots,
licences, hashes and acquisition/feature dates distinct. The national dataset is built by the existing deployment workflow; current release evidence
is recorded in docs/RESEARCH.md. Preserve the original calculation locally as a comparison baseline, never
as ground truth or material cleared for redistribution.

## Core RailHUD branch (2026-10-25)

The owner authorized the core HUD/map build described in [docs/CORE-RAILHUD.md](docs/CORE-RAILHUD.md).
Use its map-first startup contract instead of the older manual-download/optional-map UI.
One persistent GPS watch starts alongside automatic verified data loading. Preserve the
existing strict matcher and route-lock semantics; the HUD also offers the separately labelled
nearest-mainline projection authorized on 2026-10-26, including off-network fixes.
No private source imports, entries or backend.
Cache failures must not block a verified online session. The owner changed the basemap default to on (2026-10-26); respect a saved off choice
and keep the OpenFreeMap disclosure in Layers/About.
Push GPS markers when their sources exist even while MapLibre reports source loading;
`isStyleLoaded()` is not a safe per-fix gate. Keep map/list asset limits aligned.

Full tests are required before committing: the [app checks](README.md#checks) and the
[pipeline checks](pipeline/README.md#development). The owner authorized fixing the pipeline's
ID-dependent interval property on 2026-10-26. Pipeline 0.1.1 uses numeric tie-breaks before
IDs in anchor ordering, collapse representative selection and equal-error outlier priority.
Keep IDs for provenance only after numerical choices are fixed. Changes to generated bytes
require a pipeline version bump and regenerated synthetic/browser fixtures; never disable
the ID-renaming property. Actual-device/field tests remain distinct from mocked GPS.
[Pipeline 0.2.0](pipeline/README.md#pipeline-020-close-anchors-that-disagree-and-source-names)
replaces 0.1.1. It keeps this order, tests neighbouring anchors more strictly (rulings R31, R32
and R39 in the [decision register](docs/RESEARCH.md#decision-register)) and reads source names as
Windows-1252.

CI runs all browser tests in Chromium on Linux, and seven of the files unchanged in WebKit on
macOS (`safari-core` in [playwright.config.ts](app/playwright.config.ts)).
Linux WebKit rendered a blank WebGL screenshot; do not remove the GPS-dot pixel
assertion or treat emulation as physical iPhone validation. Every browser test uses the `page`
of [helpers.ts](app/e2e/helpers.ts), which keeps the tests off other sites. A test that answers
requests itself also sets `answersRequests`, or WebKit does not ask it. A WebKit test is repeated
only when its browser lost the map (`retries` in the config). Every other failure counts at once.

## Phone follow-up (2026-10-26)

Follow the [current HUD layout](docs/CORE-RAILHUD.md#map-search-and-live-position)
on narrow phones, short landscape windows and wide screens.
The mainline HUD lookup expands beyond the strict matcher's radius and selects the
nearest Main-class chain with usable mileage; spurs/sidings/yards cannot hide it.
Keep uncalibrated mainlines selectable, label unverified reference points, and retain
explicit locks even without mileage. Auto is an explicit unlock. Use each chain's
nearest pass, never a farther calibrated pass. Show distance and mode; no extrapolation
or fabricated milepost. Without a fresh fix, hide live readings and nearby choices
while keeping the national subdivision picker available. The strict
matcher remains diagnostic in Position details; only reuse direction for the same chain.
Legacy privacy tests start with a real saved basemap-off choice; a separate fresh-visit
case must test default-on and persistent opt-out. Ignore generated build/ in linters.

Feature details use plain-language labels but preserve source values and unknowns.
Resolve subdivision names from the asset's own posted/chain associations, never the
phone's current route. Keep published, TC, unverified and calculated mileposts distinct,
including separate subdivisions at a diamond. Retain raw fields and record/dataset IDs
under Source record; a missing TC ID or milepost is not inferred from a nearby feature.

## Follow and explore (2026-10-26)

The two primary flows are a live mainline counter with GPS following, and free map
exploration with per-asset information. Panning (including keyboard arrows) or tapping
the map pauses camera following, not the GPS session or selected mainline. Zoom alone
keeps follow active. Follow me explicitly restores following and closes map inspection.
Exploration uses a compact GPS counter; map taps never become GPS fixes or route locks.
A tapped asset uses a non-modal dialog panel so the map and other assets remain usable.
Other sheets remain modal. Modal sheets use a native dialog; the asset panel exposes dialog semantics without
making the map inert. Escape for non-modal inspection is handled explicitly. Highlight the selected marker,
retain its identity through GPS/viewport updates, and rank touch hit targets in screen
pixels rather than by renderer order. Preserve source-specific asset facts and unknowns.

Keep the asset panel frame overflow-hidden with a separate scrolling body. Chromium
painted a white rectangle above a fixed overflow-auto panel over WebGL; the pixel
regression checks that the exposed map stays visible. Keep the close button outside
the scrolling body and the panel below the map centre in portrait layouts.
The GPS counter (`.rail-hud`) and the map tap panel (`.map__tap`) follow the same rule:
a frame that does not scroll and a body that does.

## Publication preparation (2026-10-30)

Public-facing copy must describe the current nearest/selected-mainline HUD separately
from the strict matcher and the historical private-baseline pilot. Do not reuse the
historical haversine/Float32 method paragraph as the current GRS80 core method.
The basemap defaults on, so local GPS processing must not be described as eliminating
approximate-location disclosure: viewport tile requests reveal the displayed area.
Check the live manifest and deployment receipt before updating release status; dated
research entries retain their original pre-deployment statements as history.
The quick-start guide is docs/QUICK-START.md. A public research-tool announcement does
not mean M5 evaluation, independent field validation or M6 publication is complete.

Sheet focus and Escape setup use a layout effect. A passive effect lets a non-modal
asset panel become visible before its key handler exists; immediate Escape can be
lost. Keep the existing immediate-Escape browser check, including mobile layouts.

## Railway company display (2026-10-30)

Company colours/filters are presentation only. Keep the full network in matching
and the GPS mainline search even when a company is hidden on the map. Filter map
tap results and the shared marker/list set consistently; restore filters after a
basemap style reload. The blue GPS marker must stay independent of company colours.
Source aliases and known conflicts are documented in docs/COMPANIES.md. Never turn
Unknown into a named operator, infer current CPKC ownership from old CPR records,
or collapse the conflicting SRCL/West Coast names. Asset companies come only from
explicit chain/subdivision associations, never the user's selected route.

## Live tracker audit (2026-12-12)

[Live selection and recovery](docs/CORE-RAILHUD.md#live-selection-and-recovery)
updates the earlier nearest-only guidance. Keep the national subdivision picker
independent of GPS, the nearby list and company filters. Preserve separate section
and subdivision locks. A supported Auto choice must refer to the same chain pass.
Keep ambiguity and fallback warnings visible, including while exploring.
The GPS watch, startup and manual data repair share one session. Retain the
offline map-rendering check and endpoint regressions. Matching uses immutable
geometry and stored vertex positions. Never retain a location in the bounds cache.

## Map search and startup

Follow the [map search contract](docs/CORE-RAILHUD.md#map-search-and-live-position).
Keep search destinations separate from the GPS fix and route locks. Check whole
subdivisions, duplicate names, mileage gaps, coordinate entry and company filters
without GPS. Preserve the [startup sequence](docs/CORE-RAILHUD.md#data-and-hosting)
and test detail-only retry without installing a partial cache.
