"""NRWN schema knowledge: required fields, shape types, CRS text, domains and value parsers.

Source: NRCan National Rail Network (NRWN) 2.0 Saskatchewan package, inspected 2026-10-24
(see ``DATA.md``). Only the fields this pipeline reads are listed, plus ``NID``; a missing one
means the publisher changed the schema, which is fatal (``SCHEMA_DRIFT``) rather than guessed at.
"""

import math
import re
import unicodedata
from datetime import date

# Fields shared by every record that carries a mileage and a pointer to its track and subdivision.
_ANCHOR_FIELDS = frozenset(
    {
        "TRACKNID",  # NID of the track segment the feature belongs to
        "TRACKCLASS",  # Main / Siding / Yard / Spur ...
        "SUBDI1NID",  # first subdivision's NID
        "SUBDI1NAME",  # first subdivision's name
        "SUBDI2NID",  # second subdivision's NID ("None" when absent); ignored in v1, counted
        "SUBD1DIST",  # posted distance along subdivision 1 (miles; -1 = none)
        "SUB1UNITDI",  # unit of that distance ("Mile")
        "SUB1DISTY",  # distance qualifier: Posted / Unknown
    }
)

REQUIRED_FIELDS: dict[str, frozenset[str]] = {
    "TRACK": frozenset(
        {
            "NID",
            "TRACKSEGID",
            "TRACKNAME",
            "TRACKCLASS",
            "USETYPE",
            "STATUS",
            "OPERATOENA",
            "OWNERENA",
            "SUBDI1NID",
            "SUBDI1NAME",
            "SUBDI2NID",
            "GEOACCURA",
        }
    ),
    "CROSSING": frozenset({"NID", "CROSSINGID", "TCID"}) | _ANCHOR_FIELDS,
    "STATION": frozenset({"NID", "STNENNAME"}) | _ANCHOR_FIELDS,
    "MARKERPOST": frozenset({"NID"}) | _ANCHOR_FIELDS,
    "STRUCTURE_0": frozenset({"NID", "STRUCID", "STRUCTYPE"}) | _ANCHOR_FIELDS,
    "STRUCTURE_1": frozenset({"NID", "STRUCID", "STRUCTYPE"}) | _ANCHOR_FIELDS,
    "JUNCTION": frozenset({"NID", "TRAJUNCTYP"}),
}
"""The seven layers that are read, and the fields each must have (DBF names, 10 characters at
most)."""

RECORD_DATE_FIELDS: tuple[str, ...] = ("GEOCREDATE", "GEOREVDATE", "ATTCREDATE", "ATTREVDATE")
"""When a record's geometry (``GEO``) and its attributes (``ATT``) were created and last revised.

The NRWN feature catalogue (edition 1.0, 2012) gives every feature these dates: the creation date
is when the record came into existence, the revision date when it was last examined and improved or
amended. They date the record, not a survey of the track. The names are those of the shapefiles.
"""

FIRST_RECORD_YEAR = 1979
"""The first year of the NRWN's own time span (data product specifications, section 2.4.4). A date
before it is a placeholder, not the age of a record."""

OPTIONAL_FIELDS: dict[str, frozenset[str]] = {
    "TRACK": frozenset(RECORD_DATE_FIELDS),
    "CROSSING": frozenset(
        {
            "LEVELCROSS",  # grade: At Grade / Over / Under
            "CROSSINTYP",  # crossing type (road, pedestrian ...)
            "WARNINGSYS",  # warning system (signals, gates ...)
            "ROADCLASS",
            "CROSSTYPNM",
            "ROUTENUMBE",
            "CROSACCES",  # public / private access
        }
    ),
    "STATION": frozenset({"STNTYPE", "STNUSR1ENA"}),
    "STRUCTURE_1": frozenset({"STRUENNAME"}),
}
"""Descriptive fields read when the DBF has them: asset attributes (spec 5.6) and record dates.

Unlike ``REQUIRED_FIELDS`` a missing one is not schema drift: the attribute is simply absent.
"""

EXPECTED_SHAPE_TYPES: dict[str, frozenset[int]] = {
    "TRACK": frozenset({3, 13}),  # PolyLine, PolyLineZ (SK TRACK is 13)
    "STRUCTURE_1": frozenset({3, 13}),
    "CROSSING": frozenset({1, 11}),  # Point, PointZ
    "STATION": frozenset({1, 11}),
    "MARKERPOST": frozenset({1, 11}),
    "STRUCTURE_0": frozenset({1, 11}),
    "JUNCTION": frozenset({1, 11}),
}
"""ESRI shapefile type codes accepted per layer. Z values are read and ignored."""

EXPECTED_PRJ = (
    'GEOGCS["GCS_North_American_1983_CSRS98",DATUM["D_North_American_1983_CSRS98",'
    'SPHEROID["GRS_1980",6378137,298.257222101]],PRIMEM["Greenwich",0],'
    'UNIT["Degree",0.0174532925199432955]]'
)
"""The ``.prj`` of the real SK package: NAD83(CSRS98) geographic, degrees, on GRS80."""

DOMAINS: dict[str, frozenset[str]] = {
    "TRACKCLASS": frozenset(
        {
            "Main",
            "Siding",
            "Yard",
            "Spur",
            "Connecting",
            "Wye",
            "Crossover",
            "Ferry Route",
            "Unknown",
        }
    ),
    "STATUS": frozenset({"Operational", "Discontinued", "Under Construction", "Unknown"}),
    "SUB1DISTY": frozenset({"Posted", "Unknown", "None"}),
    "SUB1UNITDI": frozenset({"Mile", "Unknown"}),
    "STRUCTYPE": frozenset(
        {"Bridge", "Bridge Moveable", "Tunnel", "Culvert", "Snowshed", "Unknown"}
    ),
    "TRAJUNCTYP": frozenset({"Switch", "End", "Administrative", "Diamond", "Unknown"}),
}
"""Every value in the 11 packages, counted 2026-12-24 (``Unknown`` is NRWN's code for missing).

A value outside the set is passed through and audited ``UNKNOWN_DOMAIN_VALUE`` (info); it is a
prompt to extend this table, not a reason to drop the record. SK has two junctions with a blank
``TRAJUNCTYP``, which is audited the same way.

The pipeline compares these fields with fixed codes such as ``Main``, ``Posted`` or ``Diamond``. If
the publisher rewords one, its records silently stop counting, so :mod:`cantre_pipeline.validate`
treats five or more unknown values in a field of a layer as ``SCHEMA_DRIFT``.
"""


def normalise_wkt(text: str) -> str:
    """Return ``text`` with all whitespace removed, for comparing ``.prj`` contents."""
    return "".join(text.split())


def parse_mileage(value: str) -> float | None:
    """Parse an NRWN/TC mileage string to miles, or ``None`` when it carries no usable value.

    Rule: ``float(value)`` when that is finite and ``>= 0``. Units are miles as published
    (never converted here). ``None`` for ``""``, ``"None"``, the ``-1`` sentinel (``"-1"`` or
    ``"-1.00"``), any negative value, ``nan``/``inf`` and anything non-numeric. Zero is valid
    mileage (the start of a subdivision), so ``"0.00"`` gives ``0.0``.

    Source: NRWN encodes "no value" as ``-1`` in numeric fields (spec section 3).
    """
    try:
        v = float(value.strip())
    except ValueError:
        return None
    if not math.isfinite(v) or v < 0:
        return None
    return v + 0.0  # turns -0.0 into 0.0


_RECORD_DATE = re.compile(r"([0-9]{4})([0-9]{2})?([0-9]{2})?")


def parse_record_year(value: str) -> int | None:
    """Return the year of a record date, or ``None`` when ``value`` is not a usable date.

    Rule: ``YYYYMMDD``, ``YYYYMM`` or ``YYYY`` (the packages leave out a day or month that is not
    known), naming a real day, month or year from :data:`FIRST_RECORD_YEAR` on. ``None`` for ``""``
    (such as the revision date of a record that was never revised), ``"None"``, ``"-1"`` and
    anything else: a damaged date is not repaired.
    """
    match = _RECORD_DATE.fullmatch(value)
    if match is None:
        return None
    try:
        year = date(*(int(part or 1) for part in match.groups())).year
    except ValueError:
        return None
    return year if year >= FIRST_RECORD_YEAR else None


_OPERATOR_SUFFIX = re.compile(r"\s+-\s+\S+\s*$")
_FRENCH_DIRECTION = re.compile(r"(?<=[\s-])(?:nord|sud|est|ouest)$")
_ENGLISH = {"nord": "north", "sud": "south", "est": "east", "ouest": "west"}


def norm_subdivision(name: str) -> str:
    """Normalise a subdivision name to match NRWN with Transport Canada (Decision 7, ruling R36).

    Rule: drop one trailing ``" - <word>"`` operator suffix (``"Kingston - CN"``), case-fold, turn
    accented letters into plain ones and a French direction at the end into English, and keep only
    the letters a-z (so spaces, hyphens and apostrophes are ignored). ``"Indian Head"`` gives
    ``"indianhead"``; ``"Lévis"`` equals ``"Levis"`` and ``"Chandler-Ouest"`` equals
    ``"Chandler West"``, because the two sources spell Quebec names differently. Limit: two names
    that differ only in accents, punctuation or digits compare equal.
    """
    stem = _OPERATOR_SUFFIX.sub("", name.strip())
    plain = unicodedata.normalize("NFKD", stem.casefold())  # splits an accent from its letter
    plain = _FRENCH_DIRECTION.sub(lambda m: _ENGLISH[m.group()], plain)
    return re.sub(r"[^a-z]", "", plain)
