# Coverage report: SK

Dataset version: `nrwn-2.0+cantre.0.2.0`

Source `sk` SHA-256: `0000000000000000000000000000000000000000000000000000000000000000`
Source `tc-gci` SHA-256: `1111111111111111111111111111111111111111111111111111111111111111`

**Internal coverage, not surveyed accuracy.** A calibrated interval means published mileposts bracket the position; it does not mean the interpolated value was compared with a survey.

| Subdivision | Operators | Chain km | Calibrated km | Calibrated % | Posted-only km | Anchors posted / tc / unverified | Rejected |
|---|---|---:|---:|---:|---:|---|---:|
| Alpha | Canadian National | 13.705 | 13.225 | 96.500 | 13.020 | 4 / 1 / 2 | 13 |
| Beta | Canadian National | 8.168 | 6.126 | 75.000 | 6.126 | 5 / 0 / 0 | 0 |
| Delta | Canadian National | 5.396 | 4.047 | 75.000 | 4.047 | 4 / 0 / 0 | 0 |
| Epsilon | Canadian National | 12.278 | 5.371 | 43.745 | 5.371 | 4 / 0 / 0 | 0 |
| Eta | Canadian National | 8.442 | 0.000 | 0.000 | 0.000 | 1 / 0 / 0 | 0 |
| Gamma | Canadian National | 6.776 | 6.098 | 90.000 | 6.098 | 3 / 0 / 0 | 0 |
| Iota | Canadian National | 6.589 | 5.930 | 90.000 | 0.000 | 1 / 1 / 0 | 0 |
| Kappa | Canadian National | 5.902 | 2.951 | 50.000 | 2.951 | 2 / 0 / 1 | 1 |
| Lambda | Canadian National | 5.873 | 3.916 | 66.667 | 5.221 | 2 / 1 / 0 | 0 |
| Theta A | Canadian National | 3.310 | 2.648 | 80.000 | 2.648 | 2 / 0 / 0 | 0 |
| Theta B | Canadian National | 3.310 | 2.648 | 80.000 | 2.648 | 2 / 0 / 0 | 0 |
| Zeta | Canadian National | 13.365 | 9.356 | 70.000 | 9.356 | 4 / 0 / 0 | 0 |
| **Total** | Canadian National | 93.114 | 62.315 | 66.924 | 57.485 | 34 / 3 / 3 | 15 |

Chain cycles: 1. Subdivisions with 0 % calibration: 1.

## Audit lines by reason

| Reason | Rejected | Info |
|---|---:|---:|
| ANCHOR_CONFLICT | 2 | 0 |
| ANCHOR_MERGED | 0 | 2 |
| ANCHOR_OUTLIER | 2 | 0 |
| ASSET_UNPOSITIONED | 0 | 3 |
| CHAIN_CYCLE | 0 | 1 |
| MILEAGE_SENTINEL | 3 | 0 |
| NOT_CHAINED_CLASS | 0 | 1 |
| NOT_POSTED | 1 | 0 |
| POSTED_SENTINEL | 1 | 0 |
| RESIDUAL_TOO_LARGE | 1 | 0 |
| SOURCE_DISAGREEMENT | 1 | 0 |
| SUBDIVISION_MISMATCH | 1 | 0 |
| TC_DUPLICATE_NUMBER | 0 | 1 |
| TC_NO_ROW | 0 | 40 |
| TC_SPUR_CROSSING | 1 | 0 |
| TRACK_NOT_CHAINED | 1 | 0 |
| UNVERIFIED_DEVIATION | 1 | 0 |
