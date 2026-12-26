# Try CANTRE

[Open CANTRE](https://orgonag.github.io/cantre-research/) in your browser. It's free
and needs no account or installation. Use **Find subdivision or milepost** at the
top of the map to explore. Allow location if you want to follow your own position.

CANTRE needs iOS or Safari 16.4, Chrome or Edge 108, Firefox 121, or a later version.

## Explore without GPS

Tap **Find subdivision or milepost** and try any of these searches. The names,
numbers and coordinates below are invented examples of the input format.

- **Find a subdivision** by typing part of a name or railway. Check the operator and location
  if names repeat. Tap the result to frame the whole subdivision with an orange
  outline. **Map only** means there is mapped track but no calculated mileage.
- **Find a milepost** by entering a name and railway milepost together, such as `Valley 12.5`.
  Choose the subdivision if needed, check the matching locations and tap
  **Show on map**. Orange rings mark the results. If you already have a subdivision
  open, enter the milepost in **Optional MP** and tap **Go to MP**.
- **Find a point** by pasting decimal degrees in latitude, longitude order, such as
  `52.1, -106.2`. Include the minus sign for west. Check the nearby track
  information and tap **Show on map** to mark the point.

Several tracks can share a milepost. A gap means the data cannot support that
lookup. Choose **View subdivision** to explore the mapped track. If a company
filter hides part of the route, use **Layers → All companies**.

Pan or zoom, then tap a crossing or bridge for its source details. Close the panel
or tap another asset to keep exploring. Tap elsewhere to check a map point.
A missing marker does not establish that an asset is absent.

Searching moves the map and leaves your GPS route choice alone. The **×** on the
search result clears it. **Follow me** returns to a fresh GPS position.

## Use the GPS counter

1. Allow the site's location request if you want location-based readings.
2. The blue dot shows your device's fresh GPS fix. It can appear before the track
   data finishes loading. Once the tracks are ready, check the compact counter
   at the bottom of the map or on the left in a wide, short window.
   **Auto** starts with proximity.
   Direction of travel and recent movement can help distinguish nearby mainlines.
   A **Reference MP** can be a projection onto a farther line with mileage.
   Check the distance and any warning. Tap the warning to compare the routes or to
   see the details. **GPS live** describes the device fix.
3. Tap the route name. **Search subdivisions** accepts names and railways, including
   names typed without accents. **Browse all** shows mainline subdivisions even
   without GPS. Check the operator and location when names repeat.
4. Choose **Lock subdivision** to follow the nearest mapped section within that
   subdivision. **Lock section** keeps one nearby section fixed. Neither choice
   changes the GPS fix. If mileage runs out, the lock stays.
   Choose **Auto** to unlock.
5. Pan the map to explore. The compact counter continues to refer to GPS, while the
   map camera moves independently. **Follow me** restores camera following.
6. If GPS is blocked or stale, check the site's location permission and choose
   **Retry GPS**. Wait for a fresh fix before reading again. If the app says
   **Device clock looks wrong**, set the phone's date and time to automatic.

The nearest/selected-mainline reading is a geometric projection, including from
positions away from track. It does not identify the track you occupy. GPS accuracy
and distance from track are separate quantities. Missing or stale GPS makes the
current reading unavailable. **Position details** contains the stricter matcher
result and diagnostics. Reloading clears a route lock with a notice.

## Loading and offline use

CANTRE hosts a copy of the public rail network. The first visit loads about
14 MB of compressed rail data. The browser checks and reuses its saved copy on
later visits. GPS updates and searches never query the original data providers.
The main screen says when newer rail data is available. CANTRE downloads it only
after you tap **Update data** in **Menu → Data and sources**.

You can search and follow as soon as CANTRE verifies the tracks. Crossing and bridge details can
finish later. Both files must pass verification before CANTRE can save an
offline copy. If the app says **Not saved for offline use yet**, the details did
not load. It asks for them again by itself, or tap **Retry**. If newer rail data has
replaced this data in the meantime, only **Retry** gets it, and that is a full download.

**Not saved for offline use**, without "yet", means that the browser did not keep
the rail data or the app itself. The device may be low on space, or the browser may
block storage, as private windows often do. **Menu → Data and sources** says which
part is missing. To save the data again, tap **Save for offline use** there. The app
itself is tried again while it is open.

On an iPhone, use **Add to Home Screen** in Safari's share menu. Open CANTRE from there
once with a connection, so that it saves its own copy. Safari deletes what a website has
saved after seven days of Safari use without a visit to that site. An app on the Home
Screen has a count of its own, which starts again each time you open it.

If the map cannot load, tap **Retry**. The counter and the search work without it, and
milepost searches give text results with coordinates.

## Updating a cached copy

When the app says **A new version of the app is ready**, tap **Update**. The page
reloads, which clears a route lock.

If you see an older layout, open CANTRE online and let it finish loading. Close
all CANTRE tabs and installed app windows, wait a few seconds and reopen the
site to apply any pending update. Keep the saved rail data. Reopening starts
in **Auto**, so select your subdivision again if needed.

## Layers, sources and privacy

- **Layers** controls crossings, bridges and the background map, **Roads and places**.
- **Layers → Railway companies** filters the map to a reported operator and shows
  its colour legend. **All companies** restores the complete display. The GPS
  counter and selected mainline keep working independently of this map filter.
  Names are those reported by the source and may be historical. Multiple reported
  operators use a separate dashed mainline style; unknown operators stay grey.
- The background map comes from OpenFreeMap and is on by default. Tile requests reveal the
  displayed area and your internet address to its provider; following GPS can reveal your
  approximate location. Tap **Turn off roads and places** in **Layers** to stop those
  requests. A saved off choice is respected.
- GPS calculations happen on your device. CANTRE stores no GPS trace and has no
  analytics or telemetry. The same national rail-data files are downloaded by
  everyone, regardless of location.
- **Menu → Data and sources** shows the installed dataset and available updates.
  **Government data retrieved** is the day of the download, not the age of the records. An
  update can also be the same government data, recalculated after a correction in CANTRE.
  **Menu → About** gives the years in which the track records of each province were made
  or last revised. They lie between 2012 and 2017.
- An asset panel keeps published, Transport Canada and calculated mileposts
  separate. **Source record** exposes the source fields and record identity;
  missing information stays missing.
- The saved app and rail data work without a connection. The background map needs one,
  because CANTRE does not save it.

## Limits

The app and public-data processing have automated tests. Independent field accuracy,
physical-device endurance and a formal evaluation report remain unverified or
unfinished. Many source features are dated; the current snapshot excludes Nunavut
and Prince Edward Island. French text is a draft awaiting native review.

Use CANTRE for research and exploration. It is not for railway operations, safety
decisions or track access. Calculated mileposts are not surveyed positions.

[Source code](https://github.com/orgonag/cantre-research) ·
[Research record](RESEARCH.md) · [Data and licences](DATA-LICENSES.md)
