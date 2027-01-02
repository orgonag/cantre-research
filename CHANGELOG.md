# Changelog

What changed for people who use [CANTRE](https://orgonag.github.io/cantre-research/). There is
one entry for each deployment, newest first, dated in Saskatchewan time (UTC−6), with its pull
request, commit and rail data version. The [research log](docs/RESEARCH.md) holds the checks and
measurements, and [docs/RELEASING.md](docs/RELEASING.md) describes how a release is made.

## Unreleased

## 2027-01-02 (#26)

[Pull request 26](https://github.com/orgonag/cantre-research/pull/26) ·
[a37c7a9](https://github.com/orgonag/cantre-research/commit/a37c7a95d372bff93a4761b80f6db56cb3dc8c97) ·
[Release checks](docs/RESEARCH.md#subdivision-and-milepost-finder-2027-01-02) ·
data `nrwn-national-41cb5062+cantre.0.2.0`

The browser tab and shared link introduce the Subdivision & Milepost Finder
under the CANtre name. The preview now shows an illustrated railway and map pin.
The [README](README.md) explains where the railway data come from, how to
search without GPS and why some tracks have no milepost. The railway data
and mileage calculations are unchanged.

## 2026-12-26 (#25)

[Pull request 25](https://github.com/orgonag/cantre-research/pull/25) ·
[b2c6b60](https://github.com/orgonag/cantre-research/commit/b2c6b601c1024f91ef3329c300230befe1cac4cc) ·
[Release checks](docs/RESEARCH.md#national-milepost-update-2026-12-26) ·
data `nrwn-national-41cb5062+cantre.0.2.0`

Checked in desktop browsers with simulated GPS. Physical phone testing and
independent field validation remain open.

Mileposts and lines

- A milepost is no longer calculated where neighbouring reference points contradict each other. The
  app could show a wrong number there. About 300 of 42,500 km have no milepost of their own now. On
  **Auto** the counter then shows the nearest line that has one, and says so. With a locked route it
  shows a dash and **Milepost unavailable**. About 300 other km have a milepost for the first time.
- "Route uncertain" appears in far fewer places, because a siding no longer counts as the line of
  another railway. Most of these places now say "Multiple tracks fit" instead.
- The counter says when its milepost is for another line than yours, as in a yard away from the
  main line, and names the right line where it knows it, as at a crossing.
- Far from any track the app names the right line and distance, also in the far north.
- A track without a milepost says why. A discontinued line says that it is one.
- **About** says how old the track records of each province are (2012 to 2017). Until now only the
  day of the download was shown.

Offline use and updates

- One visit is enough to use the app and its map without a connection. The main screen now also
  says when the app itself could not be saved.
- The app says when newer rail data or a new version is ready. A first download that was cut off
  starts again when the connection returns.
- **Data and sources** says whether the browser has agreed to keep what is saved.
- A browser that is too old is told which version it needs, before the large download.

Map and GPS

- The map keeps its tracks and your position after the phone was used for something else, and
  changes with the phone's light or dark theme. If the map or its roads cannot load, the app says
  so, and **Retry** now also works in Safari. Parts of the roads that are missing after a dead spot
  come back by themselves. An error in the map no longer stops the counter.
- Zooming with two fingers or a double tap keeps following your position.
- **Retry GPS** also works in Safari after the location was refused, and a locked route stays locked.
  If the location is allowed again by then, the tap ends "Location off", also when no position comes
  or the phone's clock is wrong.
- When the phone's clock is wrong, or the position is outside Canada, the counter says so in place
  of waiting.
- On small phones, sideways and with large text, every warning, button and message stays in reach,
  and no digit of the milepost is cut off. On a phone held sideways the zoom buttons keep clear of
  the notch. A locked route shows a padlock where its words have no room.

Texts and accessibility

- A screen reader hears the milepost together with its warnings, and with large text it no longer
  pushes the search bar out of the window. The keyboard focus is no longer lost when a button
  disappears, and it can be seen in the dark theme and in high-contrast mode.
- In Safari on a Mac the list of railway companies is as high as the other buttons.
- The chosen units apply to every distance. Dates are written in words, and coordinates in the form
  that the search takes.
- A search also finds French railway names, and "Saint" for "St".
- The background map has one name everywhere: **Roads and places**.
- **About** shows the build of the app and has a link to report a problem.

## 2026-12-15 (#24)

Search from the top of the map by subdivision, railway, milepost or pasted coordinates, and see a
whole subdivision highlighted. The GPS counter stays in view while you browse.

[Pull request 24](https://github.com/orgonag/cantre-research/pull/24) ·
[a2a3585](https://github.com/orgonag/cantre-research/commit/a2a35854b5bd10c4cbad4dda8f4042983b3d0d8e) ·
data `nrwn-national-c400fd8d+cantre.0.1.1`

## 2026-12-12 (#22)

Find and lock a subdivision by name, even without GPS. Auto can use your direction of travel and
warns when the route is uncertain. Blocked GPS and failed downloads can be retried.

[Pull request 22](https://github.com/orgonag/cantre-research/pull/22) ·
[0338681](https://github.com/orgonag/cantre-research/commit/03386819eafb443a2c50b5936f1d61d4ee9447b2) ·
data `nrwn-national-c400fd8d+cantre.0.1.1`

## 2026-10-30 (#21)

Tracks, crossings and bridges are coloured by railway company. Layers has a company filter and a
colour legend. The filter changes only the map, not the GPS counter.

[Pull request 21](https://github.com/orgonag/cantre-research/pull/21) ·
[703fc90](https://github.com/orgonag/cantre-research/commit/703fc90d5596b80518bb07d0dde43d6b5b943d13) ·
data `nrwn-national-c400fd8d+cantre.0.1.1`

## 2026-10-30 (#20)

There is a [quick guide](docs/QUICK-START.md). The Escape key closes a crossing or bridge panel as
soon as it appears.

[Pull request 20](https://github.com/orgonag/cantre-research/pull/20) ·
[b8fa782](https://github.com/orgonag/cantre-research/commit/b8fa7826acd59c454308febac1c7e1d29feaa072) ·
data `nrwn-national-c400fd8d+cantre.0.1.1`

## 2026-10-26 (#19)

Follow your GPS position, or move the map freely and return with **Follow me**. A crossing or
bridge panel no longer blocks the map, and small markers are easier to tap.

[Pull request 19](https://github.com/orgonag/cantre-research/pull/19) ·
[1cf25c1](https://github.com/orgonag/cantre-research/commit/1cf25c10d8f8000443a2768b496f3248edc6817b) ·
data `nrwn-national-c400fd8d+cantre.0.1.1`

## 2026-10-26 (#18)

Auto picks the nearest main line that has mileage. A closer spur or siding no longer hides it. Tap
the subdivision name to compare nearby main lines and lock one.

[Pull request 18](https://github.com/orgonag/cantre-research/pull/18) ·
[ac34a55](https://github.com/orgonag/cantre-research/commit/ac34a5510c97b6c5241be4a610bd9a391f1a5bec) ·
data `nrwn-national-c400fd8d+cantre.0.1.1`

## 2026-10-26 (#17)

Crossing and bridge details use plain labels. Published, Transport Canada, unverified and
calculated mileposts are shown separately.

[Pull request 17](https://github.com/orgonag/cantre-research/pull/17) ·
[9bb1183](https://github.com/orgonag/cantre-research/commit/9bb11833e388a9a0dd20ada3489e1ab0fb6fcffe) ·
data `nrwn-national-c400fd8d+cantre.0.1.1`

## 2026-10-25 (#16)

Tapping a crossing or bridge opens that one, not the whole list.

[Pull request 16](https://github.com/orgonag/cantre-research/pull/16) ·
[86289a7](https://github.com/orgonag/cantre-research/commit/86289a758f24bf1d920970ef7c5be13aa8051ca3) ·
data `nrwn-national-c400fd8d+cantre.0.1.1`

## 2026-10-25 (#15)

Away from track, the counter shows the nearest track and how far away it is. The map shows roads
and places by default, and a saved off choice is kept.

[Pull request 15](https://github.com/orgonag/cantre-research/pull/15) ·
[f57e619](https://github.com/orgonag/cantre-research/commit/f57e61915cca6efc2944aaf30f8f9eba598d189a) ·
data `nrwn-national-c400fd8d+cantre.0.1.1`

## 2026-10-25 (#14)

A full-screen map with a floating milepost counter that starts by itself. You can lock a route and
keep the screen on. The rail data were rebuilt after a fix to the milepost calculation.

[Pull request 14](https://github.com/orgonag/cantre-research/pull/14) ·
[68c6385](https://github.com/orgonag/cantre-research/commit/68c638588b906fd6c2ef745c42b2c041be23984a) ·
data `nrwn-national-c400fd8d+cantre.0.1.1`

## 2026-10-25 (#11)

First public release: one data download for the eleven provinces and territories with a National
Railway Network package, a route chooser, offline use, English and draft French.

[Pull request 11](https://github.com/orgonag/cantre-research/pull/11) ·
[f269c31](https://github.com/orgonag/cantre-research/commit/f269c318e01448cbede5eb40492fa8a8ac04ab86) ·
data `nrwn-national-c400fd8d+cantre.0.1.0`
