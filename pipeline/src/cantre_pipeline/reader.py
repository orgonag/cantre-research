"""Read NRWN shapefile layers and the Transport Canada crossing inventory CSV.

Both readers are strict: a missing file, field, column, shape type or a different CRS stops the
build (``PipelineError``) because a changed publisher schema must never be guessed at (spec
section 5). Neither reader repairs, drops or interprets values; that is :mod:`validate`'s job.

DBF encoding. NRWN DBF files are read as Windows-1252 (``encoding="cp1252"``). Checked on
2026-12-24 against all 74 ``.dbf`` files of the 11 published packages: the language-driver byte
(offset 29 of each header) is 87 (0x57, "ANSI", the Windows code pages); accented letters occur in
the Quebec and Manitoba packages and read correctly; and Ontario and Alberta names use 0x96 and
0x92, which are an en dash and an apostrophe only in Windows-1252. Up to 0.1.1 the files were read
as Latin-1, which has the same accented letters but turned those two into invisible control
characters ("GO Transit" and "Metrolinx" with nothing visible between them). Windows-1252 leaves
five bytes undefined (0x81, 0x8D, 0x8F, 0x90, 0x9D). None occurs today, and one would stop the
build as ``SCHEMA_DRIFT``: a text byte is never guessed at. That alone would not notice a package
in UTF-8, where nearly every accented letter would read as two wrong ones. So each file must also
declare its encoding: with the language byte, and in the ``.cpg`` file (the name of a code page)
if the package has one. No package has one today.

Transport Canada ``Mile``. The inventory's own data dictionary
(``grade_crossing_inventory_data_dictionary.xls``, resource 594a421b-e1d2-4cf2-b71c-ac7689338f25)
was fetched on 2026-10-24. It is a legacy binary .xls and no spreadsheet reader is installed, so
it was searched as raw strings, not opened as a sheet. The string that sits with the ``Mile``
column heading reads: "Railway's addressing scheme - miles from the start of the subdivision"
(its dash is an en dash in the source). ``Spur Mile Point`` is described as "miles from the
start of the spur". That supports reading ``Mile`` as miles along the subdivision; the column
to sheet-row pairing was inferred from string order, not from cell coordinates, so treat the
citation as strong but not cell-verified.
"""

import csv
import re
from dataclasses import dataclass
from pathlib import Path

import shapefile  # type: ignore[import-untyped,unused-ignore]

from cantre_pipeline.audit import AuditRecord
from cantre_pipeline.errors import PipelineError
from cantre_pipeline.schema_nrwn import (
    EXPECTED_PRJ,
    EXPECTED_SHAPE_TYPES,
    REQUIRED_FIELDS,
    norm_subdivision,
    normalise_wkt,
    parse_mileage,
)

__all__ = [
    "OPTIONAL_LAYERS",
    "TC_REQUIRED_COLUMNS",
    "RawFeature",
    "TcCrossing",
    "TcInventory",
    "check_tc_inventory",
    "layer_published",
    "norm_subdivision",
    "read_layer",
    "read_tc_inventory",
    "read_tc_inventory_full",
    "tc_duplicate_audit",
]


@dataclass(frozen=True)
class RawFeature:
    """One shapefile record before validation.

    Attributes:
        index: Zero-based position in the file.
        attrs: Every DBF field as a stripped string (``None`` becomes ``""``).
        parts: Geometry parts as ``(lon, lat)`` tuples, exactly as stored (Z/M dropped). Empty
            list for a null shape; a point layer gives one part of one vertex.
    """

    index: int
    attrs: dict[str, str]
    parts: list[list[tuple[float, float]]]


OPTIONAL_LAYERS: frozenset[str] = frozenset({"MARKERPOST", "STRUCTURE_0"})
"""Layers a package may leave out entirely, because NRCan publishes a layer only where it has
features. Checked 2026-10-25 against the 11 published packages (from the member lists in
``pipeline/sources/``): ``MARKERPOST`` is absent from the NRWN 1.0 packages of Newfoundland and
Labrador and of Yukon, and ``STRUCTURE_0`` (point structures such as culverts) is absent from the
Manitoba 2.0 package; every other layer is in all 11. Absence means "none published", never a
guess: the layer reads as empty and the build audits it (``LAYER_ABSENT``). Every other layer is
required, and a layer with only some of its files is still ``SCHEMA_DRIFT``."""


def layer_published(directory: Path, province: str, layer: str) -> bool:
    """True when any file of ``NRWN_<PR>_*_<LAYER>.*`` exists in ``directory``.

    A layer with no file at all is absent; one with some files is published and
    :func:`read_layer` then checks it fully (a missing ``.shp`` beside a ``.dbf`` is drift).
    """
    return any(directory.glob(f"NRWN_{province.upper()}_*_{layer}.*"))


def _layer_base(directory: Path, province: str, layer: str) -> Path:
    """Return the path of ``NRWN_<PR>_<version>_<LAYER>`` without extension (must be unique)."""
    if layer not in REQUIRED_FIELDS:
        raise PipelineError("SCHEMA_DRIFT", f"unknown NRWN layer {layer!r}")
    found = sorted(directory.glob(f"NRWN_{province.upper()}_*_{layer}.shp"))
    if len(found) != 1:
        raise PipelineError(
            "SCHEMA_DRIFT",
            f"expected exactly one NRWN_{province.upper()}_*_{layer}.shp in {directory}, "
            f"found {len(found)}",
        )
    return found[0].with_suffix("")


def _check_crs(base: Path) -> None:
    """Require the sibling ``.prj`` to equal :data:`EXPECTED_PRJ` (whitespace ignored)."""
    prj = base.with_suffix(".prj")
    if not prj.is_file():
        raise PipelineError("CRS_MISMATCH", f"{prj.name} is missing; CRS cannot be verified")
    text = prj.read_text(encoding="utf-8", errors="replace")
    if normalise_wkt(text) != normalise_wkt(EXPECTED_PRJ):
        raise PipelineError(
            "CRS_MISMATCH",
            f"{prj.name} is not NAD83(CSRS98) geographic (GRS80); got {text.strip()[:120]!r}",
        )


_WINDOWS_1252_BYTES = (b"\x57", b"\x03")
"""DBF language bytes that mean Windows-1252: "ANSI", as in every NRWN file, and its own number."""

_WINDOWS_1252_NAME = re.compile(r"(ansi |cp|windows-)?1252", re.IGNORECASE)


def _check_encoding(base: Path) -> None:
    """Require the ``.dbf``, and a ``.cpg`` file if there is one, to declare Windows-1252 text.

    pyshp only warns when a ``.cpg`` disagrees with the encoding it is given, and does not look at
    the language byte, so a package in another encoding would be read with wrong letters.
    """
    dbf = base.with_suffix(".dbf")
    if not dbf.is_file():
        raise PipelineError("SCHEMA_DRIFT", f"{dbf.name} is missing")
    with dbf.open("rb") as fh:
        language = fh.read(30)[29:]
    if language not in _WINDOWS_1252_BYTES:
        raise PipelineError(
            "SCHEMA_DRIFT",
            f"{dbf.name}: language byte 0x{language.hex()} does not mean Windows-1252 text",
        )
    for cpg in base.parent.glob(f"{base.name}.[cC][pP][gG]"):
        name = cpg.read_text(encoding="ascii", errors="replace").strip()
        if not _WINDOWS_1252_NAME.fullmatch(name):
            raise PipelineError("SCHEMA_DRIFT", f"{cpg.name} names {name[:40]!r}, not Windows-1252")


def _parts(shape: shapefile.Shape) -> list[list[tuple[float, float]]]:
    """Split a pyshp shape into parts of ``(x, y)`` vertices; Z and M values are ignored."""
    if shape.shapeType == shapefile.NULL or not shape.points:
        return []
    pts = [(float(p[0]), float(p[1])) for p in shape.points]
    if shape.shapeType in (shapefile.POINT, shapefile.POINTZ, shapefile.POINTM):
        return [pts]
    starts = list(shape.parts) or [0]
    ends = [*starts[1:], len(pts)]
    return [pts[a:b] for a, b in zip(starts, ends, strict=True)]


def read_layer(directory: Path, province: str, layer: str) -> list[RawFeature]:
    """Read one NRWN layer from ``directory`` (files ``NRWN_<PR>_*_<LAYER>.shp/.dbf/.prj``).

    Checks, in order, each fatal: the layer file exists exactly once; the ``.prj`` equals the
    NAD83(CSRS98) text (``CRS_MISMATCH``); the ``.dbf`` declares Windows-1252 text; the shape type
    is in ``EXPECTED_SHAPE_TYPES``; every field in ``REQUIRED_FIELDS`` is present; the shape and
    record counts agree (all ``SCHEMA_DRIFT``). Attributes are stripped strings, coordinates are
    ``(lon, lat)`` degrees as stored (no datum transformation, spec section 3). A text byte that
    Windows-1252 does not define (module note) and a record marked as deleted are
    ``SCHEMA_DRIFT`` too.

    Raises:
        PipelineError: ``SCHEMA_DRIFT`` or ``CRS_MISMATCH`` as described.
    """
    base = _layer_base(directory, province, layer)
    _check_crs(base)
    _check_encoding(base)
    with shapefile.Reader(str(base), encoding="cp1252") as rdr:
        if rdr.shapeType not in EXPECTED_SHAPE_TYPES[layer]:
            raise PipelineError(
                "SCHEMA_DRIFT",
                f"{layer}: shape type {rdr.shapeType} not in {sorted(EXPECTED_SHAPE_TYPES[layer])}",
            )
        names = [f.name for f in rdr.fields if f.name != "DeletionFlag"]
        missing = sorted(REQUIRED_FIELDS[layer] - set(names))
        if missing:
            raise PipelineError("SCHEMA_DRIFT", f"{layer}: missing required fields {missing}")
        if rdr.numShapes != rdr.numRecords:
            raise PipelineError(
                "SCHEMA_DRIFT",
                f"{layer}: {rdr.numShapes} shapes but {rdr.numRecords} records",
            )
        out: list[RawFeature] = []
        try:
            for i, sr in enumerate(rdr.iterShapeRecords()):
                attrs = {
                    n: ("" if v is None else str(v).strip())
                    for n, v in zip(names, sr.record, strict=True)
                }
                out.append(RawFeature(i, attrs, _parts(sr.shape)))
        except shapefile.dbfFileException as exc:
            raise PipelineError(
                "SCHEMA_DRIFT", f"{layer}: record {len(out)} is not Windows-1252 text ({exc})"
            ) from exc
        # pyshp skips a record with the deletion flag, but not its shape. Every later record would
        # then get the position of its neighbour.
        if len(out) != rdr.numRecords:
            raise PipelineError(
                "SCHEMA_DRIFT",
                f"{layer}: {rdr.numRecords - len(out)} of {rdr.numRecords} records are marked as "
                f"deleted",
            )
    return out


# --- Transport Canada Grade Crossings Inventory -------------------------------------------

TC_REQUIRED_COLUMNS: tuple[str, ...] = (
    "TC Number",
    "Province",
    "Mile",
    "Subdivision",
    "Spur Mile Point",
    "Spur Name",
    "Railway Company",
    "Latitude",
    "Longitude",
)
"""The nine inventory columns this pipeline reads (Latitude/Longitude only for a sanity check)."""


@dataclass(frozen=True)
class TcCrossing:
    """One Transport Canada inventory row.

    Attributes:
        tc_number: Stripped ``TC Number``.
        province: Upper-case ``Province`` code.
        mile: ``Mile`` in miles along the subdivision, ``None`` when unusable (see
            :func:`~cantre_pipeline.schema_nrwn.parse_mileage`).
        subdivision: ``Subdivision`` as published (use ``norm_subdivision`` to compare).
        spur_mile_point: ``Spur Mile Point`` as published (``"-"`` for a main-line crossing).
        spur_name: ``Spur Name`` as published.
        railway: ``Railway Company``, stripped.
    """

    tc_number: str
    province: str
    mile: float | None
    subdivision: str
    spur_mile_point: str
    spur_name: str
    railway: str


@dataclass(frozen=True)
class TcInventory:
    """Rows of one province plus the TC numbers that occur more than once.

    ``rows`` leaves out every repeated number (Decision 7: such a row is used for neither
    record); ``duplicates`` maps each repeated number to how many rows carried it.
    """

    rows: dict[str, TcCrossing]
    duplicates: dict[str, int]


def read_tc_inventory_full(path: Path, province: str) -> TcInventory:
    """Read the TC inventory CSV for ``province`` (case-insensitive), with duplicates listed.

    The file is read as ``utf-8-sig`` (the published file starts with a BOM). Header names are
    stripped before matching. Rows whose ``TC Number`` is blank are skipped; rows of other
    provinces are ignored.

    Raises:
        PipelineError: ``SCHEMA_DRIFT`` when the file is empty or lacks a required column.
    """
    seen: dict[str, list[TcCrossing]] = {}
    with path.open("r", encoding="utf-8-sig", newline="") as fh:
        reader = csv.DictReader(fh)
        header = [h.strip() for h in (reader.fieldnames or [])]
        missing = [c for c in TC_REQUIRED_COLUMNS if c not in header]
        if not header or missing:
            raise PipelineError(
                "SCHEMA_DRIFT", f"{path.name}: missing required columns {missing or 'all'}"
            )
        reader.fieldnames = header
        for row in reader:
            number = (row["TC Number"] or "").strip()
            prov = (row["Province"] or "").strip().upper()
            if not number or prov != province.upper():
                continue
            seen.setdefault(number, []).append(
                TcCrossing(
                    tc_number=number,
                    province=prov,
                    mile=parse_mileage(row["Mile"] or ""),
                    subdivision=(row["Subdivision"] or "").strip(),
                    spur_mile_point=(row["Spur Mile Point"] or "").strip(),
                    spur_name=(row["Spur Name"] or "").strip(),
                    railway=(row["Railway Company"] or "").strip(),
                )
            )
    rows = {k: v[0] for k, v in seen.items() if len(v) == 1}
    dups = {k: len(v) for k, v in seen.items() if len(v) > 1}
    return TcInventory(rows, dups)


def read_tc_inventory(path: Path, province: str) -> dict[str, TcCrossing]:
    """Return the province's TC rows keyed by ``TC Number``, repeated numbers excluded.

    See :func:`read_tc_inventory_full` for the duplicate list and the failure modes.
    """
    return read_tc_inventory_full(path, province).rows


def check_tc_inventory(path: Path) -> None:
    """Raise ``SCHEMA_DRIFT`` unless ``path`` is a crossing inventory.

    Rule: the required columns and at least one numbered crossing. The government site answers
    some requests with a web page and the status "200 OK", so a completed download is not yet
    the inventory.
    """
    read_tc_inventory_full(path, "")  # checks the columns
    with path.open("r", encoding="utf-8-sig", newline="") as fh:
        rows = csv.reader(fh)
        number = [h.strip() for h in next(rows)].index("TC Number")
        if not any(len(row) > number and row[number].strip() for row in rows):
            raise PipelineError("SCHEMA_DRIFT", f"{path.name}: no crossing in the inventory")


def tc_duplicate_audit(inv: TcInventory) -> list[AuditRecord]:
    """One ``TC_DUPLICATE_NUMBER`` info line per repeated TC number (layer ``"TC"``)."""
    return [
        AuditRecord("TC", n, "TC_DUPLICATE_NUMBER", "info", f"{c} inventory rows share this number")
        for n, c in sorted(inv.duplicates.items())
    ]
