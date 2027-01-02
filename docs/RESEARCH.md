# Research log and unresolved decisions

## Subdivision and Milepost Finder 2027-01-02

[PR #26](https://github.com/orgonag/cantre-research/pull/26) merged as
[a37c7a9](https://github.com/orgonag/cantre-research/commit/a37c7a95d372bff93a4761b80f6db56cb3dc8c97).
[PR checks](https://github.com/orgonag/cantre-research/actions/runs/53263691223),
[main CI](https://github.com/orgonag/cantre-research/actions/runs/53265237361) and
[Pages deployment 13](https://github.com/orgonag/cantre-research/actions/runs/53266749744)
passed. The dataset remained `nrwn-national-41cb5062+cantre.0.2.0`.
The [release build](https://github.com/orgonag/cantre-research/actions/runs/53266749744/job/164969337554)
checked the rail files and mileage intervals and opened the national map online and
offline with simulated GPS. The [deployment check](https://github.com/orgonag/cantre-research/actions/runs/53266749744/job/164970899930)
and an independent comparison against a local build of the same commit both matched
all 16 live files by size and SHA-256.

**WebKit retries.** The first two attempts stopped before publication. The first
trace showed the colour counter returning different results for identical map
screenshots. In the second, the test intended to simulate a failed download
received the complete file, so the expected alert never appeared. Both checks
passed on the same commit in the [final WebKit job](https://github.com/orgonag/cantre-research/actions/runs/53266749744/job/164965772623).
The test assertions and retry settings stayed unchanged.

**Live browser check.** In a fresh Chrome profile with a phone-sized window,
location denied and the roads background off, the page showed the expected title,
build and dataset. The sharing image matched the 1200 × 630 release PNG.
A milepost search and crossing inspection worked online and again in a new offline
tab. A separate check confirmed that a crossing can have a published milepost
even when the surrounding track lacks the reference pair needed for an estimate.
No physical phone or independent field measurements were used in these checks.

## National milepost update 2026-12-26

[PR #25](https://github.com/orgonag/cantre-research/pull/25) merged as
[b2c6b60](https://github.com/orgonag/cantre-research/commit/b2c6b601c1024f91ef3329c300230befe1cac4cc).
[Main CI](https://github.com/orgonag/cantre-research/actions/runs/51922023514)
and [Pages deployment 12](https://github.com/orgonag/cantre-research/actions/runs/51969878006)
passed. The deployment published `nrwn-national-41cb5062+cantre.0.2.0` in place of
`nrwn-national-c400fd8d+cantre.0.1.1`. Both builds used the same government files.
The [December 24 audit](#production-readiness-audit--2026-12-24) describes the
mileage corrections and records the state before release.

The deployment ran the [browser and pipeline tests](../.github/workflows/ci.yml),
including macOS WebKit. The [build job](https://github.com/orgonag/cantre-research/actions/runs/51969878006/job/160712343701)
checked source hashes, the assembled site, mileage intervals, size, licence notices
and the dataset version. It opened the national build online and offline with
simulated GPS. The [deployment job](https://github.com/orgonag/cantre-research/actions/runs/51969878006/job/160714029529)
compared all 15 live files with the build after publication.

**Rechecked January 2, 2027.** The [live manifest](https://orgonag.github.io/cantre-research/data/manifest.json)
matched a fresh local build of the registered inputs byte for byte, including
the 11 NRWN package hashes and the Transport Canada inventory hash. The [site comparison](../scripts/site-files.mjs)
also confirmed that all 15 public files matched a clean rebuild of `b2c6b60`
by size and SHA-256, including both compressed rail files. A fresh
Chromium session with location denied could look up a subdivision and milepost
and inspect a crossing’s published and calculated mileage.

These checks establish what was served and how the browser behaved. This release
has no recorded physical-phone test or independent field-accuracy measurement.

## Production readiness audit — 2026-12-24

**Prepared, not released.** From December 24 to 26, 2026 the whole repository was checked: the
pipeline, the calculation core, the data client, the app, the tests, the workflows and the
documents. The work started from the live commit,
[a2a3585](https://github.com/orgonag/cantre-research/commit/a2a35854b5bd10c4cbad4dda8f4042983b3d0d8e).
A local build of it was identical to the live files. None of the changes below is live until a
later entry says so, and the corrected mileposts also need the new national data.

Everything was measured on one Mac (macOS 26.7.3, Node 26.15.1, Python 3.13.17) with simulated GPS
and the source files of the current release. No phone was used.

### False mileposts between close reference points

The pipeline did not test the slope between neighbouring anchors less than 800 m apart (M2
decision 3). Mileage jumps at a wrong posting, and where a line changes to another mileage system.
There the pipeline joined the two sides, and the app calculated mileposts across the jump. Rulings
R31, R32, R39 and R40 stop this. Both builds in this table use the same source files:

| | Live, pipeline 0.1.1 | Prepared, pipeline 0.2.0 |
| --- | --- | --- |
| Dataset version | `nrwn-national-c400fd8d+cantre.0.1.1` | `nrwn-national-41cb5062+cantre.0.2.0` |
| Neighbouring anchors less than 800 m apart | 22,302 pairs | 22,059 pairs |
| Of these, mileage and track length differ by over 120 m / 250 m / 1 km | 813 / 154 / 42 pairs | none |
| Of these, largest difference | 502 km | 120 m |
| Calibrated track | 42,508.6 km in 1,384 intervals | 42,509.3 km in 1,477 intervals |

On longer stretches up to 15 %, at most 1 mile, is still allowed. There 115 pairs differed by over
250 m, and 96 do now. The largest difference is 1.5 km on 17 km of track.

In the middle of each of the 154 pairs the live data give a milepost, and in 98 of these places the
strict matcher shows it as a plain match. With the new data 58 of the 154 places have no milepost.
The other 96 have one from reference points that agree, because only the wrong posting was dropped.

The length of calibrated track stays the same, but not the places. On 302 km the milepost is gone,
because the reference points there contradict each other. Another 303 km have one for the first time.
Most of them lie where a wrong posting or a marker post had cut a stretch whose other reference
points agree. The rest comes from crossings that the pipeline can now use (rulings R33 and R36).
Where a milepost is now missing, Auto shows the nearest calibrated line as a reference and says so.
A locked route shows no milepost there, as in every other gap.

The assets have 50,047 positions on chains. The calculated milepost stays the same for 44,220 of
them, changes for 1,755 (median 0.013 mi), disappears for 334 and is new for 307. The other 3,431
have none in either build. The published milepost of an asset is still shown beside the calculated
one, also where the two disagree.

[check-endpoints.mjs](../scripts/check-endpoints.mjs) now applies the same rule to every pair of the
finished data, so a deployment stops if the pipeline joins such a pair again.

### Needless warnings about an unclear route

Chains carried an operator's mark and unchained tracks its full name. The matcher therefore took a
siding for another railway than its own main line (ruling R35). With a simulated fix exactly on the
track:

| `AMBIGUOUS_ROUTE` | Live data | New data |
| --- | --- | --- |
| Main lines, one place in every kilometre, 5 m accuracy | 4,949 of 47,752 | 654 |
| Stations, 8 m accuracy | 1,313 of 2,518 | 283 |

The number of plain matches does not change (37,563 and 879). The other places now give
`MATCHED_SUBDIVISION`: the subdivision is clear, but more than one of its tracks fits. The counter
then says "Multiple tracks fit" in place of "Route uncertain". So about as many places as before have
no warning at all: 3,440 before and 3,427 now, of 4,776 (every tenth place on the main lines).

### Other changes to the data

- Rulings R33 (crossings that a chain meets twice), R34 (bridges anchor at their middle), R36 (names
  with accents and French directions) and R37 (new codes in the source stop the build).
- A record that is marked as deleted stops the build too. The reader would give every later record
  the position of its neighbour. The present source files have none.
- The attribute tables hold Windows-1252 text and were read as Latin-1. The dashes and curly
  apostrophes in five names had become invisible control characters, in 890 places. The new data
  have none.
- The manifest gives the years of each province's track records, and **About** shows them: 2012 to
  2017, depending on the province. Until now the app showed only the day of the download. The app of
  the release before saves this data without the years. **About** then takes them from the server's
  manifest for the same build.
- Two builds with different hash seeds are identical byte for byte.

### The app

The faults were reproduced first, most of them in a browser. The largest ones:

- **The map after a pause.** iOS can end the map library's worker while the app is in the
  background. With MapLibre GL 6.13.0 the counter then went on beside a map without the position
  and with track missing. Version 6.22.0 starts its workers again. With the worker ended by hand in
  Chromium, the position was back on the map after 2 s. Version 6.23.0 was left out because of a
  reported drawing fault ([9420](https://github.com/maplibre/maplibre-gl-js/issues/9420)).
- **The map offline.** One visit over an ordinary phone connection did not store the map library,
  and every release deleted it. The next start without a connection had no map. It is now stored
  with the app (ruling R38). The app also says when it or its data are not saved, and when newer
  data or a new version are ready.
- **Map files that do not arrive.** "Retry" could not help. In Safari's engine a module that failed
  once stays failed, and no browser asked again for a style sheet that had failed. Some cut
  connections gave no answer and no error for more than 80 s. The app now loads these files itself,
  gives up after 30 s without a byte, and asks for all of them again.
- **Roads and places without tiles.** The map library asks for the basemap's list of tiles once.
  When that request failed or got no answer, the background stayed empty for the whole visit, and
  nothing said why. A failure, or no list within ten seconds, now counts as a failed basemap, with
  a message and "Retry". A single tile that had failed, as in a dead spot, stayed empty while the
  map stood still. The app now loads the tiles itself, asks for a lost one until it comes, and
  keeps the coarser one on the map meanwhile.
- **An error in the map.** Any error that the map library did not catch replaced the whole app by
  the error screen, with the milepost. OpenFreeMap can change the style of its roads any day, so one
  that the library cannot draw could have done that at every start. Now the roads go first, then the
  map, each with a message and "Retry", and the counter goes on. With 26 made-up styles, 24 of them
  broken in different ways, the milepost, the position and the tracks were there every time.
- **A start without a service worker.** Blocked storage or a captive portal ended in an error
  screen. The app now runs without offline use and says so.
- **Old browsers.** Safari before 16.4 cannot decompress the rail data. The app downloaded all of it
  and then said that it could not be read. Chrome and Edge before 108 do not know the unit in which
  the app measures its height, and the milepost was cut in half. Phones with Android 6 stop at
  Chrome 106. Both are now told which version they need, before the download. Data that they have
  saved stays in use, and the milepost is whole. The versions follow from the
  [browser compatibility data](https://github.com/mdn/browser-compat-data) for what the app uses.
  With the functions that are newer than them taken away in Chromium, the main flows still worked.
  No old browser was tried.
- **GPS.** Fixes stamped more than 1 s ahead of the phone's clock are dropped (M3 ruling R20), and
  the app then waited without a reason. It now names the cause. The rule itself has not changed.
- **Lines far away.** On the core's flat map, distances were up to 21 % too long in the high Arctic,
  and the app could name the wrong line as the nearest. Beyond 40 km it now measures great circles.
  In 302 places 40 to 2,843 km from the nearest calibrated line, GeographicLib names the same line,
  and the distance differs by at most 0.18 %.
- **Another line than yours.** The counter shows the nearest main line that has mileage. For
  someone on a spur that can be miles away, and at a crossing it can be the other line. The counter
  gave no warning on the spur and did not name the right line at the crossing. Now it does both. In
  316 simulated rides over the 158 places where main lines cross at more than 20 degrees, it named
  the matcher's line in every fix where it showed another one.
- **Small screens, keyboard and screen reader.** On short screens warnings, buttons and messages
  covered each other. The keyboard focus was lost when a button disappeared. A screen reader did not
  hear the warnings with the milepost. In a window of 320 by 568 pixels with text at 200 % it could
  also push the whole app up by 125 pixels, with no way back. The [interface
  contract](CORE-RAILHUD.md) describes how all of this works now.
- **Start and memory.** In Chromium as a phone, slowed four times, with the national data from the
  same computer, the map appears after 0.3 s (1.5 s before) and the first milepost after 1.6 s
  (1.3 s before), because the map no longer waits for the data. The page then uses 152 MiB of
  JavaScript memory (144 MiB before).
- **Security.** The page has a content security policy: scripts and styles only from its own site,
  connections only to that site and OpenFreeMap. The map's own requests are held to the same two.

### Tests and releases

- One browser test failed now and then. When a request started within 2 ms of the moment that the
  test switched interception on, Chromium did not offer the test any later request of that page.
  Interception now stays on from start to end. A test also fails when the app asks any other site.
- WebKit on GitHub's macOS runner now has 206 tests in 7 files (20 before). Seven of them always skip
  themselves there, because only Chromium can imitate high-contrast mode and a notch. In the
  [first run](https://github.com/orgonag/cantre-research/actions/runs/51895166715) 44 of the then 201
  tests failed, in the [second](https://github.com/orgonag/cantre-research/actions/runs/51907674211)
  13 of 203, and in the [third](https://github.com/orgonag/cantre-research/actions/runs/51915298684)
  none of 204. Two tests had found faults of the app (next section). The others failed because of the
  tests and their tools:
  - The new security policy refuses two styles that are not the app's. Playwright adds one to the page
    for each screenshot, and the tests now drop that message. The WebKit of Playwright 1.64.0 added
    the other to every new list ([WebKit bug
    327212](https://bugs.webkit.org/show_bug.cgi?id=327212)). The tests now use Playwright 1.66.1,
    whose WebKit no longer does that.
  - In WebKit Playwright cannot answer the requests of a page that a service worker controls. The
    tests that need this now run without the worker there.
  - GitHub's Mac at times takes the maps away from the browsers. In the second run they lost every new
    map from then on. Such a map also keeps the height of an earlier window, which failed four layout
    tests in the first run. A test in which this happens is now repeated in a new browser, and no
    other test is. In the third run it happened in 15 tests, and they passed the second time. In
    twelve of them both browsers lost their maps within 1.5 seconds of each other, which points to
    the computer and not to a test. The app got its map back each time, and these tests found nothing
    else wrong.
  - Playwright's Escape in WebKit closes the sheet around a filled search field at the first press,
    which a real key does not. The test now sends the event itself there, so a real Escape in a search
    field is not tested in WebKit on GitHub.
  - Four tests were wrong themselves, and three of these failed in Chromium in the second run. One cut
    the connection before the app was saved. One measured a button before the card under it had its
    height. One opened the app within 15 ms of closing it, when the browser still had the old release.
    One replaced a function in a way that WebKit forgets.
- The layout tests measured the text in the system font of the computer that ran them. Chromium now
  draws it in Arial, or in Liberation Sans, which has the same widths. With the texts of 3,000 real
  places in 13 small windows, in both languages, the milepost was never cut off in this font or in
  the Mac's own. In Verdana, which is much wider, it was cut off at up to 200 of the places in
  French and up to 4 in English, and the card has to be scrolled there.
- The type check of the pipeline left out its scripts, although one of them runs in every
  deployment. It now covers them.
- On this branch, on a Mac on December 26: 1,009 unit tests passed. They run 99.1 % of the statements
  and 95.2 % of the branches in the packages and the app's logic. The screens are not measured,
  because only the browser tests cover them. 540 pipeline tests passed with the real source files
  (99 % of the lines of its package). In Chromium 849 browser tests passed: 280 on a desktop screen,
  292 as a Pixel 7 and 277 as an iPhone 13. Nine were skipped: three for fingers on the desktop and
  six for high-contrast mode on the iPhone. The finished site with the national data worked with and
  without a connection, and the check stopped three broken copies of it. With Node 24, the version
  that the workflows use, the unit tests passed too, and the app's build gave the same files byte for
  byte.
- The deployment did not wait for the tests of the commit that it published. Nine of the 11
  deployments ended before those tests did. The first one
  ([run 40240582126](https://github.com/orgonag/cantre-research/actions/runs/40240582126))
  published a commit whose [checks](https://github.com/orgonag/cantre-research/actions/runs/40240548841)
  had failed. Every deployed commit held the same files as the head of its pull request, whose checks
  had passed, and that failure was one property test that missed its tolerance with a random seed
  (fixed in [PR #12](https://github.com/orgonag/cantre-research/pull/12)). The deployment now runs
  all tests itself before it builds. Then it checks the finished site, opens it in a browser with
  and without a connection, and checks the live files. It keeps each site for 30 days.
  [RELEASING.md](RELEASING.md) has the steps, also for going back.

### In Safari's engine on a Mac

The app ran in an off-screen WebKit view of macOS with the national data and simulated GPS. The first
milepost and the map appeared after 2.8 s from a local server. The first download, a start without a
connection, an app update, a lost drawing surface, an error inside the map library and a change of
theme all worked, and the keyboard reached every control in reading order. No digit of a three-digit
milepost was cut off in 19 window sizes with text of up to 200 %. This also found three faults that
Chromium does not have:
"Retry" (above), the keyboard focus on the sheet itself in place of its heading after a tap, and
Escape, which could not close the search. This is not an iPhone. Memory, heat, background use and
real GPS remain unchecked there.

The tests in GitHub's WebKit then found two more. Safari's engine keeps a refused location until the
page is loaded again, so **Retry GPS** never asked the browser again, and a reload clears the route
lock. It now asks through a new, empty frame of the page. In the WebKit view the location was refused
twice and then allowed. The milepost then followed the simulated positions, and the locked route
stayed. And on a Mac the list of railway companies was 25 pixels high in place of 44, because the
system draws such lists itself. The app now draws this one.

A review of this change found one more, in every browser. When the user had allowed the location again
and tapped **Retry GPS**, the counter still said "Location off" until the first usable position. With a
phone clock more than 1 s slow there is none, so it said that for good. Now any position ends it, and
so does the browser's answer that it has none. In the WebKit view the counter then named the clock,
and with no signal at all it said after about 10 s that the location is unavailable.

### Open

- Nothing here was tried on a phone, and the changed deployment workflow has not run on GitHub.
- For the owner: whether M3 ruling R20 should trust the clock of the GPS receiver, whether the first
  request for the background map should wait for a notice, and whether the source files should be kept
  with a release, in case the government servers change them.
- Field accuracy, the matcher's thresholds, the 1 % measure and the French text have the same status
  as before.

## Map search and cached rail data — 2026-12-15

**Released December 15, 2026 (Saskatchewan time).** [PR #24](https://github.com/orgonag/cantre-research/pull/24)
passed [PR checks](https://github.com/orgonag/cantre-research/actions/runs/49728322428)
and merged as [a2a3585](https://github.com/orgonag/cantre-research/commit/a2a35854b5bd10c4cbad4dda8f4042983b3d0d8e).
The [main checks](https://github.com/orgonag/cantre-research/actions/runs/49729200610)
and [Pages deployment](https://github.com/orgonag/cantre-research/actions/runs/49729222192)
passed. The live app served `assets/index-DuQn3xpS.js`, identical to a local production build of
that commit (checked December 24). The data were unchanged from the December 12 release.

The [map and search contract](CORE-RAILHUD.md#map-search-and-live-position)
separates the GPS reading and route lock from the part of the map being viewed.
The calculation engine and the public source registry are unchanged.

**Local national check.** The browser loaded the two compressed files for
`nrwn-national-c400fd8d+cantre.0.1.1` from the [December 12 release](#live-tracker-audit--2026-12-12).
In Chromium with simulated GPS, a phone-sized viewport, the background map off
and a fourfold CPU slowdown, search distinguished a milepost with multiple
results from a gap. The map framed a whole subdivision and accepted an optional
milepost. A distant fix produced a reference warning. After simulated location
denial a pasted coordinate still worked. On a second online load, GPS and search
worked without a request under `/data/`. An offline reload restored the rail
map and counter. Browser storage can be cleared or denied. This exercise measures
software behaviour, with no field accuracy or physical-device performance claim.

**Size check.** The production build for `/cantre-research/` passed
[`scripts/check-budget.mjs`](../scripts/check-budget.mjs). Summing the files
compressed separately at gzip level 9 gave about 80 kB for the application
shell and 439 kB for the separate map library. Neither figure includes
background tiles or the 14,237,854 compressed bytes of rail data (sum of
`gzipBytes` in this snapshot's manifest). Only a complete verified pair
qualifies for offline installation. See [loading and offline use](QUICK-START.md#loading-and-offline-use).

## Live tracker audit — 2026-12-12

**Released December 12, 2026 (Saskatchewan time).** [PR #22](https://github.com/orgonag/cantre-research/pull/22)
passed [PR checks](https://github.com/orgonag/cantre-research/actions/runs/48947605406)
and merged as [0338681](https://github.com/orgonag/cantre-research/commit/03386819eafb443a2c50b5936f1d61d4ee9447b2).
The [main checks](https://github.com/orgonag/cantre-research/actions/runs/48948273908)
and [Pages deployment](https://github.com/orgonag/cantre-research/actions/runs/48948286699)
passed. The [live app](https://orgonag.github.io/cantre-research/) served
`assets/index-CKWuxYdE.js`, identical to the local production build. The
snapshot (12,366,349 bytes) and asset details (1,871,505 bytes) matched the
[manifest](https://orgonag.github.io/cantre-research/data/manifest.json) sizes
and SHA-256 hashes. Neither response had a Content-Encoding header. The data
were unchanged from [the previous release](https://github.com/orgonag/cantre-research/actions/runs/41172714687).

**Live browser check.** In a clean Chromium profile with simulated GPS and the
basemap off, subdivision search and locking worked while the milepost updated
with movement. Switching back to Auto at a mapped diamond showed a warning.
The first offline reload rendered the GPS marker and mileage continued to
update. A stale fix cleared the reading. No page errors or requests to other
origins were observed in this configuration. A separate profile with the old
app cached initially reopened the old interface. After all app windows were
closed, the update took effect. The new picker appeared on reopening without
another rail-data download. See the [quick guide](QUICK-START.md#updating-a-cached-copy).

**Coverage.** The October 25 snapshot `nrwn-national-c400fd8d+cantre.0.1.1`
includes 11 provincial and territorial packages. Summing manifest `chainKm`
and `calibratedKm` gives 47,766.541 km of chains and 42,508.577 km with mileage
(88.99% of included length, counting unverified calibration). This is neither
a national completeness measure nor an accuracy score. The Main-class picker
has 379 distinct subdivision IDs. Only 336 have at least one calibrated interval.
Names and operators are source labels. Historical and discontinued geometry can
appear. PEI and Nunavut are missing and Yukon has no calibrated length here.

**Findings and repairs.** The old GPS display waited for a one-second timer,
manual recovery after a failed download could detach the counter from the watch,
and the first offline reload could lack the map library. Tests now cover those
cases, permission recovery, a failed removal, a paused clock and selection
without a fix. The picker can lock a subdivision across sections without changing
identities at a crossing. The [selection contract](CORE-RAILHUD.md#live-selection-and-recovery)
describes motion evidence, fallback warnings and offline limits.

**National replay.** These were local simulations against the snapshot above
with 5 m reported GPS accuracy. They check software behaviour only.

- For every Main-class subdivision, a lock was tested at the middle vertex of
  its first mapped geometry and at a shared synthetic location. All 758 trials
  kept exactly one selected section with the requested subdivision ID. A lock
  can still have no mileage.
- Each of the 130 mapped diamond locations was tested independently with no
  movement history. All produced a warning. The strict matcher reported
  `AMBIGUOUS_ROUTE` at 101 and `MATCHED_SUBDIVISION` at 29.
- A 15-minute simulated trip at 20 m/s supplied 876 fixes at one-second
  intervals, excluding a 25-second gap. The reading went stale, the subdivision
  lock survived the gap and fresh fixes restored the reading. Switching back
  to Auto released the lock.

**Calibration replay.** Of 2,768 interval ends, 2,675 coincide exactly with
a stored vertex position. Projecting that vertex onto its own chain in 703fc90
produced a different along-chain position at 1,392 ends. Rounding to millimetres
in the snapshot and then adding an independently computed distance lost usable
mileage at 691 ends. Interpolating between the stored vertex positions eliminated
all 1,392 discrepancies and all 691 missing readings in this replay. One shared
endpoint still has different source labels. The existing later-interval rule
applies. The 93 other ends are outside this particular check.

Reproduce on a local site layout after building the calculation package.

```sh
npm run build -w @cantre/core
node scripts/check-endpoints.mjs build/site/data
```

The script verifies snapshot identity, length and SHA-256 and prints aggregate
counts only. The test checks internal consistency on known chains. It cannot
establish whether an unknown phone position belongs to any of them.

**Calculation speed.** On the same dataset, a local Node 26.13 ARM64 run
alternated old and new implementations after 20 warm-up fixes. Each case used
60 simulated fixes one second apart with 5 m reported accuracy. Movement followed
the calibrated chain with the most vertices from its midpoint at 20 m/s.
Times in milliseconds cover the matcher reducer, current result and mainline
projection per fix. They exclude startup, network, GPS delivery and rendering.

| Case | Previous median | Revised median | Previous p95 | Revised p95 |
| --- | ---: | ---: | ---: | ---: |
| Moving in Auto | 12.65 | 8.11 | 22.00 | 20.05 |
| Same movement with a subdivision lock | 14.16 | 7.76 | 16.42 | 9.38 |

**Local verification.** Lint, formatting, type checks, builds, package import,
710 Vitest checks, 290 Playwright checks and 407 Python tests passed. The browser
suite included desktop and two phone layouts on Chromium and the core flows on
macOS WebKit. Two Saskatchewan builds with different hash seeds were identical
and the generated browser fixture matched the committed files. No physical
device, sustained field journey, independent survey or operational use was
validated.

## Publication status — checked 2026-10-30

The public app includes PR #20, merged as
`b8fa7826acd59c454308febac1c7e1d29feaa072` on October 30 Saskatchewan time.
[CI run 41169075749](https://github.com/orgonag/cantre-research/actions/runs/41169075749)
and [Pages deployment 41169085428](https://github.com/orgonag/cantre-research/actions/runs/41169085428)
completed successfully. This status supersedes the pre-deployment wording in dated
entries below; those entries remain a record of what was known at the time.

The live manifest identifies `nrwn-national-c400fd8d+cantre.0.1.1`, snapshot date
2026-10-25. On October 30 Saskatchewan time, both served data files matched their
manifest SHA-256 and compressed size: snapshot 12,366,349 bytes, asset details
1,871,505 bytes. Neither response carried `Content-Encoding`. The live browser loaded
the map/data without GPS permission and supported subdivision/milepost lookup and
individual asset inspection. This is a desktop/browser check, not field validation.

Publication framing: an early, free research tool inviting feedback. Do not call it
field-validated, surveyed, operationally approved, fully current national coverage,
or a completed research paper. M5 evaluation and M6 methods/release-kit work remain
pending. The historical comparison figures below are disagreements with a private
calculation baseline, not independently measured accuracy.

The main HUD now projects to the nearest usable or explicitly selected mainline;
strict matching remains in Position details. The basemap defaults on and reveals
the displayed area through tile requests. [Quick start](QUICK-START.md) and
[data/privacy details](DATA-LICENSES.md) describe the current public interface.

### Publication preparation and keyboard repair — deployed in PR #20

The publication review corrected stale release status, pipeline version, basemap
privacy wording and the distinction between the historical pilot and current core
method. It also added a short guide to the current public interface.

The existing immediate-Escape asset-panel browser test exposed a race: the panel
could paint before its passive effect registered the key listener. The Pixel 7
case failed twice in eight baseline repetitions. Moving the existing setup to a
layout effect registers it before paint; focus restoration and cleanup are retained.
No calibration, matching, source-data or route-lock behavior changed.

Validation of the prepared change on October 30 Saskatchewan time:

- `npm run lint`, `npm run format:check` and `npm run typecheck`: passed.
- Core build followed by frontend production build: passed.
- `npm run coverage`: 683 tests passed across 46 files.
- Full pipeline tests with the public raw-data cache: 407 passed, no skips;
  coverage 99.49%. Ruff checks, Ruff format checks and strict mypy also passed.
- `CI=1 npm run -w app e2e`: 259 passed across desktop Chromium, mobile layouts
  and macOS WebKit.
- The existing immediate-Escape test repeated eight times in each of four browser
  projects: 32 passed after the fix.

After merge, all four CI jobs and the Pages deployment passed. Fourteen live site
files matched the deployment artifact byte for byte. Reopening the browser after
the service-worker update confirmed the deployed interface. Physical-device GPS
acquisition, endurance and independent field accuracy remain unverified.

### Railway company display — prepared 2026-10-30

The requested map addition gives reported railway companies stable colours,
company names in route/asset/map-tap details, and a saved selector plus legend in
Layers. Filters affect the rendered tracks and visible asset markers/list only;
the full calculation network, GPS counter and explicit mainline lock are retained.
The source-name aliases were checked against all eleven pinned public NRWN TRACK
packages. Conflicting source marks and unknowns remain separate; historical CPR
records are not relabelled as current CPKC ownership. See [COMPANIES.md](COMPANIES.md).

Local validation: 690 JavaScript tests with coverage, 407 pipeline tests with cached
public inputs and no skips, and 263 browser tests across desktop, mobile layouts
and macOS WebKit passed. Lint, formatting, typecheck, Ruff and strict mypy passed.
Core was built before the frontend. A rendered-pixel browser check confirms that
company filtering hides/restores tracks while keeping the GPS dot, mileage and
route lock. A public-data preview also verified CN and CPR colours and filters
around Saskatoon. No pipeline or generated-data bytes changed. These checks do not
establish current ownership, physical-phone GPS behavior or field accuracy.

## 2026-10-16 — Local exploratory pilot

See the [historical calculation and aggregate results](PILOT.md).

Located and inspected the original application without modifying its archive.
Compared the original numerical calculation locally with a public Sutherland track
calibrated from eight Posted crossings, MP 109.88–112.52. Found marker coverage and
subdivision-name collision issues; retained unscored outside-bracket locations.
Recorded 57.91 m mean and 145.56 m max absolute disagreement across 63 synthetic
samples. Eleven local harness tests passed. Saved a bounded public raw package and
provenance locally. Raw/private inputs and tests are not included in this repo.

## 2026-10-19 — Curve explanation and handoff

Read-only inspection verified projection onto consecutive segments and cumulative
polyline-length interpolation. The copied numerical/matching files matched the
archived originals byte-for-byte at inspection. Public calculation preserves vertices
between crossing brackets. No test isolated the discrepancy's cause. Prepared this
independently authored documentation handoff at the owner's request. No app built,
no deployment, no public release and no new bulk data acquisition.

## Decision register

| Decision | State / evidence needed |
| --- | --- |
| Canada first, conventional rail | Agreed scope; LRT optional. |
| US extension | Conditional on suitable public data and rights. |
| One-percent definition | Unresolved denominator, near-zero rule and absolute bound. |
| Independent truth | Not obtained; identify authorized survey/calibration evidence. |
| Original reference rights | Not established for redistribution; exclude source/data/fixtures. |
| New stack | Chosen in the v1 spec (2026-10-23): Python pipeline, TypeScript core, Preact + MapLibre PWA. Versions pinned at plan time. |
| Geometry/datum error contribution | Unisolated; controlled experiments required. |
| Parallel-track and junction selection | Public pilot preselected a track; not validated. |
| GPS freshness/uncertainty thresholds | To define and test, not inherited blindly. |
| Offline, storage and backend | v1 spec: static PWA, regional JSON tiles plus manifest, GitHub Pages once public. No server. Amended 2026-10-25: one national snapshot in place of regional tiles, live on GitHub Pages. |
| Open-source/public release | Owner chose MIT for code and release readiness (2026-10-23). Going public and deploying remain owner-gated. Amended 2026-10-25: the repository and the app are public; each deployment stays owner-gated. |
| M2 decision 1: segment key | `TRACKSEGID`; a repeat gets `~1`, `~2` in file order (`DUPLICATE_SEGID`). A repeated `NID` is kept and audited (`DUPLICATE_NID`); a record naming a repeated `NID` is matched against every segment with it. |
| M2 decision 2: chains | Only `TRACKCLASS == Main` and `STATUS == Operational`, grouped by `SUBDI1NID`. `SUBDI2*` is ignored in v1 and its records counted (`SECOND_SUBDIVISION_IGNORED`). |
| M2 decision 3: slope test | NRWN mileage has 0.01 mi resolution (about 8 m per anchor), so the slope test applies only when the anchor spacing is at least `slope_min_span_m` (800 m); below that only monotonicity is tested. Experimental. Amended by R31: below 800 m the allowance is 120 m, not unlimited. |
| M2 decision 4: close repeats | Anchors with equal `mp` (within 0.005 mi) and no more than 30 m apart collapse to one anchor at their mean `s` (`ANCHOR_COLLAPSED`). Equal mileage farther apart is a monotonicity failure. |
| M2 decision 5: tile membership | An edge or line is in a tile when its bounding box overlaps the tile's buffered bounds: never a miss, a few extras. Amended by R15 below. |
| M2 decision 6: derived mileposts | Computed in the pipeline with core's formula; the Vitest contract test checks every one against `interpolateMilepost` (1e-9 mi). |
| M2 decision 7: Transport Canada join | A TC row joins a crossing when the number matches (not `-1`), the province matches, `Spur Mile Point` is empty or `-`, the normalised subdivision names match and `Mile` parses to 0 or more. Failures are audited, none silently. A crossing that is not usable as posted and whose TC row fails the join is rejected with `TC_SPUR_CROSSING`, `TC_SUBDIVISION_MISMATCH` or `TC_BAD_MILE`. A Posted crossing whose TC cross-check could not run (no usable `TCID`, no row of that number and province, or a row that fails the join) keeps its tier and value and gets one `info` line with the failure (`TC_NO_ROW`, `TC_SPUR_CROSSING`, `TC_SUBDIVISION_MISMATCH` or `TC_BAD_MILE`; ruling R21). `TC_NO_ROW` is therefore only ever `info`. A crossing that is not usable as posted and has no TC row gets `NOT_POSTED` or `POSTED_SENTINEL`, not `TC_NO_ROW`. A TC number that occurs twice is used for neither record (`TC_DUPLICATE_NUMBER`, info). Amended by R36: accents and French directions no longer make two names differ. |
| M2 decision 8: tier precedence | `posted` > `tc` > `unverified`. A collapsed anchor keeps the higher tier's `mp`, id and tier; when one of a conflicting pair must go, the lower tier goes first. |
| M2 rulings R10 to R12: coincident conflicts | Two anchors within 30 m whose `mp` differ by more than 0.005 mi conflict. Conflicts are resolved by tier as clusters (connected components), before the collapse, independent of id strings and input order: among the best-tier members, if none conflicts with another all are kept and the rest dropped; otherwise the whole cluster is dropped (`ANCHOR_CONFLICT`). A conflicting lower-tier anchor can no longer keep two agreeing postings apart. |
| M2 ruling R14: asset audit channel | `extract_assets` returns `(assets, audit)`. An asset that ends with no chain position is kept and audited `ASSET_UNPOSITIONED` (info, cause in the detail); an unknown structure type is `UNKNOWN_DOMAIN_VALUE`; a withheld posted value is `UNIT_NOT_MILE` (info); a renamed repeat is `DUPLICATE_NID` (info). "Nothing dropped silently" outranks the plan's bare-list interface. |
| M2 ruling R15: tile buffer | Amends decision 5. The east-west buffer is computed at the poleward edge and the north-south buffer at the equatorward end of the margin, so the margin is at least 2 km on every edge (tested against GeographicLib). A single scale left the equatorward margin about 0.6 m short; the cost is at most 0.001 % extra tile area. |
| M2 ruling R17: posted-only coverage | `calibrated_km_posted_only` is rebuilt from the qualified `posted` anchors (the output of `qualify_anchors`, before any interval step), passed to `coverage_rows` as `qualified_posted`. Rebuilding from the anchors the all-tier pass kept inherited lower-tier decisions (a posted anchor dropped as an outlier because unverified anchors bridged it). The synthetic Lambda case covers it (see R18 for why Kappa no longer does). |
| M2 ruling R18: a lower tier never evicts a higher one | In the outlier pass an anchor `k` is never dropped when either bridge end (`k-1` or `k+1`) has a worse tier (higher `TIER_RANK`) than `k`. Two agreeing unverified anchors could bridge a posted anchor away (the old Kappa scenario). Kappa now shows that the posted anchor stays and the unverified anchor that deviates from the posted line goes (`UNVERIFIED_DEVIATION`). Lambda keeps a legitimate posted-only versus all-tier difference: a TC anchor 0.5 mi off, one step from a posted anchor, breaks the all-tier interval but not the posted-only rebuild. Amended by R39: the pass goes tier by tier, so a lower tier cannot protect a wrong posting either. |
| M2 ruling R19: conflicts take posting spacing into account | Amends R10 to R12. A conflict edge needs |ds| <= `anchor_collapse_span_m`, |dmp| > `mp_equal_tol_mi` and the spacing must not explain the mileage difference within one posting step: ||dmp| x 1609.344 - |ds|| > `posting_step_mi` x 1609.344 m (new experimental config `posting_step_mi = 0.01`, NRWN's step, 16.09 m). 0.19 and 0.20 posted 20.5 m apart are neighbours; 10.0 and 10.9 at one spot still conflict. The collapse rule is unchanged. On real SK `ANCHOR_CONFLICT` fell from 82 to 33. |
| M2 ruling R20: tiles carry `GEOACCURA` | Each tile segment has `geoAccuracyM` (integer metres, `null` for `-1` or absent), per spec section 6(e). The value is the source's stated accuracy, not verified. |
| M2 ruling R21: Transport Canada cross-check audit | A Posted crossing whose TC cross-check could not run gets one `info` line (`TC_NO_ROW`, `TC_SPUR_CROSSING`, `TC_SUBDIVISION_MISMATCH` or `TC_BAD_MILE`); tier and acceptance are unchanged. Before, such failures were audited only when they decided a record's fate. |
| M2 canonical output direction | Found by the determinism test: segment and line-asset vertices are written in the lexicographically smaller direction, so reversing a record cannot change a byte. A line asset's `sStartMm <= sEndMm` (direction not preserved). Tile `sMm` of chain pieces is delta-encoded like `latE6` and `lonE6`. |
| M2 derived mileposts use stored millimetres | Found by the contract test: interpolating from unrounded `s` differed from core (which reads `sMm / 1000`) by up to 0.5 mm of track, about 3e-7 mi. The deriver now rounds anchor and asset `s` to the millimetre first. |
| Residual check is not evidence of position accuracy | In the Saskatchewan data every crossing, marker post and station that reaches the residual check sits exactly on the track: residual 0.0 m for all 7,553 qualified anchors (5,017 crossings, 2,288 marker posts, 248 stations) and for every positioned crossing, station, bridge, culvert, tunnel and diamond. NRWN points were evidently snapped to the geometry, so `anchor_max_residual_m` only catches wrong-track and wrong-subdivision records (the 17 `RESIDUAL_TOO_LARGE` cases are 396.48 m to 13,938.97 m). It cannot show how close a point is to the true feature. Position accuracy needs independent ground truth (M5). Evidence: `CANTRE_RAW_DIR=C:/cv-raw-v python pipeline/scripts/measure_residuals.py sk` printed `crossing: qualified=5017 max_residual_m=0.0 residual_above_zero=0`, `markerpost: qualified=2288 max_residual_m=0.0 residual_above_zero=0`, `station: qualified=248 max_residual_m=0.0 residual_above_zero=0`, `all: qualified=7553 max_residual_m=0.0`, `RESIDUAL_TOO_LARGE: n=17 min_m=396.48 max_m=13938.97`. The same script, extended to assets, printed `asset bridge: positions=399 max_residual_m=0.0 residual_above_zero=0 residualMm_above_zero=0`, `asset crossing: positions=6436 max_residual_m=0.0 residual_above_zero=0 residualMm_above_zero=0`, `asset culvert: positions=4 ...=0`, `asset diamond: positions=34 ...=0`, `asset station: positions=248 ...=0`, `asset tunnel: positions=1 ...=0` (all with max_residual_m=0.0) and `assets: positions=7122 max_residual_m=0.0 residual_above_zero=0 residualMm_above_zero=0`. |
| M3 Decision 1: tile decoding lives in core | `networkFromTiles` decodes `cantre.tile/1` objects as a pure function with no fetching; M4's `@cantre/data-client` will fetch, cache and version-pin tiles, then call it. The roadmap line "mirrored as TypeScript types in `@cantre/data-client`" now reads "defined in `@cantre/core` and reused by `@cantre/data-client`". |
| M3 Decision 2: heading filter | Applies only when speed is above `headingMinSpeedMps` (3 m/s) and a heading is present; drops a candidate whose track bearing differs from the heading by more than `headingToleranceDeg` (30), axially (modulo 180, "direction-agnostic"). If it would drop every candidate it is not applied (`HEADING_INCONSISTENT`). Thresholds experimental and unevaluated. Amended by R22: it acts only within the position-based set and not under a lock. |
| M3 Decision 3: continuity | The previous chain resolves an ambiguity only when it is in the indistinguishable set (`CONTINUITY`); when it is in the radius but outside the set it is held for under `continuityMaxMs` (5000 ms) from the first contradicting fix (`CONTINUITY_HOLD`), then the evidence wins; never across a stale gap, a non-matched result or the radius. 5000 ms is experimental and unevaluated. Amended by R23 (no hold against a different railway) and R24 (never seeded by a lock). |
| M3 Decision 4: candidates | One candidate per chain (best projection onto its whole geometry) plus one per unchained segment; a segment candidate has no `s` and never a milepost. Ambiguity groups are keyed by (subdivision NID, operator set). Amended by R26 (point candidates) and R27 (one candidate per pass). From pipeline 0.2.0 both kinds of track name the operator in the same way (R35). |
| M3 Decision 5: partial coverage | The search disk counts as covered when its bounding box, inflated by the radius, lies inside the union of unbuffered tile bounds. Not covered with one route: `AMBIGUOUS_ROUTE` (`PARTIAL_COVERAGE`); outside every tile: `NO_COVERAGE`. |
| M3 Decision 6: diamond rule | A diamond within the search radius, along-track, of a candidate blocks automatic selection (`AMBIGUOUS_ROUTE`, `DIAMOND_NEARBY`) even when one line is closer, unless a user lock resolves it. |
| M3 Decision 7: locks | Only candidates inside a chain or subdivision lock are eligible. A lock whose best candidate is missing or outside the set gives `LOCK_CONFLICT` with the lock kept and no milepost; only `unlock` clears a lock; a lock never changes the reported accuracy. |
| M3 Decision 8: milepost for a chain candidate | Inside an interval: M1 interpolation with its GPS band and the lower anchor tier; before the first or after the last interval: uncalibrated; between two intervals: null with `DISCONTINUITY_GAP`; no intervals: null with `CHAIN_UNCALIBRATED`. Nothing is bridged or extrapolated. |
| M3 Decision 9: `MATCHED_SUBDIVISION` range | `mpRange` only when every parallel track is a calibrated chain candidate and the mileposts differ by no more than the widest GPS band; otherwise null with `TRACK_MP_DISAGREE` or `TRACK_UNCALIBRATED` (an unchained siding counts as uncalibrated). |
| M3 Decision 10: time | `currentResult(state, nowMs)` returns `STALE` (reason `FIX_STALE`, last result kept only as `historical`) when the last fix is older than `staleAfterMs` (15000 ms, experimental). The reducer never reads a clock. |
| M3 ruling R7: diamond rule over any candidate | The diamond is tested against every candidate within the search radius, before the heading filter, not only the indistinguishable set: the golden diamond is registered on one chain only, so a set-only test would miss it from the crossing line. Costs extra ambiguity near diamonds (safe side). |
| M3 ruling R9: no continuity hold at a partial tile edge | `CONTINUITY_HOLD` is not applied when coverage is partial (spec: a sole candidate in a partly loaded tile blocks automatic selection). Costs a shorter hold at tile edges. |
| M3 ruling R10: `Result.candidates` | Superseded by R25: it is the full position-based indistinguishable set, never narrowed after `CONTINUITY`, a lock or the heading; empty for `NO_COVERAGE`, `OFF_NETWORK`, `NO_FIX`, `NO_PERMISSION` and `STALE`; for `LOCK_CONFLICT` it holds the alternatives. (Before the final review it was narrowed to the kept route, which hid a nearer railway.) A field with every candidate in the radius can be added later. |
| M3 ruling R11: range result fields | With an `mpRange`, `mpBandMi` is the widest band in the group, `tier` the lowest tier and `anchorIds` the sorted union; without a range they are null or empty (no band without a value). |
| M3 ruling R12: gap ends continuity | The reducer drops continuity when an accepted fix is more than `staleAfterMs` after the last accepted one (the pure reducer has no `nowMs`; this is the same stale boundary). |
| M3 ruling R13: permission and device errors | A fix while permission is denied is ignored (`FIX_IGNORED_INVALID`, counted); a grant after a denial returns to `NO_FIX`, dropping the last result and continuity but keeping the last timestamp for ordering; a `locationError` after a fix leaves the stored result unchanged (staleness follows by time). Costs one extra fix before a match after a re-grant. |
| M3 ruling R18: `HEADING_USED` meaning | Emitted only when the heading filter actually removed a candidate, so it means "the heading changed the outcome". |
| M3 ruling R19: lock and result wiring | Lock and unlock re-evaluate the last accepted fix without the out-of-order check; `Result.lock` shows in every status; a `STALE` view has no current position and keeps the stored result as `historical`. Amended by R24: continuity is carried only from an automatic `MATCHED` result, never from a lock-decided one. |
| M3 ruling R20: future-stamped fix | `currentResult` returns `STALE` with `FIX_STALE` and `FIX_FROM_FUTURE` when the last fix is stamped more than `futureFixToleranceMs` (1000 ms, experimental) ahead of `nowMs`, so a bad device clock cannot pin a current match. The reducer cannot see `nowMs`, so later real fixes stay ignored as out of order until the clock passes the bad stamp; the caller may start a new state. Costs liveness after a clock jump. |
| M3 ruling R22: heading only within the set | The heading filter may only remove members of the position-based indistinguishable set; it never changes d_min or promotes a candidate position rejected; if it would remove every member it is not applied (`HEADING_INCONSISTENT`); it is not applied under a lock. Final-review probe: a fix 2 m from a north-south CN line and 40 m from an east-west CPKC line, heading 90 at 4 m/s, was MATCHED on CPKC; it is now MATCHED on CN with `HEADING_INCONSISTENT`. Costs heading help outside the set. |
| M3 ruling R23: hold only on the same railway | `CONTINUITY_HOLD` applies only when every member of the set shares the held chain's subdivision and operator; a different railway in the set ends the hold at once. Final-review case: the held CN milepost was shown for up to 5 s while the set held only CPKC. Costs some flicker between `AMBIGUOUS_ROUTE` and `MATCHED` near parallel railways. |
| M3 ruling R24: a lock never seeds continuity | Amends R19. Continuity is never set from a lock-decided result, and lock and unlock re-evaluate the last fix with no continuity. Final-review Critical: after lock A and unlock, a fix 6 m from each of two railways stayed MATCHED on A by `CONTINUITY` on every later fix; it is now `AMBIGUOUS_ROUTE`. Costs one fix of continuity after an unlock. |
| M3 ruling R25: full set in `Result.candidates` | Amends R10. `Result.candidates` is the full position-based set before any narrowing by `CONTINUITY`, a lock or the heading; the narrowed choice or range set stays internal. On `CONTINUITY_HOLD` the chosen track is not in it. Final-review probe: 1 m from CPKC and 11 m from CN after a CN match gave candidates [CN]; it now gives [CPKC, CN]. |
| M3 ruling R26: point candidates | A zero-length or single-vertex chain or segment is a point candidate (residual = distance to the point; `s` = stored `sM` for a chain, null for a segment; `bearingDeg` null and exempt from the heading filter), per spec section 6. Before, it was skipped: a zero-length siding at the fix left a CN line 30 m away as a sole match. Costs a nullable bearing field. |
| M3 ruling R27: one candidate per pass | A chain yields one candidate per distinct pass: every local minimum of the cross-track residual within the radius whose `s` is more than the radius from every better pass (closed cycles wrap); candidates sort with `s` as a final tie-break; two passes in the set are one route, so `MATCHED_SUBDIVISION` with `mpRange` null (`TRACK_MP_DISAGREE`, or the range rule if their mileposts agree). Final-review probe: hairpin legs 8 m apart, fix 3 m and 5 m from them, was MATCHED at MP 10.937 although MP 10.31 on the other leg was as well supported. Costs more candidates per chain. |
| M3 ruling R28: decoder rejects what the matcher cannot use | `networkFromTiles` throws `INVALID_TILE` with the path for an interval that fails `validateInterval`, a chain `sMm` that decreases and a vertex outside the Canada envelope, so `reduce` never throws on a decoded network (spec section 8: corrupt tiles are rejected loudly). Costs rejecting a whole load for one bad record. |
| M3 ruling R29: lock by piece or base id | A chain lock matches a candidate whose `chainId` or `chainBaseId` equals the lock's `chainId`, so a UI that passes back `chosen.chainId` (for example `id#2`) never gets a permanent `LOCK_CONFLICT`. |
| M3 ruling R30: no win by heading elimination | The heading filter applies only if at least one member of I that has a bearing agrees with the heading; otherwise it is not applied (`HEADING_INCONSISTENT`). A point candidate (no bearing) stays beside an agreeing track. Before, a CN line 2 m away (bearing 0) and a CPKC point siding 6 m away with heading 90 at 10 m/s gave `MATCHED` on the point; now `AMBIGUOUS_ROUTE`. Owner approved 2026-10-25. Costs a little heading help where only point candidates remain. |
| Ruling R31: close anchors need a plausible jump | Amends M2 decision 3. Two neighbouring anchors calibrate the track between them only when mileage and track length differ by no more than `slope_tolerance` (0.15) times the longer of their spacing and `slope_min_span_m` (800 m): unchanged from 800 m up, 120 m below it. Spec section 5.5 never exempted close anchors. The exemption was for 0.01 mi rounding, which explains about 16 m between two anchors, but it also let any jump through, and mileposts were interpolated across changes of mileage system. Pipeline 0.2.0; evidence in [the December 24 entry](#production-readiness-audit--2026-12-24). Experimental. Amended by R32: never more than 1 mile. |
| Ruling R32: a limit in miles, and postings that both neighbours contradict | Amends R31. At any spacing, the mileage and the track length of two neighbouring anchors may differ by no more than `pair_max_error_mi` (1 mile), because 15 % of a long span is several miles. An anchor is also an outlier, even when its pairs pass the slope test, if it lies more than `outlier_min_deviation_mi` (0.25 mi) from the straight line between its two neighbours and their own disagreement with the track length is at most 1/`outlier_min_deviation_ratio` (a third) of that. A wrong posting leaves its neighbours in agreement. A real change in the length of the line shows between the neighbours too, so the anchor stays. Applied to one tier at a time (R39). Pipeline 0.2.0. Experimental. |
| Ruling R33: one anchor for each pass of a crossing | Records of one crossing number merge into one anchor only when each lies within `crossing_merge_max_gap_m` (200 m) along the chain of the next one. Before, a chain that goes out on one track and comes back on another could merge two places far apart, or lose both to `ANCHOR_CONFLICT`. In the national data 653 numbers have several usable records on one chain: 564 have only gaps under 100 m, 81 have one over 2.3 km, and eight lie between. Pipeline 0.2.0. Experimental. |
| Ruling R34: a line structure anchors at its middle | A bridge or tunnel stored as a line anchors at the middle of its length, no longer at its first vertex. The source does not say which end its mileage belongs to, and the order of the vertices means nothing. The middle halves the largest possible error. Pipeline 0.2.0. |
| Ruling R35: chains name their operators in full | Chains carry the full name (`OPERATOENA`) in place of the mark (`OPERATORMK`), as unchained track already did. The matcher compares the two, so a siding had counted as another railway than its own main line. The mark cannot serve for both: several railways are marked `Unknown`, and two share `SRCL`. Pipeline 0.2.0; measured in [the December 24 entry](#production-readiness-audit--2026-12-24). |
| Ruling R36: subdivision names in two languages | Amends M2 decision 7. The names of the two sources are compared without accents, and a French direction at the end counts as the English one. This lets the inventory confirm or replace the mileage of 471 more crossings, all in Quebec. 590 stay refused because the names really differ. Limit: names that differ only in accents, punctuation or digits count as equal. Pipeline 0.2.0. |
| Ruling R37: a new vocabulary stops the build | Six coded fields decide what is chained, what gives a mileage and which structures and diamonds exist: `TRACKCLASS`, `STATUS`, `SUB1DISTY`, `SUB1UNITDI`, `STRUCTYPE` and `TRAJUNCTYP`. If five or more records of a layer hold a code in one of them that is not in the known list, the build stops with `SCHEMA_DRIFT`. Before, records with a reworded code silently stopped counting. Without its diamonds, the matcher would no longer hold back where two lines cross at grade. The limit is not a share of the layer, because some codes are rare: diamonds are 0.1 to 0.5 % of the junctions, 9 to 41 in each province that has any. The present files hold two unknown codes, both blank. The number five is a choice. Pipeline 0.2.0. |
| Ruling R38: the map library is stored with the app | Amends M4 ruling P30, which left the library out of the installed app and cached it on first use. That cache missed the first visit on a slow connection and was deleted by every release. The app now installs 1.9 MiB in place of 0.3 MiB (uncompressed). The size gate still counts the library apart from the shell. |
| Ruling R39: a lower tier neither protects a wrong anchor nor cuts a good stretch | Amends M2 ruling R18 and ruling R32. The outlier pass now takes the tiers one after the other, the best first, and judges an anchor only against its own and better tiers. Before, a marker post beside a wrong posting protected it, even where the postings on both sides agreed with each other. That kept 106 postings and 8 inventory mileages in use and cost the mileposts on 153 km. In 91 of these 114 cases all marker posts nearby side with the anchors on both sides, in 15 with the odd one, in 4 they are split, and in 4 there are none. Also, a marker post or station within 0.05 mi of the line between two better anchors may make the mileage finer, but no longer interrupt it: the one farthest from the line goes until the stretch is whole (`UNVERIFIED_DEVIATION`, 117 anchors, 47 km). An inventory mileage that contradicts one of its neighbours still interrupts the stretch. Pipeline 0.2.0. Experimental. |
| Ruling R40: of two postings that contradict each other, the one farther off the line goes | Amends the order of the outlier pass. Two neighbours that contradict each other often share their worst pair, so the misfit that ranks them is the same number. Then the place along the chain decided, and a chain begins at an arbitrary end. Now the one farther from the straight line between its own two neighbours goes first. The national data have 5 such ties among 453 outliers, and two lines change. There the right posting had gone and the wrong one had stayed, with mileposts up to 0.24 mi off. The same calculation from the other end of every chain now gives the same mileposts within 0.05 mi. Before, five chains differed by more, up to 0.29 mi. One difference remains, also from before 0.2.0: 9.8 km on 11 chains, where the direction of the mileage changes, have a milepost from one end only. Pipeline 0.2.0. Experimental. |

## Hypothesis discipline

Potential geometry, calibration, datum and candidate-selection differences are
hypotheses, not findings about the 57.91 m value. Hold other factors fixed when
experimenting. Report a failed or inconclusive experiment as such. Adding more
vertices to the same polyline alone does not add missing real-world curvature.
Never optimize against a private-reference score and then call it surveyed accuracy.

## 2026-10-19 — Owner clarification: projection and route choice

Added a vector projection tutorial and worked metre-coordinate examples. Owner
prioritizes diamonds/perpendicular crossings and different Class I railways close
together. Automatic choice requires unambiguous validated evidence; ambiguous cases
need explicit selection, a visible lock and no silent switching. Fix freshness and
uncertainty remain visible; a choice cannot improve underlying GPS precision.

The spoken CN “Havrelock/Havelock” versus Wilkie example is **unverified illustrative
input**. Spelling, railway attribution, geography and the suggested relationship were
not checked. Do not promote it to a real-world fixture, source fact or map label. Use
synthetic route A/route B cases until independently verified public evidence exists.

## 2026-10-19 — Controlled comparison and collaborative learning decision

Completed the bounded NRCan/NARN/OSM comparison with shared NRCan anchors and fixed
synthetic positions; see SOURCE-COMPARISON.md. Geometry substitution changed outputs
little and did not establish field accuracy or discrepancy cause. RAC remains
qualitative pending rights. TrackPilot was studied at a pinned commit, not executed
or copied; see PRIOR-ART.md. No national data download occurred.

Approved working method: teach the owner math and coding, build together in small
understandable steps, explain each line and calculation, and pause for discussion
before the next substantive implementation step. Agents must not autonomously build
the entire project. LEARNING.md governs future sessions; the staged plan is not
blanket implementation authorization.

Proposals: React/TypeScript/Vite, Leaflet, Cloudflare Pages frontend and R2 regional
bundles selected locally from a small manifest/index with boundary buffers. Full
calculation geometry remains separate from display tiles. Backup destination, bundle
format, precision, buffering, cache policy and privacy remain unresolved.

Proposed research: audit actual crossing/structure/junction populations using the
NRWN catalogue and related CanVec schema. Terrain/LiDAR/hydrography are optional
future context, not committed scope or an engineering-accuracy promise. Corrected
the earlier unsupported interpretation of NRCan accuracy field `10`; it remains
uninterpreted pending the matching schema definition.

Current repository visibility remains private. Eventual public/open-source release
requires rights and privacy review. No implementation, deployment or merge is implied
by this documentation update. The original calculation is a comparison baseline,
not ground truth. Independent controls, held-out calibration validation, ambiguity
tests and the definition of the 1% metric remain open research work.

## 2026-10-20 — Illustrated projection lesson

Saved [the learning session](lessons/2026-10-20-projection/README.md) with original synthetic diagrams, horizontal and diagonal projection arithmetic, endpoint clamping and coordinate-unit limitations. Discussed qualified crossings and other known-position/known-milepost anchors. Owner reaffirmed explicit choice when multiple tracks remain plausible; selection does not improve GPS precision.

Owner selected the private research repository as the destination for invited collaborators. No public release, app implementation or deployment. Next agreed teaching topic is a small projection function explained line by line, at the owner's pace.

## 2026-10-23 — Rename, new working method and v1 spec

Renamed RailHUD to **CANTRE (Canada Track Rail Estimation)** for an intended NRC Canada
submission, and moved the repository to `orgonag/cantre-research`. The owner replaced the
line-by-line learning method: build to research grade, comment thoroughly and prepare for
open-source release. Defaults chosen: offline-first static PWA, every NRWN province, MIT for
code, GitHub Pages once public, English and French UI.

Inspected the Ontario NRWN 2.0 SHP package (2019-07-25) to ground the spec: CRS is
NAD83(CSRS98); 8,747 of 12,718 crossing records carry Posted mileage, all 671 stations are
Posted, but 3,745 of 3,867 marker posts are Unknown-qualified; 41 diamond junctions. See
[the v1 spec](superpowers/specs/2026-10-23-cantre-v1-design.md). No code is built yet.

## 2026-10-24 — M1 calculation core built

Built `@cantre/core` (milestone M1) on branch `feat/m1-calculation-core`: units, GRS80
radii, coordinate checks, tangent-plane distance, segment and polyline projection, anchor
intervals, milepost interpolation and the GPS band. See
[the package README](../packages/core/README.md). Commands run and results:

- `npm ci`: exit 0; summary line "found 0 vulnerabilities".
- `npm run lint`, `npm run format:check`, `npm run typecheck`: each exit 0.
- `npm run coverage`: 11 test files, 89 tests passed. Four property tests ran 1000 generated
  cases each, 4000 property runs in total (perpendicular residual, monotonic `alongM`,
  interpolation between bracket mileposts, finite outputs). No property failed. Coverage of
  `packages/core/src`: statements 98.62 %, branches 97.19 %, functions 100 %, lines 98.57 %,
  against a gate of lines 95, branches 90, functions 100.
- Distance against GeographicLib on GRS80. The repo tests in
  `packages/core/test/distance.test.ts` assert only a 1 mm bound (a latitude 80-83.5 by azimuth
  0-359 sweep and 2000 random draws). The measured maxima come from the committed script
  `packages/core/scripts/measure-distance-error.mjs` (`npm run measure:distance -w
  @cantre/core`, GeographicLib on GRS80). It printed: sweep maximum 0.734 mm (latitude 83.5
  degrees, azimuth 56 degrees, d = 2000 m); 50000 seeded random draws (seed 20261023) peaked at
  0.660 mm; a 50 km due-east segment at latitude 83 had relative error 1.69e-4. Segments over
  2 km are subdivided for distance only. Projection agreed within 0.1 % at a 5 km
  cross-track offset.

Not done or not claimed: no datum transform (NAD83(CSRS) used as-is against WGS 84, roughly
1 to 2 m bias, spec section 3); along-chain ambiguity is flagged, not resolved (milestone M3);
no real track data was used, only synthetic geometry.

## 2026-10-24 — M2 pipeline built (Saskatchewan)

Built `pipeline/` (milestone M2) on branch `feat/m2-pipeline-sk`: the NRWN SK package and the
Transport Canada Grade Crossings Inventory become chains, tiered anchors, calibrated intervals,
assets, regional tiles, a manifest, an audit log and a per-subdivision coverage report. See
[the pipeline README](../pipeline/README.md). The thresholds are experimental and the coverage
figures are internal coverage, not surveyed accuracy. Commands run and measured results
(Windows 11, Python 3.12.10, raw cache `CANTRE_RAW_DIR=C:/cv-raw-v`, outputs in `C:/tmp`):

- `python -m cantre_pipeline acquire --source sk` printed `sk sha256=f25a91d230619b9f73093955c69f02e9ed7f93e425214c940e328c359f1a796a bytes=3239574`; `acquire --source tc-gci` printed `tc-gci sha256=5ab3f3b75b20b186800cee244a482a65451ea1c7841fb136c827f69058708a41 bytes=4000479`. Both exit 0 (verify mode, hash matches `pipeline/sources/*.json`).
- `PYTHONHASHSEED=0 python -m cantre_pipeline build --province sk --out C:/tmp/m2a --check-budget` printed `built sk: 274 tiles, max gzip 131856 bytes, chain 8446.523479 km, calibrated 8041.703461 km (95.207 %), 11594 audit lines, 12.5 s`, exit 0. The same command with `PYTHONHASHSEED=12345` and `--out C:/tmp/m2b` printed the same line and `diff -r C:/tmp/m2a C:/tmp/m2b` printed nothing. The tree SHA-256 (sorted path and file-hash pairs) of both is `902d142a8d3617e8960ae26071e5770ff179531061b50407f827971c3c47ed19`.
- Dataset version `nrwn-2.0+cantre.0.1.0`; source SHA-256 as above; configuration SHA-256 `eec00a0301149b4367d386562b2c5f531cb4491111899a90752acc507542ab7f`.
- Tiles: 274; gzip total 4,386,496 bytes; maximum 131,856 bytes (budget 500,000); uncompressed total 19,479,671 bytes, maximum 631,827.
- Coverage (`reports/coverage-sk.json`, 74 subdivisions with chain): chain 8446.523479 km; calibrated 8041.703461 km (95.207 %); calibrated from the qualified posted anchors alone (ruling R17) 7708.982867 km. Subdivisions where posted-only still exceeds all-tier: Blackfoot (134.531827 vs 134.511659 km), Elrose (167.258416 vs 167.036082), Lampman (135.662187 vs 135.487614) and St. Brieux (84.572673 vs 83.543084). `python pipeline/scripts/diagnose_posted_only.py sk` (run after R18) printed, for the four, all-tier interval breaks at pairs with slope 0.844 and 0.686 (St. Brieux), 0.699 and 0.810 (Elrose), 1.253 and 0.998 (Lampman) and 0.798 (Blackfoot, between `posted 25.99 @ 63586 m` and `unverified 26.0 @ 63606 m`), and `posted anchors qualified but not kept by the all-tier pass: 0` in each, so R18 removed the old mechanism of a posted anchor lost to an unverified bridge. In Elrose, Lampman and St. Brieux (and the Watrous subdivision's chain, `155.25 @ 5398 m`) the posted-only pass still drops one posted anchor as an outlier (`26.5 @ 126191 m`, `31.7 @ 87728 m`, `34.55 @ 31207 m`) that the all-tier pass keeps. Why the all-tier pass keeps it was not tested; the nearest all-tier kept anchors include an unverified one in Elrose, St. Brieux and Watrous and none in Lampman. Assiniboia (91.787 km against 0.000 posted-only) and Prince Albert (117.455 against 0.000) have no posted anchors at all: their anchors are 43 and 53 `tc` tier.
- Kept anchors by tier: posted 4,889, tc 122, unverified 2,213 (7,224 in all). By source: crossing 5,011, markerpost 2,011, station 202, structure 0. Isolated anchors (in no interval): 10. Intervals: 155 on 115 chains (counted from the tiles; a chain counts once).
- Rejections by reason (severity `rejected`): ANCHOR_CONFLICT 33, ANCHOR_OUTLIER 8, MILEAGE_SENTINEL 455, NOT_POSTED 1,922, POSTED_SENTINEL 50, RESIDUAL_TOO_LARGE 17, SOURCE_DISAGREEMENT 22, SUBDIVISION_MISMATCH 19, TC_SPUR_CROSSING 53, TC_SUBDIVISION_MISMATCH 11, TRACK_NOT_CHAINED 664, UNVERIFIED_DEVIATION 189 (3,443 in all). Info lines include ANCHOR_COLLAPSED 204, ANCHOR_MERGED 58, the Posted-crossing TC notes of ruling R21 (TC_NO_ROW 976, TC_SPUR_CROSSING 256, TC_SUBDIVISION_MISMATCH 22, TC_BAD_MILE 0; 1,254 in all), ASSET_UNPOSITIONED 1,284, NOT_CHAINED_CLASS 5,303, SECOND_SUBDIVISION_IGNORED 23, DUPLICATE_NID 18, DUPLICATE_SEGID 1, UNKNOWN_DOMAIN_VALUE 2, VERTEX_DEDUPED 4.
- Chain cycles: 0. Subdivisions with chain but 0 % calibrated: 4 (Colony 0.730 km, Flin Flon 2.296 km, Paddockwood Spur 14.758 km, Weyerhaeuser Spur 13.441 km).
- Assets: 8,392 in all (bridge 450, crossing 7,660, culvert 4, diamond 21, station 256, tunnel 1); 7,108 have a chain position and 6,888 of those have a derived milepost.
- Synthetic golden build (`pipeline/tests/golden/synthetic/`, no NRWN data): 18 tiles, 63 audit lines. `python -m pytest pipeline`: 295 passed, 6 skipped, line coverage 99.63 % (gate 95 %); with `CANTRE_RAW_DIR=C:/cv-raw-v` the 6 real-data tests run: 301 passed (the real-data tests skip with a stated reason when the directory or its `<sha256>/` folders are missing; CI runs pytest after `acquire`). `ruff check`, `ruff format --check` and `mypy --strict pipeline/src pipeline/tests` pass. `npm run coverage`: 13 test files, 99 tests passed; lines 98.6 %, branches 97.29 %, functions 100 %.
- The determinism and contract tests found two defects in earlier output, fixed here (see the decision register): vertex direction leaked into tile bytes, and derived mileposts were interpolated from unrounded `s`.

Not done or not claimed: no datum transform (NAD83(CSRS98) used as-is); the residual check cannot test position accuracy (see the register); the synthetic golden was generated on Windows and has not been run on Linux. Tile numbers are integer-quantised (microdegrees and millimetres), so a libm difference could change a byte only at a 0.5 mm rounding boundary; the more plausible platform difference is the manifest's `gzipBytes`, which depends on zlib's deflate output. The golden test now names the first differing file. Other provinces, offline downloads and the evaluation are M5; hosting is owner-gated.

## 2026-10-25 — Repository made public

The owner made `orgonag/cantre-research` public, accepting that the full history, the
commit emails and the private-reference summary figures are published. Reason: GitHub
Actions minutes are free on public repositories, and the account's free private-repository
allowance for October was used up (billing page: $12.33 gross usage, $12.33 covered by the
included allowance, $0 owed), which had stopped CI from starting on `main`. Before the
change, a scan of tracked files found no passwords, keys or tokens. The six branches
already merged into `main` were deleted. Deployment, GitHub Pages and the NRC submission
remain owner-gated.

## 2026-10-25 — M3 matching state machine built

Built the matching state machine in `@cantre/core` (milestone M3) on branch `feat/m3-matching`:
`networkFromTiles` (a pure decoder of the M2 tiles), candidate search, coverage and diamond
checks, a selection policy for routes, tracks, diamonds and user locks, milepost lookup with tier
and band, and a pure reducer with nine statuses and 24 reason codes. See
[the package README](../packages/core/README.md). The PR is pending the owner's review. Every
threshold is in `MATCH_CONFIG` and is **experimental and unevaluated**: no field trace has been
replayed, and nothing here measures how often the matcher is right on a real railway.

The acceptance replays in `packages/core/test/scenarios/` are **synthetic**: networks built from
metre offsets, plus the committed golden tiles (themselves synthetic M2 output). They show that
the rules behave as written, step by step; they are not field traces and support no accuracy
claim. 22 scenarios assert the full status sequence of each step: diamond approach, standstill and
departure, with and without a lock; parallel Class I lines 12 m apart that diverge, with
continuity, and with a lock then an unlock; double track with a range, an uncalibrated track and
disagreeing mileposts; a junction (five variants, one of them the bounded same-railway hold); the
session life cycle and a future-stamped fix; coverage edges; and four on the golden tiles (a walk
along a tile-edge chain within one tile, the golden diamond (the scenario whose fixes cross the shared tile edge), a parallel pair, a milepost gap and an
unchained siding). A final test replays all of them and asserts that the union of statuses
reached is all nine of spec section 6, the spec section 13 done-when, and that every one of the 24
reason codes is produced by some replay (in `Result.reasons` or as `reduce`'s `ignored`). Commands run and results
(Windows 11, Node via npm, from the worktree):

- `npm run lint`, `npm run format:check`, `npm run typecheck`: each exit 0.
- `npm run coverage`: 28 test files, 374 tests passed (the scenario folder holds 8 files and 58
  of them: 22 scenario replays and 36 in the status-coverage file, 24 of those the reason-code
  guard). Coverage of `packages/core/src`: statements 99.62 % (793/796), branches 94.10 %
  (495/526), functions 100 % (167/167), lines 99.59 % (744/747), against the gate of lines 95,
  branches 90, functions 100. The gate held. (Figures after the final-review fix wave and the
  R30 heading fix below.)
- Mutation check of the scenarios, rerun after the fix wave: with the diamond rule disabled
  (`diamonds.length > 99`) two scenarios failed (the diamond approach and the golden diamond); with
  `continuityMaxMs` set to 6000 one failed (the same-railway junction hold); with the R23
  same-railway condition removed two failed (the parallel continuity scenario and the
  different-subdivision junction). Each edit was reverted. That shows those scenarios depend on
  those rules, not that the rules are right.
- `pytest pipeline` was run once with `CANTRE_RAW_DIR=<raw dir>`: 294 passed, 7 failed. All 7
  are in `pipeline/tests/test_determinism.py` and stop at `FileNotFoundError` opening
  `pipeline\tests\golden\synthetic\tiles\208_-212.json` under this worktree's very long path
  (Windows path-length limit); the pipeline is untouched by M3 and CI runs it from a short path.
  Not rerun elsewhere.

Not done or not claimed: no field validation of any threshold; no datum transform; the heading
filter, the 10 m margin and the 5 s hold are starting points; a future-stamped fix blocks later real
fixes until the clock passes it (documented limit); the scenarios assert every one of the 24
reason codes (checked by replaying all scenarios and collecting `Result.reasons` plus the `ignored`
reason of `reduce`: none missing), but only on synthetic data. Fetching and caching tiles, the network-wide
candidate index and EN/FR message text are M4; the HMM research matcher and real-trace evaluation
are M5. Ten decisions beyond the spec and the behaviour-changing controller rulings are in the
decision register above.

Final-review fix wave (same branch). A whole-branch review found one Critical and six Important
issues; the controller ruled on each (R22 to R29 in the register). Fixed, each with a reproducing
test first: a user lock no longer turns into an automatic match after unlock (R24); the heading
can no longer match a different railway that position rejected (R22); `Result.candidates` keeps
every plausible route (R25); zero-length and single-vertex tracks are point candidates (R26); a
chain passing the fix twice gives two candidates and no single milepost (R27); the decoder rejects
intervals, positions and vertices that would make the matcher throw (R28); a continuity hold never
shows another railway's milepost (R23); a chain lock accepts a piece id (R29). Scenario
expectations changed under these rulings: the parallel-class1 and different-subdivision junction
replays no longer hold (R23); the CONTINUITY steps now list both routes (R25); the diamond
leave-on-B step with `HEADING_USED` moved to 8 m past the crossing, where both lines are in the set
(R22). Still synthetic only; no threshold is validated.

## 2026-10-25 — Owner decision: public national launch in M4

The owner asked for a working public copy for all of Canada first, with tests and research
added afterwards, keeping plan-then-approve per milestone. Answers given: run as a public
website; build all of Canada before the first run; keep the plan-first rule. So the national
build and a GitHub Pages deployment move into M4
([plan](superpowers/plans/2026-10-25-m4-national-app.md)), M5 becomes evaluation, and the spec
section 13 table and section 12 note are updated. Deploying is approved; enabling Pages is a
repository setting the owner turns on, or approves explicitly. Nothing is measured here: the
national data size is unknown until the M4 build (on 2026-10-25 the NRCan server answered size
requests for AB 3,818,082 bytes, NB 947,884 and NL 130,539, and timed out for the rest).

## 2026-10-25 — M4 national app built (not deployed)

Built milestone M4 on branch `feat/m4-national-app`: the pipeline's `national` command (every NRWN
province with a published package, plus the Transport Canada inventory, merged into one snapshot),
`@cantre/core` snapshot decoding and lookups, `@cantre/data-client` (fetch, hash-check, cache),
the phone web app in `app/`, Playwright, privacy and accessibility tests, a GitHub Pages deploy
workflow and a size gate. Merged and deployed on 2026-10-25 to
<https://orgonag.github.io/cantre-research/>. Every matcher threshold is still
**experimental and unevaluated**, and there is **no field validation yet** of anything the app
shows. The numbers below are sizes, counts and test results, not accuracy.

### What the national build holds (measured)

Dataset version `nrwn-national-c400fd8d+cantre.0.1.0`, snapshot date 2026-10-25, from 11 NRWN
packages retrieved 2026-10-24 and 2026-10-25 and the Transport Canada 2023-update inventory
retrieved 2026-10-24 (versions and hashes in [DATA-LICENSES.md](DATA-LICENSES.md)). Nunavut and
Prince Edward Island have no NRWN package: the conventional package address answered HTTP 404 on
2026-10-25 (it is not proof that there is no track there). Newfoundland and Labrador, the
Northwest Territories and Yukon are NRWN 1.0; the other eight are 2.0.

| What | Value |
| --- | --- |
| Chains / vertices / unchained segments | 1,252 / 489,913 / 53,110 |
| Anchors (posted / tc / unverified) | 42,917 (28,657 / 463 / 13,797) |
| Calibrated intervals / assets / coverage cells | 1,385 / 64,061 / 1,657 |
| Total chain length | 47,766.5 km (longest chain 473.5 km) |
| `snapshot.bin.gz` | 12,366,628 bytes served; 28,766,587 bytes unzipped |
| `asset-details.json.gz` | 1,871,505 bytes served; 11,837,310 bytes unzipped |
| `manifest.json` | 85,415 bytes |
| One first-run download (snapshot plus asset details) | 14,238,133 bytes |
| Pipeline tiles (built and checked, not deployed) | 1,725; largest 433,499 bytes gzip (Quebec), limit 500,000 |
| `national` wall time | 164.9 s, and 161.1 s with `PYTHONHASHSEED=12345`; the three published files byte-identical |

Per-province counts are in the `national` command output and the Task 2 report; the province
columns sum exactly to the national row, so no id was shared between provinces and the
merge-conflict check never fired. YT calibrates 0 km (one anchor, no interval) and NL 307 of
393 km; NL, NT and YT have 25, 40 and 1 anchors. These are data facts, not errors.

**The plan's estimate was wrong.** The M4 plan projected the snapshot at about 4 to 6 MB from the
Saskatchewan trial. The measured national snapshot is 12.37 MB (12,366,628 bytes), two to three
times that (12.37 / 6 is 2.1 and 12.37 / 4 is 3.1), and the first-run download with asset details is 14.24 MB. It is inside the 15 MB target,
the 100 MB per-file limit and the 1 GB site limit, so no hosting change was needed, but the
projection method (scaling from one province) should not be reused.

### Size gate (`scripts/check-budget.mjs`)

Run on 2026-10-25 against the national output and the app built for the `/cantre-research/`
sub-path with the data laid out as the site:

| Limit | Measured | Limit |
| --- | --- | --- |
| App shell, gzip (11 files, with the licence notices, excluding maplibre-gl) | 60,363 bytes | 300,000 |
| maplibre-gl chunk, CSS and worker, gzip (4 files, loaded only when the map opens) | 440,802 bytes | not in the shell |
| Largest file (the snapshot) | 12,366,628 bytes | 100,000,000 |
| Site total (18 files) | 16,208,489 bytes | 1,000,000,000 |
| Largest tile, gzip | 433,499 bytes | 500,000 |

The shell figure gzips each file separately with Node's zlib at level 9 and adds them. The tile
figure is the pipeline's own recorded size (Python zlib), because Node's zlib compresses the same
tile to a different size. The gate also failed, as intended, when each limit was lowered below its
measured value, on an unlisted tile and on a tile whose size differs from the manifest.

### Decoding cost (measured on one desktop)

AMD Ryzen 9 5900X (12 cores), 15.9 GiB RAM, Windows 11 x64, Node 22.12.0 (V8 12.4.254.21-node.21):
unzip 89 ms and decode 418 ms (median of 5 runs) for the national snapshot. Heap in use grew by
127.3 MiB (median of the same 5 runs, forced garbage collection, decoded network kept alive). The
whole `loadNetwork` path with the asset-details file (download, hash, unzip, decode, parse JSON)
grew it by 143.6 MiB in one run inside a test worker; parsing the asset-details JSON alone adds
27.1 MiB (these two figures were measured on the previous dataset version, whose content is the
same apart from the version string). A download now also decodes both files once before storing
them, so a build the app cannot read never replaces a working one: that check (unzip, decode,
parse the asset details) took a median of 710 ms in Node over 5 runs, once per new build. **No phone has been measured.** A low-end phone will be slower and may have less memory,
so these heap figures need a check on real devices before anyone relies on them.

### Tests

- `npm run coverage`: 43 test files, 659 tests passed. Statements 99.74 %, branches 95.3 %,
  functions 100 %, lines 99.73 % overall; `app/src/logic` 99.58 / 93.01 / 100 / 99.57 against the
  gate of 90 / 85 / 95; core and data-client hold their 95 / 90 / 100 gate.
- Playwright (`CI=1 npm run -w app e2e`, against the built app, desktop Chromium, Pixel 7 and an
  iPhone 13 viewport, all on Chromium): 195 passed, 0 failed, 0 skipped (65 per project: 24 flow, 9
  privacy and 32 accessibility tests). Every request is checked against an allowlist of the app's
  own files and the three data files, none carries a coordinate, and storage (localStorage,
  sessionStorage, cookies, IndexedDB, Cache Storage) is inspected afterwards. axe (WCAG 2.2 AA) found
  no violations in 15 states in light and dark themes. These are synthetic-data tests with mocked
  GPS in headless Chromium; they are not field tests and say nothing about Safari.
- `pytest pipeline`: 390 passed, 6 skipped, 7 failed on this Windows machine. All 7 are in
  `test_determinism.py` and stop on a file-not-found for a golden file under a very long checkout
  path (Windows path length), not on a comparison; run from a short-path copy all 8 tests in that
  file pass, and CI runs them from a short path. Pipeline line
  coverage 99.54 % (gate 95 %). `ruff check`, `ruff format --check` and `mypy --strict` pass.
- Browser check of the deploy shape (2026-10-25, a local static server, not GitHub Pages): the app
  built with base `/cantre-research/` loads under that sub-path, downloads the real national
  snapshot and lists its subdivisions.

### Not done, not verified, or deferred

- **No field validation.** The matcher's thresholds are unevaluated. Accuracy, the datum offset
  study and leave-one-anchor-out evaluation are M5.
- Live deploy check (2026-10-25, GitHub Pages, deploy run 40240582126): the snapshot and asset
  details are served at their exact gzip sizes (12,366,628 B and 1,871,505 B) with no
  `content-encoding` header, and the snapshot SHA-256 matches the manifest. In a 375 px wide
  Chromium viewport the app downloaded the data, listed the national subdivisions and placed
  Albreda MP 50 at 53.01410, -119.13995. GPS was not tested (no location in that browser).
- WebKit is not run: the "iPhone" project uses Chromium.
- The synthetic diamond has one route, so a two-route diamond chooser is not tested in a browser;
  the two-route chooser, lock and unlock are tested at the border.
- Asset type filters (for example only bridges) are not built.
- When another route also fits beside a match (a `MATCHED` track kept by continuity, or a
  `MATCHED_SUBDIVISION` double track with a different railway nearby), the card says how many
  other routes fit but offers no chooser for them; the chooser appears only for
  `AMBIGUOUS_ROUTE` and `LOCK_CONFLICT`.
- The French text is a draft and needs native review.
- The service worker's clean-up of its library cache is unproven across two real releases (it
  needs two builds).
- Memory and speed on real phones are unmeasured (above).
- Licence notices: the build writes `third-party-licenses.txt` into the site (29 packages shipped in
  the site, including maplibre-gl, preact and the Workbox runtime, with their licence texts, linked from the About page and precached), and the size gate fails if
  it is missing. Not yet checked by a person against each package's own repository.
- Nunavut and Prince Edward Island are not covered (no NRWN package).

## 2026-10-25 — Core RailHUD browser implementation (not deployed)

Owner-authorized follow-up to M4: [CORE-RAILHUD.md](CORE-RAILHUD.md). Independently
implemented the approved map-first interface, automatic verified data startup alongside
one GPS watch, normal-match route selection, persistent map, follow/recenter, native
modal sheets and wake lock. Existing core calculation/matching and pipeline source files
are unchanged. No private reference source/data was imported.

Validation on the local branch:

- `npm run lint`, `npm run typecheck`, `npm run format:check`: pass.
- `npm run coverage`: 668 tests in 44 files pass; lines 99.58%, branches 94.81%,
  statements 99.50%, functions 100% under the repository's configured coverage scope.
- Core package and production frontend builds pass. This is a static app: no server build.
- Full browser suite: 231 tests pass across desktop, Pixel 7, iPhone 13 Chromium emulation and the WebKit core suite. Physical phone GPS and field endurance remain unverified.
- `.venv/bin/python -m pytest pipeline`: **397 passed, 6 skipped, 1 failed**;
  coverage 99.49%. The six real-source-gated tests were skipped without their raw inputs.
  HTTP-fixture tests must run where local port binding is allowed.
- Existing Python failure: `test_property_renaming_ids_does_not_change_membership`.
  Minimal generated anchors `(s metres, MP miles, tier)` are `(20, 0, tc)`,
  `(20, .01, tc)`, `(40, 0, posted)`. Reversing the ID ordering can produce a retained
  position at 30 m instead of 40 m. Both `pipeline/src` and `pipeline/tests` are unchanged
  from the base commit. The failure reproduced on a second full run. No property was
  disabled and no calibration semantics were changed to make this UI branch pass.
- Consequently the full-suite commit gate is **not satisfied**: no commit, push, release
  PR or deployment was performed. Resolve the pipeline defect separately before release.
- National dataset diagnostic: `nrwn-national-c400fd8d+cantre.0.1.0`, 1,252 chains,
  64,061 assets, 25 sampled fixes in Node 26 on this Mac. Verified load from local bytes
  1,384 ms including 788 ms network decode; display construction 114 ms; matching median
  6.98 ms / maximum 24.91 ms; visible-asset selection maximum 14.65 ms. These numbers
  exclude internet transfer, do not characterize phones, and are not accuracy evidence.

The WebKit test-provider timestamp unit correction is confined to tests. MapLibre marker
updates no longer depend on `isStyleLoaded()` while sources are updating. Safari pointer
clicks do not necessarily focus their buttons: sheets explicitly remember their opener
so Escape restores focus. Physical iPhone/Android GPS, enlarged system text, a sustained
15-minute device run and field accuracy remain pending. The production Pages site is unchanged.


## Pipeline ID-order repair and core RailHUD release preparation — 2026-10-26

The owner authorized resolving the full-suite blocker and preparing deployment for
phone testing. The failure was not removed or marked expected: IDs previously broke
ties between different mileages at the same position and tier. With postings
`(20 m, MP 0, tc)`, `(20 m, MP 0.01, tc)`, `(40 m, MP 0, posted)`, reversing names
could change collapse membership and move an interval endpoint from 40 m to 30 m.

Pipeline 0.1.1 sorts by position, tier, mileage and then ID. Collapsed representatives
use tier, mileage, position and then ID; equal-error outliers use position and mileage
before ID. These are canonical ordering rules, not a claim that lower mileage is more
accurate. Tier precedence, conflict thresholds and interpolation remain unchanged.
Three explicit regressions cover coincident postings across name/input permutations,
near-equal collapsed representative mileage and equal-error outlier ordering. The
original Hypothesis ID-renaming property remains active.

The pipeline version, synthetic golden files and browser fixtures were regenerated
together. Decoded synthetic snapshot/tile changes are version-only; manifests also
carry the corresponding new compressed sizes/hashes. Real Saskatchewan builds under
`PYTHONHASHSEED=0` and `12345` are byte-identical and pass the size budget.

A separate build of the prior committed 0.1.0 source against the same verified inputs
measured 8,041.703461 calibrated km; 0.1.1 measures 8,040.593118 km on the same
8,446.523479 chain km (95.207% to 95.194%). The 1.110343 km change is confined to
St. Brieux, with one additional unverified anchor rejected by the existing deviation
rule. Posted-only calibration changes from 7,708.982867 to 7,708.763762 km. Other
changed subdivision report fields reflect representative source provenance. These
are internal coverage metrics, not field accuracy evidence. Source records and
thresholds were not changed.

Validation: full Python suite with acquired Saskatchewan and TC sources: **407 passed,
zero skipped**, coverage 99.49%; Ruff lint/format and strict mypy pass. JavaScript
coverage: **668 passed**, plus typecheck, lint and formatting pass. Core package built
before the frontend. Full browser suite: **231 passed**, including WebKit core checks.
The production sub-path frontend build and size gate pass; regenerated browser
fixtures match the committed fixture tree. The release is ready for PR review.

Deployment remains manual through the existing GitHub Pages workflow. It rebuilds the
national data before the frontend, publishes a versioned snapshot alongside the app,
and verifies served hashes and sizes. No application server is required. This local
repair does not itself publish the new UI or data. Physical-phone location permission,
GPS and screen-awake behavior remain acceptance checks after an approved deployment.


Hosted verification follow-up: the first PR CI passed the pipeline and verification
jobs but Linux WebKit returned a blank map screenshot for the GPS-dot pixel assertion
(230/231 browser checks passed). Network trace requests all succeeded; the cause is
not established as an application regression. The identical assertion passes in
local macOS WebKit. CI now runs the 222 Chromium checks on Linux and the nine unchanged
WebKit checks on macOS, following Playwright's recommendation to use macOS for the
closest Safari behavior: https://playwright.dev/docs/next/browsers. No assertion,
threshold or test was removed, skipped or relaxed. Physical Safari testing remains
necessary; this change does not claim support for Linux WebKit rendering.


## Phone follow-up: centered HUD, nearest track, basemap default — 2026-10-26

The owner reported an off-center card and no milepost about two miles from Wilkie,
then requested basemap-on-by-default and authorized push/merge. The card lacked
horizontal auto margins once its 390 px cap applied. Those margins now center it.
The strict matching radius (max of 50 m and three times GPS accuracy) deliberately
has no candidates at that distance. A separate HUD projection now expands the
search, honors the route lock, labels the nearest track and distance, and uses
existing calibration only. The strict matching policy is unchanged. No source
coordinates supplied by the user were retained or used in fixtures.

Synthetic regression: a 3,218 m lateral offset from a line calibrated through
MP 4.44 returns that projection even with no coverage tiles. Tests also cover a
closer uncalibrated track, selected-route restriction, absent routes, empty geometry
and calibration gaps. Browser regressions verify centering at 320/390/430/844/1280 px,
a distant reading clearing on stale GPS, fresh default basemap loading and a saved
opt-out surviving reload. Existing privacy cases explicitly seed an off preference;
the fresh-default case does not. OpenFreeMap receives viewport tile requests as
explained in the existing disclosure; no exact GPS coordinate is put in a URL.

Validation: core then frontend production builds passed; `npm run coverage` passed
673 tests, the full Playwright suite passed 243 tests (including macOS WebKit), and
the pipeline suite with cached real source data passed 407 tests with 99.49% coverage.
Lint, type checking and formatting passed. Rendered desktop and phone screenshots
were inspected. Mocked location tests do not replace a physical-phone field check.

## Nearest usable mainline and explicit choice — 2026-10-26

The owner approved bypassing a closer spur/siding in the HUD to show the nearest
Main-class route whose closest projection has usable mileage. The chooser retains
uncalibrated mainlines with distance and unavailable labels, shows unverified
reference points, and preserves manual locks until Auto is chosen. Strict matching
remains diagnostic in Position details. No dataset or calibration policy changed.
The superseded nearest-track helper was replaced with the mainline selector.

Validation: core then frontend builds, lint, type checking and format checks passed.
Unit coverage passed 683 tests; full Playwright passed 251 tests across desktop,
Android/iPhone Chromium emulation and macOS WebKit. Pipeline tests with cached real
source data passed 407 tests (99.49% coverage). Synthetic regressions cover closer
spurs, unavailable-mileage alternatives, manual locks, Auto restoration, calibration
gaps, distance expansion, missing geometry and stale GPS. Phone-size HUD and chooser
screenshots were inspected. The supplied example was checked locally against the
hash-verified public snapshot `nrwn-national-c400fd8d+cantre.0.1.1`; its coordinates
and per-location results are not committed. Physical-phone GPS remains a field check.

## Follow-along and map exploration — 2026-10-26

The owner clarified two primary uses: a GPS-following mainline milepost counter and
free map exploration with asset information. Exploration now compacts the GPS HUD,
keeps its origin explicit, highlights a tapped asset and opens a non-modal information
panel. GPS processing and explicit mainline locks survive panning and inspection.
Follow me closes inspection and restores camera following while retaining zoom.
Keyboard arrows enter exploration; zoom alone does not. Asset touch targets are
ranked by screen distance rather than renderer order. No calculation/data changes.

The panel has a fixed header and a separate scrolling body. Chromium painted a blank
rectangle above the fixed overflow-auto panel over WebGL; separating the scrollable
body resolved it. A screenshot pixel regression catches that exposed-map defect.
Phone and desktop screenshots were inspected using synthetic fixtures.

Validation: 683 JavaScript tests with coverage; 407 pipeline tests with cached real
source inputs and no skips; 259 browser tests across desktop, Pixel/iPhone Chromium
layouts and macOS WebKit. Lint, typecheck and formatting pass. Core was built before
the production frontend. Browser checks include moving GPS while an asset stays
selected, preserving a mainline lock, pan/recenter, keyboard navigation and Escape.
Physical-device GPS and field accuracy remain unverified. This change is prepared
for review and has not been deployed.
