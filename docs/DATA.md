# Data rights and reproducibility

## Public pilot source

NRCan National Railway Network, GeoBase Series. Catalogue:
https://open.canada.ca/data/en/dataset/ac26807e-a1e8-49fa-87bf-451175a859b8

Raw source:
https://ftp.maps.canada.ca/pub/nrcan_rncan/vector/geobase_nrwn_rfn/sk/nrwn_rfn_sk_gml_en.zip

Licence:
https://open.canada.ca/en/open-government-licence-canada

Contains information licensed under the Open Government Licence – Canada.
Confirm licence applicability and exclusions for each new resource; this licence
does not clear private reference material or unrelated third-party data. CANTRE's own
code is [MIT-licensed](../LICENSE); the data stay under each source's licence.

## Preserved local snapshot (not committed)

Retrieved 2026-10-16 (date precision; exact retrieval time was not recorded).
ZIP SHA-256: `2c8fda4dba44686c46f94a58f392f6da24bd9cff782610e8bfd4fe21ab0c7d48`.
Original 3,693,881 bytes; expanded members total 75,761,891 bytes:

- `NRWN_SK_2_0_eng.gml`: 75,580,599 bytes.
- `NRWN_SK_2_0_eng.xsd`: 43,707 bytes.
- `RFN_SK_2.0_20161006-135018.xml`: 137,585 bytes.

Names evidence package version 2.0; package date, server modification, catalogue
update and feature observation/revision dates must remain distinct. Source CRS is
LL-83, NAD83 geographic, coordinate pairs read as longitude/latitude. No datum
transformation was applied in the pilot.

## Reproduction recipe and boundary

The completed local harness used Python 3.14.7 to read ZIP/GML with standard-library
XML parsing, retain scalar properties and coordinate parts, and select unique records
whose first or second subdivision name is SUTHERLAND. Stable subdivision and track
IDs then disambiguated selection and joins. It used eight Posted numeric crossing
anchors within 25 m of the selected track, rejected unknown qualifiers and clipped
between brackets. Node 26.8.1 ran the local calculation with Float32 geometry and
anchor MPs. Nine synthetic interior samples per interval produced 63 samples.

This is a methodological recipe, not a runnable repository command. The private
reference implementation and inputs are intentionally absent. Public normalization
can be reimplemented independently; exact original-vs-public numbers cannot be
reproduced from this repository alone. Ask the owner for permitted aggregate evidence
or independent validation rather than importing the private baseline.

## New ingestion requirements

Store immutable original bytes outside git, separated from processed outputs. Each
manifest must include publisher, source/catalogue/licence URLs, retrieved UTC time,
version evidence, file and archive-member sizes/checksums, source CRS/axis order,
transform code version/options, datum steps, output checksums and attribution.
Keep unknown dates and accuracy unknown; do not substitute retrieval time.

Validate schema, unique IDs, joins, missing units, qualifiers, multipart geometry,
track connectivity, geometry density and mileage discontinuities. Preserve IDs and
rejection reasons. Demonstrate deterministic bounded-corridor regeneration before
scaling. The [v1 spec](superpowers/specs/2026-10-23-cantre-v1-design.md) has since
authorized the national download and build (milestone M4). Uploading private data is
still not authorized.

## Future coverage

The 2026-10-16 national directory inventory counted eleven English SHP ZIPs totalling
29,643,408 bytes using headers only; no PEI/Nunavut package appeared in that listing.
It is an NRWN inventory, not every Canadian government railway dataset. It establishes
neither completeness nor every yard track, tie, ballast asset or LRT route. US sources
must be evaluated separately for reuse rights, geometry, calibration and freshness.

## Additional bounded study and storage decisions

The October 19 comparison added bounded NARN GeoJSON and OSM XML extracts locally,
not national downloads. OSM retrieval was independent of TrackPilot. RAC geometry
was not extracted because reuse rights remain unresolved. See SOURCE-COMPARISON.md.
Raw snapshots, licence terms, hashes, retrieval timestamps and feature/source vintage
must stay distinct and preserved. The app downloads one national snapshot from GitHub
Pages, which [replaced](../README.md#hosting-and-storage) the regional delivery proposed
in IMPLEMENTATION.md. The original shapefiles are not served.
Preserve full calculation geometry separately from simplified display tiles. Optional
additional layer audits are in LAYERS.md; schema presence is not coverage evidence.

## SK SHP package (pipeline source)

The M2 pipeline reads the English shapefile package, not the GML snapshot above. Provenance is
recorded by `python -m cantre_pipeline acquire --source sk --record` in
`pipeline/sources/sk.json`; verify mode (`acquire --source sk`) re-checks the bytes against it.
Set up Python first, on macOS, Linux or Windows, as in the
[pipeline README](../pipeline/README.md#run-it).

- URL: https://ftp.maps.canada.ca/pub/nrcan_rncan/vector/geobase_nrwn_rfn/sk/nrwn_rfn_sk_shp_en.zip
- Retrieved 2026-10-24T17:39:19Z. 3,239,574 bytes. `Last-Modified: Thu, 25 Jul 2019 00:03:12 GMT`.
- ZIP SHA-256: `f25a91d230619b9f73093955c69f02e9ed7f93e425214c940e328c359f1a796a`
  (the value inspected when M2 was planned; NRCan had not republished).
- 43 members: `NRWN_SK_2_0_{CROSSING,JUNCTION,MARKERPOST,STATION,STRUCTURE_0,STRUCTURE_1,TRACK}`
  each as `.dbf .prj .sbn .sbx .shp .shx`, plus the metadata `RFN_SK_2.0_20161006-135018.xml`.
  Per-member sizes and SHA-256 values are in `sk.json`. Package version 2.0 comes from the member
  names.
- CRS: the TRACK `.prj` text is stored verbatim in `sk.json` (`GCS_North_American_1983_CSRS98`,
  GRS 1980). Coordinates are read as x = longitude, y = latitude, with no datum transformation.
- Licence: Open Government Licence - Canada. Raw bytes are cached under `.cache/raw/`
  (override `CANTRE_RAW_DIR`) and never committed; the cache is re-hashed before every use.
- Windows note: the extracted tree is `<cache>/<sha256>/<member>`, about 100 characters of path
  below the cache directory. Keep the cache directory short (for example set `CANTRE_RAW_DIR`),
  or enable long paths, if the repository sits deep in the file system.

## `GEOACCURA`

`GEOACCURA` is the shapefile name of the NRWN geometry attribute `geometryPlanimetricAccuracy`.
It is one number per feature, and its meaning is verified from NRCan's NRWN documentation, found in
the `doc/` directory beside the packages
(https://ftp.maps.canada.ca/pub/nrcan_rncan/vector/geobase_nrwn_rfn/doc/). All four documents
are Edition 1.0, 2012-11-07, served with `Last-Modified: Thu, 25 Jul 2019 00:03:10 GMT`, and
were retrieved 2026-10-24:

| Document | Title in the PDF | SHA-256 | What it establishes |
|---|---|---|---|
| `GeoBase_nrwn_en_Distribution_Formats.pdf` | GeoBase - Product Distribution Formats, Edition 1.0 | `a5ab02394e9b8f490fa6e27c35b2b870b97aba5a7e080f4c582ebcf0f8014744` | Field table: `geometryPlanimetricAccuracy` is `GEOACCURA`, `NUMBER(3)`, in shapefile, GML and KML. |
| `GeoBase_nrwn_en_Catalogue.pdf` | GeoBase - Feature Catalogue, Edition 1.0 | `68ef8439c2fd936d75e448e384dda59d9296ad7b4e39a70d11f15a25fdb84002` | `GeometryObjectMD.planimetricAccuracy`, an Integer attribute that the catalogue defines as expressed "in meters as a circular map accuracy standard" (CMAS). |
| `GeoBase_nrwn_en_Specifications.pdf` | GeoBase - Data Product Specifications, Edition 1.0 | `1b665ffab8d84e42197586b70df2e80c85d9fc1e923f52b84628803706c568b1` | Section 6.3.1, absolute external positional accuracy: given per feature, in CMAS; the product aim is 10 m or better. |
| `GeoBase_nrwn_en_Release_Notes.pdf` | (release notes, 2017-09-12) | `870f4d8509e75a0b3f3fcb4bdadac9c3c563b8d5ebc5dc9f6530a2873eb16b8c` | Read for edition context only; says nothing about accuracy. |

- Unit: metres, horizontal (planimetric).
- Statistic: CMAS, the 90 % circular error. The specification defines the standard circular error
  as `c = 0.7071 (x² + y²)^½` with `x`, `y` the standard deviations on each axis, and
  `CMAS = 2.1460 c`.
- The package metadata XML (`RFN_SK_2.0_20161006-135018.xml`) repeats this definition, and its
  minimum and maximum accuracy elements describe the horizontal positional accuracy of the source
  dataset in metres. For federal source data it states a generally 30 m or better CMAS, which is a
  statement about source data and is looser than the 10 m product aim.
- Method and limits: the specification says the evaluation method is set by the data provider,
  and that no systematic validation of accuracy is performed during maintenance. The value is
  therefore the producer's stated accuracy, not a measured one.
- Edition gap: the documents are Edition 1.0 (2012); the data is package version 2.0 (2016
  metadata, 2019 server date). The attribute definition is taken to be unchanged. This is an
  inference; the top level of `doc/` lists only Edition 1.0 files (its `Publication/` and
  `archive/` subdirectories were not opened).
- SK values counted 2026-10-24 with pyshp: `10` on all 7,084 TRACK and 5,163 JUNCTION records,
  and `-1` on every record of the other five layers (7,660 CROSSING, 2,430 MARKERPOST, 256
  STATION, 4 STRUCTURE_0, 451 STRUCTURE_1). The catalogue uses `-1` as its unknown code for coded attributes; it does not
  define `-1` for `planimetricAccuracy`, so `-1` is read as unknown by that convention.
- How v1 uses it: the data carry the value (`geoAccuracyM`, a CMAS in metres), but the app does
  not show it. It is the producer's stated accuracy, never a confidence interval and never combined
  into an uncertainty (spec §6e).

## Record dates

Each NRWN record says when its geometry and its attributes were created and when they were last
revised. The distribution formats document [listed above](#geoaccura) gives the names of the four
fields in the shapefiles. The feature catalogue defines the dates (`CI_Date` and
`CI_DateTypeCode`): the creation date is when the record came into existence, and the revision date
is when it was last examined and improved or amended.

| Shapefile field | Name in the document |
|---|---|
| `GEOCREDATE` | `geometryCreationDate` |
| `GEOREVDATE` | `geometryRevisionDate` |
| `ATTCREDATE` | `attributeCreationDate` |
| `ATTREVDATE` | `attributeRevisionDate` |

- They date the record. They do not say when the track was built or last surveyed.
- Form, counted 2026-12-25 on every TRACK record of the 11 packages: the documents ask for
  `YYYYMMDD`. The 1.0 packages follow that for the creation dates and leave the revision dates
  blank. In the 2.0 packages most creation dates are `YYYYMM` or `YYYY`, and every revision date is
  the year only. No value was damaged.
- How the pipeline uses them: for each province, `trackRecordYears` in the manifest is the oldest
  and the newest year in the four fields of all its TRACK records. In a 2.0 package the newest year
  is the revision year of every record, whenever the record was created.
- A value that is blank, `-1`, `None` or damaged does not count, and it is not repaired. A year
  before 1979, where the time span of the product begins (specifications, section 2.4.4), or after
  the download does not count either. When no value is left, the province has no
  `trackRecordYears`.

## TC Grade Crossings Inventory (pipeline source)

Transport Canada’s Grade Crossings Inventory helps check posted mileage and can supply a
reference where the National Railway Network (NRWN) has no usable posted value. The
[source record](../pipeline/sources/tc-gci.json) identifies the exact CSV used.

- URL: https://open.canada.ca/data/dataset/d0f54727-6c0b-4e5a-aa04-ea1463cf9f4c/resource/a53fda5b-134f-449d-a639-9b896065fc21/download/en-grade-crossing-inventory-2023-update.csv
- Catalogue: https://open.canada.ca/data/en/dataset/d0f54727-6c0b-4e5a-aa04-ea1463cf9f4c
- Publisher: Transport Canada. Licence: Open Government Licence - Canada. Version: 2023 update
  (from the file name).
- Retrieved 2026-10-24T17:40:20Z. 4,000,479 bytes. `Last-Modified: Wed, 09 Oct 2024 15:29:18 GMT`.
- SHA-256: `5ab3f3b75b20b186800cee244a482a65451ea1c7841fb136c827f69058708a41`
  (matches the value inspected at planning time). UTF-8 with a BOM; kind `file`, so it is hashed
  and copied, not extracted.

The [CSV reader](../pipeline/src/cantre_pipeline/reader.py) checks for nine column
headings. It reads `TC Number`, `Province`, `Mile`, `Subdivision`, `Spur Mile Point`,
`Spur Name` and `Railway Company`. It checks that `Latitude` and `Longitude` are
present in the header. Their values play no role in matching or calculating a
position. Track geometry comes from NRWN.

The [national build](../pipeline/src/cantre_pipeline/build.py) processes the
inventory separately for each province or territory. The
[crossing rules](../pipeline/src/cantre_pipeline/anchors.py) work as follows.

1. Match a unique `TC Number` to the NRWN crossing’s `TCID` in the same province
   or territory. Ignore missing identifiers, the `-1` sentinel and repeated numbers.
2. Require the normalized subdivision names to agree and `Mile` to be a finite,
   non-negative number. Exclude spur crossings, where `Spur Mile Point` contains
   a value other than a dash or a blank.
3. If both sources supply usable mileage, retain the posted NRWN value only
   when the two agree within the [configured tolerance](../pipeline/README.md#configuration).
   Otherwise exclude the conflicting pair from calibration (`SOURCE_DISAGREEMENT`).
4. If the inventory cannot be matched, an otherwise usable NRWN posting can still
   qualify. If the NRWN posting is unusable, a matching inventory value can
   qualify in the separate `tc` tier. Both must still pass the applicable track
   and calibration checks.

The [audit reasons](../pipeline/README.md#audit-reasons) distinguish an unavailable
cross-check from a conflict and record the reasons for rejected values.
