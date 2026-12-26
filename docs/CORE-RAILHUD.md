# Core RailHUD browser build

Initial core release deployed from PR #14 on 2026-10-25, Saskatchewan time.
Phone follow-up changes are described below.
The owner approved a full-screen map with one dark floating HUD and then authorized
implementation. This supersedes the M4 download-first and optional-map presentation.
Matching semantics, public data sources and production hosting remain unchanged.
The release also includes the separately authorized pipeline 0.1.1 ID-order repair;
its data impact and verification are recorded in RESEARCH.md.

## Interaction contract

- Opening the page starts one browser location watch immediately while the verified
  national dataset loads automatically. No installation or manual file download is needed.
- [Map search and live position](#map-search-and-live-position) defines the search
  bar, result card and compact GPS counter. It supersedes the earlier card placement.
- The map stays mounted. The GPS panel shows the subdivision, calculated milepost
  and GPS accuracy, plus direction and device speed when available. A dash means
  mileage is unavailable. Three display decimals do not establish precision.
  MP (PM in French) remains in railway miles. Every other distance, and the speed, follows
  the chosen units. A distance to a track is in whole feet or metres under 100 m, then in miles or
  kilometres. The GPS accuracy is always in whole feet or metres, and the band that it gives the
  milepost always in miles or kilometres.
- Tap the route to compare nearby mainlines or search all mainline subdivisions.
  See [live selection](#live-selection-and-recovery) for the Auto policy. Spurs,
  sidings, yards and rapid transit cannot replace a mainline. A manual selection
  stays locked even without mileage. Auto explicitly returns to automatic selection.
  Stale GPS clears the reading. Position details shows the strict match and reasons.
- Initial mode follows GPS. Dragging pauses follow; a new fix never resumes it. The location
  button (**My location**, or **Follow me** while exploring) restores follow without resetting
  the user's zoom. Search fits its result and pauses follow. The main HUD always refers to
  GPS, not a map tap or search result.
- Layers offers only asset kinds present in the dataset, initially crossings and bridges,
  and remembers changes in the existing settings key. Markers and the accessible visible-assets list share
  the nearest 100 enabled items in the viewport, ranked around the fix while following
  or around the map centre while exploring. No subdivision filter hides nearby assets.
- Menu, route, search, layers, source data and settings use one native modal sheet with
  Escape, focus containment and focus restoration. Sheets do not restart GPS or the map.
  See [keyboard and screen reader](#keyboard-and-screen-reader).
- Screen-awake uses the browser Wake Lock API. Its indicator represents an actually held
  lock. Rejection leaves it off and says so; release updates it; visible resume reacquires
  only when requested. A tap on an unlit button always asks again. Unsupported browsers have
  a disabled control.
- Roads and places default on, per the owner's phone follow-up request; an explicitly saved
  off choice is respected. Turning them on again asks first. The OpenFreeMap background keeps
  its fallback and disclosure. Public tiles are not cached for bulk offline use. Research
  notice and source attribution remain available.
- Notes, photographs, entries, archive, accounts, telemetry and a new backend are excluded.

## Map search and live position

The top **Find subdivision or milepost** control opens a single search field.
The [quick guide](QUICK-START.md) gives input examples. Keep the map mounted
throughout search. A destination pauses camera following without changing the
GPS session, matcher, section lock or subdivision lock. Keep searches in memory
only. The basemap disclosure applies to every viewport, including search results.

- Match names and reported railways without requiring accents. Keep repeated
  names separate by source ID. Choosing a name frames all mapped pieces of that
  subdivision, including disconnected sections. Highlight the pieces individually
  in orange and preserve operator colours. Keep company filters active and link
  to Layers when a filter hides tracks.
- Accept a milepost in railway miles after the name or from the subdivision card.
  Retain every calibrated result and its reference tier. Report multiple matches
  or gaps and keep **Map only** subdivisions available. Never infer a milepost
  from a subdivision's full extent. Changing the query invalidates the old result.
- Accept decimal coordinates in latitude, longitude order within the supported
  Canadian coordinate envelope. Show the typed point independently of nearby
  track projections. Coordinate and milepost results use orange rings. Only
  the device fix gets a blue dot and GPS accuracy circle.
- Clear the previous map-tap inspection on a new search. Fit a search once,
  leaving space for controls and results. Later fixes update the GPS marker
  without recentering during exploration. Keep text results usable if the map
  fails. **Follow me** returns to GPS at the pre-search zoom if available.
  Route locks are explicit choices under
  **Choose route**.
- Keep everything over the map in one column: the search bar with **Layers**, the map's own
  messages, the buttons and the counter. Each takes its place from the real height of the
  others and of the credits below, so large text or French cannot push one over another.
  The middle of the map, where the position is, stays free. The name of a chosen company gets
  a line of its own below the search bar. With large text the buttons show only their icons.
- The zoom buttons belong to the map library and stand outside that column. They get the space
  that the others leave free ([useHeight.ts](../app/src/ui/useHeight.ts) measures it). With large
  text they become lower, and they go away before they are too low for a finger.
- No part may hold more than it shows without scrolling. That includes the hidden texts for
  screen readers: one that hangs out of the counter lets a screen reader push the whole app up,
  and no finger can bring it back. `layout.spec.ts` checks every sheet and message for this.
- Centre that column on phones in portrait and on tall desktop views. In short landscape
  windows (at least 480 CSS pixels wide, at most 500 high) it stands left of the position.
  The buttons, the map's messages and the panel for a tapped feature are then on the right.
  The smallest windows, such as a page zoomed to 400 %, have no room for all of it. There the
  counter comes first. The name of a chosen company goes into the **Layers** button, and the
  panel for a tapped feature takes the counter's place until it is closed.
- The words of a route lock stand beside the route's name, never beside the GPS status. Where the
  counter is narrow or the text large, a padlock takes their place, and a screen reader still
  hears them. Where there is no milepost, nothing calls the reading calculated.
- Show warnings above the reading that they qualify, so that a short window cannot cut them
  off. A new warning scrolls the card back to its top. At normal text size the longest warning
  leaves the milepost whole on every phone in `layout.spec.ts`, upright and sideways. In a much
  wider font than the phones' own the milepost can need a scroll. The distance and the GPS accuracy
  stand last: on a phone held sideways they may need one below a warning of several lines.
- Preserve the distinction between GPS freshness and track matching. Show a reference warning
  when the strict matcher finds no close track, and when it finds a siding, spur or yard track
  away from the counter's line.

### Map files and drawing

- GPS, the counter and search do not wait for the map. The app loads the map library's three
  files itself ([mapLibrary.ts](../app/src/ui/mapLibrary.ts)). When none of them sends a byte
  for 30 seconds, the load has failed, as for the rail data. **Retry** asks for all of them
  again, and so does each return of the connection.
- The map starts on a plain background that needs no request. The basemap is added when its
  style arrives. Then the library asks once for the basemap's list of tiles, and without it no
  road is drawn for the whole visit. If one of the two fails, or takes over 10 seconds while the
  page is visible, the map keeps or gets back the plain background and the app says so with
  **Retry**. Tracks and assets are always drawn. A request left from an earlier attempt can still
  fail during a new one, and that is no reason to give up.
- A single tile that fails gets no message. The library would give it up for as long as it is in
  view, so the app loads the tiles for it
  ([tileLoader.ts](../app/src/logic/tileLoader.ts)). A tile that got no answer, broke off or met a
  busy server stays on its way, and the coarser one stays on the map meanwhile. The app asks for it
  again on the [waits of the asset details](#data-and-hosting). When one tile comes, the others
  wait at most 5 seconds more. Any other refusal goes to the library. Turning the basemap off ends
  all of these requests, and so does a map that is built again, because it asks for its tiles
  itself.
- An error inside the map library does not stop the counter, whether the library was drawing or the
  app had called it (`withMap` in [MapView.tsx](../app/src/ui/MapView.tsx)). The basemap goes first,
  because its style belongs to others and can change any day. After a second error the map goes too.
  Both give their message with **Retry**. A failed promise of the library or its worker leaves the
  map as it is. An error in the app's own code still opens the error screen, also when the library
  had called that code. The place where the error was made tells the two apart
  ([errorCode.ts](../app/src/logic/errorCode.ts)).
- The map may ask only the app's own site and the basemap host (`allowedMapUrl`).
- A browser can take the drawing surface away, and iOS ends the library's workers in the
  background. The library then draws everything again. Whatever `style.load` restores must
  come from the present state (data, theme, filters, selection), not from the first drawing. A
  basemap style that was on its way is lost with the drawing surface, so the app asks for it again.
  When roads were turned on or off in between, the library brings back an older state, so the app
  sets the present one again. It never asks the basemap host for anything while roads are off.

## Data and hosting

Production continues to use the existing GitHub Pages app and `data/manifest.json` with
versioned snapshot and asset-detail files. A local preview is not production hosting.
The current public dataset is approximately 14 MB compressed. Cache Storage is optional:
verified bytes are decoded once at startup and usable online even if storage is denied
or full. Startup tries an older intact cached build before fetching when a newer cached
build is damaged. The build saved last is the newer one, whatever its date. All integrity,
format and dataset-identity checks still apply.

A browser that cannot decompress the data (Safari before 16.4) or does not know the CSS unit `dvh`
(Chrome and Edge before 108) is told that it is too old, before the download and without a button.
The heights on the main screen are measured in `dvh`. What such a browser has saved stays in use.

A fresh GPS marker can appear before the railway download finishes. When a download
is needed, show progress across the two compressed files. Enable rail matching
and search only after the track snapshot passes size, hash, format and identity
checks. The [data client](../packages/data-client/README.md#using-the-map-while-asset-details-load)
then loads supplementary asset records. A failure at that stage keeps the verified
tracks usable in memory. Retry only the details against the original manifest.
Keep the same network object and session when they arrive. When a release has replaced the
build, only a retry that the user taps may load the new one: it is a whole download, and
it clears a route lock. The tap holds until that download has succeeded or failed, also when a
change of connection breaks it off. Only complete, verified
file pairs qualify for offline installation. Cache hits verify both files before use.

Nothing is saved until the asset records arrive. When they fail, ask for them again without
a tap: after 5 seconds, then after twice as long each time, up to 5 minutes, and at once when
the connection or the user returns. The first attempt often comes before the connection works, so
after a return the waits begin at 5 seconds again. **Remove data** breaks a running request off, and no retry may
bring the data back afterwards. That holds for the window in which it was tapped. A second window
that still waits for its asset details saves them again.
A failed first download is too large for a timer. Start
it again only when the connection returns or the user asks. Newer data is only announced on
the main screen: read the manifest at each start from a saved copy, then at most once a day.
After saving, ask the browser to keep the copy (`navigator.storage.persist()`). Firefox puts
that question to the user, so there ask only after a tap in Data and sources.

The app itself is saved apart from the data. When that fails it is tried again, on the same
waits, while the app is open. **Not saved for offline use** on the main screen means that the
data or the app could not be saved. Data and sources says which, and why.

Check asset company associations after clipping to the viewport and before
limiting the results. Build asset GeoJSON only for the shared viewport list. The national records remain
available for identity and source lookups without a second collection of map points.

The active dataset is pinned to its session. A user explicitly applies updates in Data
and sources. Where the date is the same, it says that the government data is the same and only
recalculated. Another build clears the route lock with a notice, also when it has the same
dataset version (a build is named by the SHA-256 of its snapshot). No coordinates are
included in data URLs. Settings and the existing boolean lock flag remain the only
personal preferences stored. No location trace is retained.

## Verification and limits

See the latest entry in [RESEARCH.md](RESEARCH.md) for executed checks and release gates.
Browser fixtures are independently authored synthetic railway data and mocked GPS.
`railhud.spec.ts` covers automatic startup, cache denial, persistent GPS/map lifecycle,
route selection in a normal match, stale clearing, following, wake release/rejection and
position-dot rendering. `layout.spec.ts` covers small, sideways and zoomed windows with text
of up to 200 %, `focus.spec.ts` the keyboard, and `mapfiles.spec.ts` map files that fail.

Every file runs in Chromium. Seven also run in WebKit on macOS (project `safari-core`, listed
in [playwright.config.ts](../app/playwright.config.ts)). All tests share the `page` of
[helpers.ts](../app/e2e/helpers.ts). It lets no Chromium test reach another site, and a test
fails when the app asks one. It gives Chromium one font, whose widths are the same on every
computer, because in a wider font a warning needs more lines.

In WebKit the same `page` makes up for three faults of the test tool. The mock of Playwright 1.64.0
gave the time of a fix in microseconds in place of epoch milliseconds. Each screenshot adds a style
to the page that the security policy refuses, and only that message is dropped. And a test cannot
answer the requests of a page that a service worker controls, so a test that does this sets
`answersRequests` and runs without the worker there. Production continues to reject implausibly
future fixes. These WebKit tests are not physical iPhone or field-GPS validation.

GitHub's Mac at times takes the maps away from the browsers. A test in which this happens fails, also
when the map comes back, and is repeated in a new browser, at most twice. A test that fails for any
other reason is not repeated.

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
  preserves bytes. [Run it locally](../README.md#run-it-locally) with the sample data or
  a national build.
- The app is static, with no application server.
- Deployment is a separate, manual step. [RELEASING.md](RELEASING.md) covers the release
  and the rollback. Record the deployed commit, workflow and live checks in
  [the research log](RESEARCH.md).

## Live selection and recovery

The December 2026 update refines the earlier nearest-mainline contract below.

- A fresh fix updates the HUD immediately. The one-second clock and resume listener
  still expire old fixes. Retry GPS replaces the old watch. Safari's engine keeps a
  refused location until the page is loaded again, and a reload clears the route lock.
  So when the browser refuses a retry without asking, the app asks through a new, empty
  frame of its own page. "Location off" ends with the first position after that, also one
  whose time is wrong. It also ends when the browser finds no position, because a browser
  looks for one only when it may. Chromium, which needs no frame, can report a timeout
  while its question to the user is still open. So after a timeout of the page itself the
  app first asks the browser whether the location is allowed. A fresh valid reading after
  a backwards clock correction restarts ordering without carrying direction or recent
  movement across the jump. The existing lock survives.
- The GPS route picker uses published identities, including duplicate-name context. It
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
- The reference search looks within 10 km, then within 40 km, then at the whole network in
  one pass. Up to 40 km it uses the core's flat map. Beyond that it takes the nearest vertex
  of each line by great-circle distance, because the flat map is up to 21 % off in the high
  Arctic and can put the wrong line first. Up to eight alternatives from
  the search area and the selected line are shown. A lock searches outside the
  local area only within its own identity. These radii do not change the strict
  matcher's experimental thresholds.
- When the strict matcher places the movement on another main track than the counter, the
  counter names that line, with its milepost if there is one. The same goes for several main
  tracks of one line, for example where it crosses the line that the counter shows. On a siding,
  spur or yard track the counter says that its milepost is only a reference, unless its own line
  is within the matcher's search radius. Between several such tracks it says so in any case. It
  also says when a closer main line has no milepost.
- A tap on a warning opens Choose route. Where another choice would not help, on a farther pass
  of the same line or on such a track, it opens Position details. At 3,000 real places, a choice
  offered there ended the warning at 1,372 of the 1,383 where one led to Choose route.
- When the signal is lost, the last known milepost keeps the name of its line. A route chosen
  again removes the notice that asked for it.
- A line that the source leaves without a name is called **Unnamed line**. A closer line that
  is discontinued or under construction is described so. A track without a milepost says why:
  no reference points, a gap in the numbering, past the last reference point, not part of a
  connected route, discontinued or under construction.
- Without a position the counter says why: still searching, signal lost, location off,
  unavailable, a wrong device clock, or a place outside Canada. It blames the clock after
  three fixes in a row that are stamped more than 1 second ahead of it or are over 15 seconds
  old. Both limits are the matcher's own (M3 ruling R20 and `STALE`).
- Each verified load reports the snapshot actually used. A damaged, incompatible
  or inaccessible cache may be skipped. A stalled network transfer times out after
  30 seconds of inactivity. Applying another dataset clears a lock with a notice
  and re-evaluates the original timestamped fix. Failed removal preserves the session.
- The first visit stores the whole app for offline use, with the map library. A visit
  that ends too soon, storage restrictions or eviction can still prevent later offline
  use. Basemap tiles remain uncached.
- A new release of the app is stored in the background and waits. The app says that it is
  ready. It changes only when the user taps Update, or after every CANTRE window is closed.

## Phone follow-up contract

The [current layout](#map-search-and-live-position) places the capped card
according to the viewport. The counter shows distance from the mainline and
indicates Auto or a manual lock.
[Live selection and recovery](#live-selection-and-recovery) defines how Auto
chooses a reference, including for off-network fixes. The GPS map dot stays
at the actual fix.

Only Main-class geometry participates. The nearby list and the national picker
both include uncalibrated alternatives. Each chain uses its closest projection, never a
farther calibrated pass substituted for an uncalibrated nearest pass. A lock restricts
selection without hiding alternatives; missing locked geometry produces no reading.
Unverified reference points are labelled. If no mainline has usable mileage, show
the nearest mainline with mileage unavailable. Never bridge gaps or extrapolate.

The original strict match result remains available in Position details. Its direction
arrow is used only for the same selected chain. Stale or missing GPS clears the
mainline reading and nearby choices. The national picker remains available.
Roads/places start on for new visits; a saved off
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
[NRWN-adapted Ontario crossing dictionary](https://www.publicdocs.mnr.gov.on.ca/mirb/ORWN%20Crossing%20-%20Data%20Description.pdf)
and the federal
[NRWN feature catalogue](https://ftp.maps.canada.ca/pub/nrcan_rncan/vector/geobase_nrwn_rfn/doc/GeoBase_nrwn_en_Catalogue.pdf)
(edition 1.0, 2012): `Over` means that the track passes over the other feature, `Under` that it
passes under it. Source values remain unchanged; Unknown is never converted to None.

## Keyboard and screen reader

- A sheet opens with the focus on its heading, or on its search field or question. The panel
  of a tapped feature opens on its close button. Escape and **×** close both, and the focus
  returns to the button that opened them. In Safari, Escape in a search field first empties
  the field.
- When a button that has the focus disappears or is switched off, the focus moves to the
  nearest control that is left ([keepFocus.ts](../app/src/ui/keepFocus.ts)).
- The focus can be seen on the map, on its buttons and over pale roads in the dark theme, and
  in a high-contrast mode. There the browser removes shadows and backgrounds, so whatever only
  they show (the focus on the map, the lit **Keep screen awake** button) needs its own rule.
- The live region says what the counter shows: the line, the milepost (and whether it is
  only a reference), the distance and the warnings. It speaks when the line or a warning
  changes, or the milepost by 0.01 mile, and at most once in 10 seconds. A GPS problem is
  said together with what helps. Its text can also be read by browsing the page. So it goes after
  10 seconds, it follows a change of language or units at once, and without rail data it says no
  more than what is wrong with the GPS.
- The name of a button contains the words that it shows, so that speech input finds it.
- Words that the source publishes in English are marked as English in the French app.

## Follow and explore refinement — 2026-10-26

The primary flows are follow-along mainline mileage and free map exploration. Dragging,
keyboard panning or tapping a location/asset enters exploration. Zoom alone preserves
following, also with two fingers or a double tap: when it ends, the map returns to the fix.
A tap is therefore answered after 0.3 seconds, when it cannot be the first of two. Any other
press in that time cancels the answer, so it never closes a sheet that has just been opened.
Exploration compacts the live GPS counter, makes its GPS origin explicit and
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

### Publication-review keyboard fix — 2026-10-30 (deployed in PR #20)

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
