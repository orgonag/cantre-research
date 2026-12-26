"""Shared gate for the tests that need the real Saskatchewan source files.

``CANTRE_RAW_DIR`` names the raw-byte cache filled by ``python -m cantre_pipeline acquire``;
each source is extracted into a ``<sha256>/`` subfolder of it, named by the hash in its record in
``pipeline/sources``. A test marked with :data:`needs_real_sk` is skipped, with the reason spelled
out, unless the cache holds the recorded release of both the NRWN Saskatchewan shapefiles and the
Transport Canada inventory. With ``CANTRE_REQUIRE_REAL_DATA`` set as well, missing data stops the
run instead: CI sets it for the test step, which runs after the data has been acquired.
"""

import json
import os
from pathlib import Path

import pytest

__all__ = ["needs_real_sk", "raw_dir", "real_sk_paths"]

SOURCES_DIR = Path(__file__).resolve().parents[1] / "sources"
_TRACK_GLOB = "NRWN_SK_*_TRACK.shp"


def raw_dir() -> Path | None:
    """The raw cache directory from ``CANTRE_RAW_DIR``, or ``None`` when unset or empty."""
    value = os.environ.get("CANTRE_RAW_DIR")
    return Path(value) if value else None


def _acquired(raw: Path, source_id: str, pattern: str) -> Path | None:
    """The first file matching ``pattern`` in the folder of the recorded release."""
    record = json.loads((SOURCES_DIR / f"{source_id}.json").read_text(encoding="utf-8"))
    return next(iter(sorted((raw / record["sha256"]).glob(pattern))), None)


def _find(raw: Path) -> tuple[Path | None, Path | None]:
    track = _acquired(raw, "sk", _TRACK_GLOB)
    return track.parent if track else None, _acquired(raw, "tc-gci", "*.csv")


def _skip_reason() -> str | None:
    raw = raw_dir()
    if raw is None:
        return "CANTRE_RAW_DIR not set (no raw NRWN data)"
    if not raw.is_dir():
        return f"CANTRE_RAW_DIR={raw} does not exist (run `acquire` first)"
    shp, csv = _find(raw)
    if shp is None:
        return f"no recorded {_TRACK_GLOB} under {raw} (run `acquire --source sk`)"
    if csv is None:
        return f"no recorded crossing inventory under {raw} (run `acquire --source tc-gci`)"
    return None


def _gate() -> pytest.MarkDecorator:
    reason = _skip_reason()
    if reason is not None and os.environ.get("CANTRE_REQUIRE_REAL_DATA"):
        raise RuntimeError(f"CANTRE_REQUIRE_REAL_DATA is set, but {reason}")
    return pytest.mark.skipif(reason is not None, reason=reason or "")


needs_real_sk = _gate()
"""Skip marker for the tests that read the real SK shapefiles and TC CSV."""


def real_sk_paths() -> tuple[Path, Path]:
    """``(shapefile directory, TC CSV)`` of the acquired data; call only from a gated test."""
    raw = raw_dir()
    assert raw is not None, "gate with needs_real_sk"
    shp, csv = _find(raw)
    assert shp is not None and csv is not None, "gate with needs_real_sk"
    return shp, csv
