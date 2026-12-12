# Core RailHUD browser build

Initial core release deployed from PR #14 on 2026-10-26.
Phone follow-up changes are described below.
The owner approved a full-screen map with one dark floating HUD and then authorized
implementation. This supersedes the M4 download-first and optional-map presentation.
Matching semantics, public data sources and production hosting remain unchanged.
The release also includes the separately authorized pipeline 0.1.1 ID-order repair;
its data impact and verification are recorded in RESEARCH.md.

## Interaction contract

- Opening the page starts one browser location watch immediately while the verified
  national dataset loads automatically. No installation or manual file download is needed.
- The map stays mounted. The HUD shows subdivision, calculated milepost (three display
  decimals, not a precision claim), supported direction, device speed and GPS accuracy.
  Unknown values are dashes. MP remains in railway miles even when display distances
  and speed use kilometres.
- Tap the route to compare nearby mainlines or search all mainline subdivisions.
  See [live selection](#live-selection-and-recovery) for the Auto policy. Spurs,
  sidings, yards and rapid transit cannot replace a mainline. A manual selection
  stays locked even without mileage. Auto explicitly returns to automatic selection.
  Stale GPS clears the reading. Position details shows the strict match and reasons.
- Initial mode follows GPS. Dragging pauses follow; a new fix never resumes it. Recenter
  restores follow without resetting the user's zoom. Search fits its result and pauses
  follow. The main HUD always refers to GPS, not a map tap or search result.
- Layers offers only asset kinds present in the dataset, initially crossings and bridges,
  and remembers changes in the existing settings key. Markers and the accessible visible-assets list share
  the nearest 100 enabled items in the viewport, ranked around the fix while following
  or around the map centre while exploring. No subdivision filter hides nearby assets.
- Menu, route, search, layers, source data and settings use one native modal sheet with
  Escape, focus containment and focus restoration. Sheets do not restart GPS or the map.
- Screen-awake uses the browser Wake Lock API. Its indicator represents an actually held
  lock. Rejection leaves it off; release updates it; visible resume reacquires only when
  requested. Unsupported browsers have a disabled control.
- Roads and places default on, per the owner's phone follow-up request; an explicitly saved off choice is respected. The OpenFreeMap background keeps its fallback and disclosure. Public tiles are not cached
  for bulk offline use. Research notice and source attribution remain available.
- Notes, photographs, entries, archive, accounts, telemetry and a new backend are excluded.

## Data and hosting

Production continues to use the existing GitHub Pages app and `data/manifest.json` with
versioned snapshot and asset-detail files. A local preview is not production hosting.
The current public dataset is approximately 14 MB compressed. Cache Storage is optional:
verified bytes are decoded once at startup and usable online even if storage is denied
or full. Startup tries an older intact cached build before fetching when a newer cached
build is damaged. All integrity, format and dataset-identity checks still apply.

The active dataset is pinned to its session. A user explicitly applies updates in Data
and sources; a version change clears the route lock with a notice. No coordinates are
included in data URLs. Settings and the existing boolean lock flag remain the only
personal preferences stored. No location trace is retained.

## Verification and limits

See the latest entry in [RESEARCH.md](RESEARCH.md) for executed checks and release gates.
Browser fixtures are independently authored synthetic railway data and mocked GPS.
`railhud.spec.ts` covers automatic startup, cache denial, persistent GPS/map lifecycle,
route selection in a normal match, stale clearing, following, wake release/rejection,
position-dot rendering, narrow/landscape layouts and sheet focus.

The WebKit 2370 mock in the installed Playwright 1.64.0 supplies its GPS timestamp in
microseconds although the protocol receives epoch milliseconds. The test-only adapter
normalizes that provider output. Production continues to reject implausibly future fixes.
These WebKit tests are not physical iPhone or field-GPS validation.

A local national-data sample (Node 26 on a Mac, 25 fixes, no network transfer included)
measured 1,252 chains and 64,061 assets: verified load/decode about 1.38 s, display geometry
about 114 ms, median matching 7.0 ms, maximum matching 24.9 ms, maximum visible-asset
selection 14.7 ms. Dataset: `nrwn-national-c400fd8d+cantre.0.1.0`.
This is a desktop diagnostic, not a phone performance guarantee. Actual iPhone Safari,
Android Chrome, enlarged system text, sustained 15-minute movement/pan testing and field
accuracy remain unverified. No matcher/index rewrite was justified by this sample.

## Maintenance gotchas

- `MapLibre.isStyleLoaded()` can be false during normal GeoJSON source updates. Do not
  gate GPS marker pushes on it: a fresh fix can otherwise disappear until another style
  reload. Push to sources that exist; `style.load` restores the latest complete state.
- Serve `.gz` data as opaque bytes, without `Content-Encoding: gzip`. Vite preview can
  transparently decompress them and make integrity checks fail. `app/e2e/server.mjs`
  preserves bytes; `CANTRE_DATA_ROOT` optionally selects a locally prepared public dataset.
- The app is static. There is no application-server build. Build the core package and
  frontend; deployment remains an explicit separate action through the existing workflow.
- Preserve the previous deployment/data artifacts for rollback. No production data or
  deployed site was changed by this branch.

## Live selection and recovery

The December 2026 update refines the earlier nearest-mainline contract below.

- A fresh fix updates the HUD immediately. The one-second clock and resume listener
  still expire old fixes. Retry GPS replaces the old watch. A fresh valid reading
  after a backwards clock correction restarts ordering without carrying direction
  or recent movement across the jump. The existing lock survives.
- Search uses published identities, including duplicate-name context. The picker
  can set a subdivision lock before GPS is available. It never creates a reading
  from a search. The nearest section of the same subdivision may change as the
  user moves. Choosing a nearby chain instead fixes that chain. A gap stays a gap.
- Auto can prefer a unique calibrated match from the strict matcher, including
  heading or continuity, only on the same chain and nearest pass. A temporary
  hold against contradictory position evidence cannot steer the counter. Otherwise,
  use the closest Main-class geometry with usable mileage, or the closest mainline
  without mileage if none qualify. Show distance separately from device accuracy.
- The counter warns about unresolved routes or tracks, unsupported locks, missing
  coverage and nearer lines lacking mileage. A geometric reference can still be
  displayed. It does not identify which track the person occupies.
- For the reference search the initial radius is 10 km, then 40 km, followed by
  25% increments until calibration or exhaustion. Smaller steps avoid projecting
  most of the network in one pass on remote fixes. Up to eight alternatives from
  the search area and the selected line are shown. A lock searches outside the
  local area only within its own identity. These radii do not change the strict
  matcher's experimental thresholds.
- Each verified load reports the snapshot actually used. A damaged, incompatible
  or inaccessible cache may be skipped. A stalled network transfer times out after
  30 seconds of inactivity. Applying another dataset clears a lock with a notice
  and re-evaluates the original timestamped fix. Failed removal preserves the session.
- The first map import allows up to one second for worker activation. The worker
  caches same-origin map resources as they load. A late worker, storage restrictions
  or eviction can still prevent later offline use. Basemap tiles remain uncached.

## Phone follow-up contract

The capped card is horizontally centered at all viewport widths. The main HUD now
searches for the nearest **mainline with usable mileage**, including off-network fixes.
It shows NEAREST MAINLINE MILEPOST, distance from mainline and Auto mode. A selected
route shows SELECTED MAINLINE MILEPOST and a visible lock. These are geometric
projections, not on-track claims. The GPS map dot stays at the actual fix.

Only Main-class geometry participates. Search starts at 10 km and expands until a
usable mainline is found or the loaded geometry is exhausted. The chooser lists the
nearest eight mainline chains plus the current selection if farther away. It keeps
uncalibrated alternatives visible. Each chain uses its closest projection, never a
farther calibrated pass substituted for an uncalibrated nearest pass. A lock restricts
selection without hiding alternatives; missing locked geometry produces no reading.
Unverified reference points are labelled. If no mainline has usable mileage, show
the nearest mainline with mileage unavailable. Never bridge gaps or extrapolate.

The original strict match result remains available in Position details. Its direction
arrow is used only for the same selected chain. Stale or missing GPS clears the
mainline reading and choices. Roads/places start on for new visits; a saved off
choice remains off. Tests use synthetic coordinates; physical-phone validation
remains separate from browser geolocation emulation.

Tapping a map feature opens only that feature, with its name or type as the sheet
title and its source attributes expanded. Resolve the selection against the loaded
network so viewport/GPS updates cannot replace it with another visible feature.
Menu → Visible assets still opens the full viewport list and clears the selection.

The feature summary uses readable labels for access, warning system, crossing level,
road class, TC ID and other published attributes. Subdivision names come from explicit
asset associations. Published, TC, unverified and calculated mileage retain separate
labels and route associations; unavailable information says Not recorded. Source record
keeps the original field names, record ID and dataset version for inspection.
Crossing label semantics were checked against the public
[NRWN-adapted Ontario crossing dictionary](https://www.publicdocs.mnr.gov.on.ca/mirb/ORWN%20Crossing%20-%20Data%20Description.pdf).
Source values remain unchanged; Unknown is never converted to None.

## Follow and explore refinement — 2026-10-26

The primary flows are follow-along mainline mileage and free map exploration. Dragging,
keyboard panning or tapping a location/asset enters exploration. Zoom alone preserves
following. Exploration compacts the live GPS counter, makes its GPS origin explicit and
shows a labelled Follow me control. GPS processing and the selected mainline continue
independently of the camera. Follow me closes inspection and recentres without resetting
zoom. Stale/no-fix readings remain unavailable.

A selected asset opens a non-modal panel with a fixed header and scrollable body with its own source information.
The map remains interactive so another asset can be selected directly. The selected
marker has a larger green outline. Tap targets extend 14 CSS pixels around the pointer;
nearby rendered features are ranked by screen distance, with IDs breaking exact ties.
Blank-map taps replace asset inspection with the existing map-position lookup. Closing
inspection does not resume following. Menu/list/settings sheets retain modal behavior.
These changes do not alter matching, calibration, source data or route-lock semantics.

### Publication-review keyboard fix — 2026-10-30 (not deployed)

An immediate Escape press could occur after an asset panel became visible but before
its passive effect installed the key listener. The existing Pixel 7 browser regression
failed in 2 of 8 repeated runs. Sheet focus, native-dialog opening and the Escape
listener now initialize in a layout effect, before paint. Cleanup still removes the
listener and restores the opener. Validation is recorded in the research log.

### Railway company display — 2026-10-30

The company display adds source-operator colours, labels and a Layers selector.
Filtering affects the map, map-tap explanations and the shared visible-assets list,
while GPS following, matching, mainline choice and locks retain the full network.
The source alias audit, historical-name limits, shared-operator representation and
unknown handling are specified in [COMPANIES.md](COMPANIES.md).
