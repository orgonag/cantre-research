# Subdivision & Milepost Finder | CANtre

**[Open CANtre](https://orgonag.github.io/cantre-research/)** · [Quick guide](docs/QUICK-START.md) · [Data sources](#where-the-data-come-from) · [Français](#en-français)

A railway report gives you a subdivision and a milepost (MP). Where is that on a map?

CANtre lets you find a Canadian railway subdivision by name, see its route
and find the estimated location of a milepost. You can also paste coordinates,
inspect crossings and bridges, or use your phone’s GPS to estimate the milepost
on a nearby or selected mainline.

CANtre (Canada Track Rail Estimation) is a free, open-source research tool by
Orgo Nag. It runs in your browser without an account or installation. **Use it for research and exploration only.**
It cannot tell you which track you occupy. Do not use it for railway operations
or safety decisions. It gives no authority to enter railway property.

## Try it without GPS

1. [Open the map](https://orgonag.github.io/cantre-research/) and wait for the tracks to load.
   You can decline the location request. **Location off** still lets you search.
2. Choose **Find subdivision or milepost**. Enter the name and number in the search
   hint, then choose **Show on map**. An orange ring marks the estimate.
3. Open **Menu** (the three lines beside search) → **Visible assets** and expand
   a crossing. Compare **Published milepost** with **Calculated milepost** when
   both are available. Open **Source record** to see the underlying data.

To explore a whole subdivision, enter just its name. Check the railway and location
if the name appears more than once. **Map only** means you can see the track but
there is no mileage available for that subdivision.

## Where the data come from

- **Natural Resources Canada** publishes the [National Railway Network (NRWN), GeoBase Series](https://open.canada.ca/data/en/dataset/ac26807e-a1e8-49fa-87bf-451175a859b8).
  Its shapefiles supply track geometry, subdivision and operator names, crossings,
  bridges, stations, marker posts and published mileage.
- **Transport Canada** publishes the [Grade Crossings Inventory](https://open.canada.ca/data/en/dataset/d0f54727-6c0b-4e5a-aa04-ea1463cf9f4c).
  CANtre uses the **2023 CSV update** to cross-check NRWN mileages. Where NRWN has
  no usable posted value, a [matching crossing record](docs/DATA.md#tc-grade-crossings-inventory-pipeline-source)
  can supply a mileage reference.
- **[OpenFreeMap](https://openfreemap.org/)** provides the optional roads and places
  background using [© OpenMapTiles](https://www.openmaptiles.org/) and data from
  [© OpenStreetMap contributors](https://www.openstreetmap.org/copyright).
  This layer plays no part in calculating mileposts.

[Contains information licensed under the Open Government Licence – Canada.](https://open.canada.ca/en/open-government-licence-canada)

**Coverage and age.** The [December 26, 2026 release](CHANGELOG.md#2026-12-26-25)
uses files retrieved October 24–25, 2026, covering nine provinces and two territories.
Prince Edward Island and Nunavut are absent. The NRWN track records date from
2012 to 2017. Routes, names and operators may have changed since then.

See the [source URLs and checksums](pipeline/sources/), [licences and record years](docs/DATA-LICENSES.md)
and [live dataset manifest](https://orgonag.github.io/cantre-research/data/manifest.json).
**Menu → Data and sources** shows the version on your device, which can differ from the live version.

## How to read a milepost

A subdivision is a named section of railway with its own mileage. CANtre follows
the bends of the mapped track between reference points. In the example below,
the point nearest the GPS fix is halfway along the track from MP 12 to MP 13.
That gives an estimated MP of 12.5. The dashed line shows how far the fix is
from the track.

![A GPS fix projects onto a curve at MP 12.5, halfway along the track between two reference points.](docs/milepost-example.svg)

- **Gaps and overlaps.** CANtre leaves gaps where the evidence is missing or
  contradictory. If several locations fit, it shows the alternatives. A warning
  identifies estimates that rely on unverified reference points.
- **GPS counter.** With a fresh fix, **Auto** can use proximity, direction and
  recent movement. If the closest line lacks mileage, the counter can show a
  reference on a more distant mainline. Check the line, distance and warnings.
  Lock a subdivision or section to keep your choice. **Auto** releases the lock.
- **Position details** shows a separate, stricter assessment of which tracks
  fit the GPS fix. Neither the distance to the line nor the phone’s accuracy
  reading tells you how accurate the milepost is.

CANtre’s estimates have yet to be checked against independent field measurements.
The [research log](docs/RESEARCH.md) covers browser tests with simulated GPS.
Testing on physical phones, the formal evaluation and the methods paper remain open.

## Hosting and storage

GitHub Pages serves the same national rail files to everyone (about 14 MB on the
first visit). Search and GPS calculations run on your device. CANtre saves no
GPS trace and uses no analytics. If your browser saves the app and the verified
rail files, you can [use them offline](docs/QUICK-START.md#loading-and-offline-use).

**Roads and places** is on by default and needs a connection. OpenFreeMap receives
your IP address and requests for the area on screen. When following GPS this can
reveal your approximate location. Choose **Layers → Turn off roads and places**
to stop those requests. The railway map remains available.

## En français

[Ouvrez CANtre](https://orgonag.github.io/cantre-research/) pour rechercher une
subdivision ferroviaire au Canada, situer un point milliaire (PM) ou consulter
les données d’un passage à niveau ou d’un pont. La recherche fonctionne sans GPS.
Pour changer de langue, choisissez **Menu → Settings → Français**. La traduction
française reste à réviser.

Les estimations reposent sur les données de Ressources naturelles Canada et de
Transports Canada. Les données sur les voies datent de 2012 à 2017. Le Nunavut
et l’Île-du-Prince-Édouard ne figurent pas dans cette version. Usage réservé à
la recherche. Ne pas utiliser pour l’exploitation ferroviaire, la sécurité ou
l’accès aux voies.

Le fond de carte **Routes et lieux** est activé par défaut. OpenFreeMap reçoit
votre adresse IP et la zone affichée. Vous pouvez désactiver ce fond de carte
dans **Couches**.

[Contient de l'information visée par la Licence du gouvernement ouvert – Canada.](https://ouvert.canada.ca/fr/licence-du-gouvernement-ouvert-canada)

## Research and contributions

- [Report a problem](https://github.com/orgonag/cantre-research/issues/new?template=problem.yml) with a public source if available. Leave out GPS traces, private addresses and employer data. Follow the [security policy](SECURITY.md) for privacy or security issues.
- [Cite CANtre](CITATION.cff). For reproducibility, include the app build from **About** and the dataset version from **Data and sources**. The [MIT licence](LICENSE) covers the code. Each dataset retains its own licence.
- [Calculation method](packages/core/README.md#method) · [Data pipeline](pipeline/README.md) · [Browser data client](packages/data-client/README.md) · [Map and GPS behaviour](docs/CORE-RAILHUD.md)
- [Historical pilot](docs/PILOT.md) · [Source comparison](docs/SOURCE-COMPARISON.md) · [Research decisions](docs/RESEARCH.md#decision-register) · [Changelog](CHANGELOG.md)
- [Design specification](docs/superpowers/specs/2026-10-23-cantre-v1-design.md) · [Acceptance tests](docs/ACCEPTANCE.md) · [Projection tutorial](docs/PROJECTION.md)
- [Contributing](CONTRIBUTING.md) · [Code of conduct](CODE_OF_CONDUCT.md) · [Release guide](docs/RELEASING.md)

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

The [GitHub Pages workflow](.github/workflows/deploy.yml) publishes a static site.
The host must serve the `.gz` data files unchanged, without a `Content-Encoding: gzip`
header. See the [maintenance notes](docs/CORE-RAILHUD.md#maintenance-gotchas).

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

On Linux, CI runs the Chromium profiles because WebKit rendered a blank map. Use
`npm run -w app e2e -- --project=desktop --project=pixel7 --project=iphone13`.

To test one profile under the same path as the public site, run the following commands.

```sh
npm run -w app build -- --base /cantre-research/
CANTRE_E2E_BASE=/cantre-research/ npm run -w app e2e -- --project=pixel7
```

The pipeline has [its own Python set-up](pipeline/README.md#run-it) and
[checks](pipeline/README.md#development).
