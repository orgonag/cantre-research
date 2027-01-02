# Sutherland pilot and comparison results

October 2026 · [Back to CANtre](../README.md)

## Historical pilot calculation method

The October 16 pilot used an older reference calculation. The current
[calculation core](../packages/core/README.md#method) uses a GRS80 segment-local
tangent plane. See the [research log](RESEARCH.md) for the evidence behind the current release.

The pilot treated each track as a sequence of straight segments. For each segment,
it scaled longitude by the cosine of the local latitude, projected the position onto
the segment and kept the projection between its endpoints. It compared haversine
distances to find the nearest projection. To get the distance along the track, it
summed the lengths of the preceding segments and the part of the last segment up to
the projection.

With calibrated endpoints A and B, the pilot used this formula.

`MP = MP_A + (distance_along_A_to_projection / distance_along_A_to_B) * (MP_B - MP_A)`

For example, a mapped path of 1,600 metres from MP 100 to MP 101 gives MP 100.25
at 400 metres along the path. The same formula works when mileposts decrease.

The calculation follows mapped bends. Sparse vertices can cut across a real curve,
and no circular arc or spline fills in missing geometry. Spherical distances,
local projection and Float32 coordinates also limit the calculation.

The completed local pilot projected qualified crossing anchors onto a preselected
public track, sorted them along the geometry, bracketed each sample, retained the
vertices between anchors and reused the original numerical interpolation locally.
It rejected duplicate-position and nonmonotonic anchors and did not extrapolate
outside the outer anchors. Missing milepost evidence remained missing.

## Local Sutherland pilot

The October 16, 2026 comparison near Saskatoon used eight public crossings
marked **Posted** as anchors. They span **MP 109.88–112.52**. The largest gap
between neighbours is **0.93 mile**. Five crossings had numbers but an Unknown
qualifier. The pilot excluded those, all ten Sutherland marker records on the
Norco spur and a similarly named Tisdale candidate with a different subdivision ID.

The selected main track has 18 crossing records, three bridge line records and an
excluded culvert. Repeated or missing group IDs prevent a reliable count of physical
assets. Fifteen crossings fall between the outer anchors. Three remain unscored.
The bridges lack usable source mileposts, so their vertices served only as sample points.

| Samples | Scored / total | Mean absolute disagreement (m) | Maximum (m) |
| --- | ---: | ---: | ---: |
| Crossing locations | 15 / 18 | 61.20 | 153.08 |
| Bridge vertices | 9 / 9 | 58.62 | 83.92 |
| Synthetic locations | 63 / 63 | **57.91** | **145.56** |

The table compares mileposts calculated from public references with the original
calculation. Differences were converted using 1,609.344 metres per mile.
**The comparison measures disagreement between calculations. It cannot establish
survey accuracy or GPS error.** Every scored public estimate fell below the
corresponding reference value.

The 63 synthetic points were generated along public geometry, nine inside each
anchor interval. Six checks that each left out one interior anchor gave 15.61 m
mean absolute disagreement and 26.44 m maximum disagreement. These checks measure
internal consistency. The local test harness passed three parsing and eight
calculation tests. The harness and its private fixtures remain outside this repository.

## Controlled geometry comparison — observed results

A later study kept the same eight NRCan anchors, 63 sample positions and calculation.
Substituting NARN geometry changed the estimates by 0.0036 m on average in absolute
terms, with a maximum of 0.0211 m. For OSM the corresponding differences were
0.1274 m and 0.5736 m. The mean disagreements with the private reference remained
57.91 m and 57.88 m respectively.

NRCan and NARN have nearly identical geometry here. OSM differs slightly, but its
MPs borrowed the same NRCan anchors and are not independently sourced mileposts.
No independent field accuracy was established. RAC is a qualitative reference until
export/reuse rights are verified. See [methods, evidence and limitations](SOURCE-COMPARISON.md).

## Route choice and user control

Parallel tracks, diamonds and nearby Class I railways can all leave several plausible
routes. Even a single candidate can be misleading if the dataset is incomplete.
The pilot did not test automatic selection. In the current app, users can compare
routes and lock a section or subdivision. A lock constrains the candidates but
cannot improve GPS precision. See the [selection contract](CORE-RAILHUD.md#live-selection-and-recovery)
for the rules on warnings, stale fixes and conflicting evidence.

## What remains unresolved

The cause of the discrepancy remains unknown. Both calculations used the same
interpolation function with different geometry and calibration inputs. No experiment
isolated curvature, datum, anchors or track choice as the cause.

The public pilot used one preselected track. The private comparison started without
a heading or a previous track. It used a linear search for candidates within a
bounding box. Exact ties might have resolved in a different order from the original
spatial index. The comparison omitted GPS and interface history and display extrapolation.

Selected public feature revisions were historical (2015). The track accuracy field
contains `10`. The [later check of the definition](DATA.md#geoaccura) identifies this as a
producer-stated figure in metres. The pilot did not measure positional accuracy.
Asset and marker accuracy was unknown. The comparison used LL-83 (NAD83 geographic)
alongside reference coordinates without a datum transformation. Source-derived offsets below
0.24 m do not prove survey quality. Neither whole-network coverage nor current track
status is established.

The requested **1% tolerance has no agreed denominator or near-zero rule**. Do not
measure it against the absolute milepost label. Agree an absolute chainage tolerance,
a meaningful interval denominator, reporting percentiles, source quality and field
validation method before any pass/fail accuracy claim.

## Sources and early proposals

The [pilot source record](DATA.md#public-pilot-source) documents the Saskatchewan
GML archive, its licence and checksums. The national app uses different
[shapefile packages and a Transport Canada inventory](DATA-LICENSES.md).
The [earlier README](https://github.com/orgonag/cantre-research/blob/b2c6b601c1024f91ef3329c300230befe1cac4cc/README.md#historical-stack-observations-and-proposal)
preserves the original stack observations, proposed hosting arrangements and file inventory.

[Contains information licensed under the Open Government Licence – Canada.](https://open.canada.ca/en/open-government-licence-canada)
