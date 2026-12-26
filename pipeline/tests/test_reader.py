"""Tests for cantre_pipeline.reader and schema_nrwn: layer reading, schema/CRS checks, TC CSV."""

import struct
from pathlib import Path

import pytest

from cantre_pipeline.errors import PipelineError
from cantre_pipeline.geodesy import LatLon
from cantre_pipeline.reader import (
    TC_REQUIRED_COLUMNS,
    read_layer,
    read_tc_inventory,
    read_tc_inventory_full,
    tc_duplicate_audit,
)
from cantre_pipeline.schema_nrwn import (
    EXPECTED_SHAPE_TYPES,
    OPTIONAL_FIELDS,
    REQUIRED_FIELDS,
    norm_subdivision,
    parse_mileage,
    parse_record_year,
)
from fixtures.builder import LAYER_FIELDS, NRWN_PRJ, WGS84_PRJ, NrwnFixture
from real_data import needs_real_sk, real_sk_paths

A = LatLon(52.0, -106.0)
B = LatLon(52.0, -105.99)


def _fx(tmp_path: Path) -> NrwnFixture:
    fx = NrwnFixture(tmp_path)
    fx.track("SEG1", [A, B])
    fx.crossing("X1", A, "SEG1", mp=3.5, tcid=77)
    fx.junction("J1", A, "Switch")
    return fx


def test_fixture_fields_equal_required_fields() -> None:
    assert {k: {f[0] for f in v} for k, v in LAYER_FIELDS.items()} == {
        k: set(v) | OPTIONAL_FIELDS.get(k, frozenset()) for k, v in REQUIRED_FIELDS.items()
    }


def test_expected_shape_types() -> None:
    assert EXPECTED_SHAPE_TYPES["TRACK"] == {3, 13}
    assert EXPECTED_SHAPE_TYPES["STRUCTURE_1"] == {3, 13}
    for layer in ("CROSSING", "STATION", "MARKERPOST", "STRUCTURE_0", "JUNCTION"):
        assert EXPECTED_SHAPE_TYPES[layer] == {1, 11}


def test_read_layer_returns_stripped_strings_and_lon_lat_parts(tmp_path: Path) -> None:
    raw = _fx(tmp_path).write()
    (track,) = read_layer(raw, "sk", "TRACK")
    assert track.index == 0
    assert track.attrs["TRACKSEGID"] == "SEG1"
    assert track.attrs["GEOACCURA"] == "10"
    assert track.parts == [[(-106.0, 52.0), (-105.99, 52.0)]]  # (lon, lat) as stored
    (x,) = read_layer(raw, "sk", "CROSSING")
    assert x.attrs["TCID"] == "77"
    assert x.parts == [[(-106.0, 52.0)]]


def test_text_is_windows_1252(tmp_path: Path) -> None:
    # 0x96 (en dash), 0x92 (apostrophe) and accents, as the Ontario and Quebec packages use them.
    # Latin-1 reads the first two as invisible control characters.
    fx = NrwnFixture(tmp_path)
    for nid, name in (("N1", "Rail \u2013 Transit"), ("N2", "O\u2019Test"), ("N3", "Vend\u00f4me")):
        fx.station(nid, A, "SEG1", name=name)
    raw = fx.write()
    assert b"Rail \x96 Transit" in next(raw.glob("*_STATION.dbf")).read_bytes()
    names = [f.attrs["STNENNAME"] for f in read_layer(raw, "sk", "STATION")]
    assert names == ["Rail \u2013 Transit", "O\u2019Test", "Vend\u00f4me"]


def test_byte_outside_windows_1252_is_schema_drift(tmp_path: Path) -> None:
    fx = NrwnFixture(tmp_path)
    fx.station("N1", A, "SEG1", name="Testville")
    raw = fx.write()
    dbf = next(raw.glob("*_STATION.dbf"))
    dbf.write_bytes(dbf.read_bytes().replace(b"Testville", b"Test\x81ille"))  # 0x81 is undefined
    with pytest.raises(PipelineError) as exc:
        read_layer(raw, "sk", "STATION")
    assert exc.value.code == "SCHEMA_DRIFT"
    assert "STATION" in str(exc.value) and "Windows-1252" in str(exc.value)


def _set_language_byte(dbf: Path, byte: int) -> None:
    data = bytearray(dbf.read_bytes())
    data[29] = byte
    dbf.write_bytes(data)


@pytest.mark.parametrize("byte", [0x57, 0x03])
def test_dbf_that_declares_windows_1252_is_read(tmp_path: Path, byte: int) -> None:
    raw = _fx(tmp_path).write()
    _set_language_byte(next(raw.glob("*_CROSSING.dbf")), byte)
    assert len(read_layer(raw, "sk", "CROSSING")) == 1


# 0x00 states no encoding (UTF-8 has no number of its own), 0x01 is DOS code page 437 and 0xC8 is
# Windows-1250, which has other accented letters in the same places.
@pytest.mark.parametrize("byte", [0x00, 0x01, 0xC8])
def test_dbf_that_does_not_declare_windows_1252_is_schema_drift(tmp_path: Path, byte: int) -> None:
    raw = _fx(tmp_path).write()
    _set_language_byte(next(raw.glob("*_CROSSING.dbf")), byte)
    with pytest.raises(PipelineError) as exc:
        read_layer(raw, "sk", "CROSSING")
    assert exc.value.code == "SCHEMA_DRIFT"
    assert "_CROSSING.dbf" in str(exc.value) and f"0x{byte:02x}" in str(exc.value)
    assert len(read_layer(raw, "sk", "TRACK")) == 1  # the other layers still say Windows-1252


# pyshp warns whenever the text is not spelled exactly "cp1252".
@pytest.mark.filterwarnings("ignore:Specified encoding")
@pytest.mark.parametrize("text", ["1252", "ANSI 1252", "cp1252\n", "Windows-1252"])
def test_cpg_file_that_names_windows_1252_is_accepted(tmp_path: Path, text: str) -> None:
    raw = _fx(tmp_path).write()
    (raw / "NRWN_SK_2_0_CROSSING.cpg").write_text(text, encoding="ascii")
    assert len(read_layer(raw, "sk", "CROSSING")) == 1


@pytest.mark.parametrize("suffix", [".cpg", ".CPG"])
@pytest.mark.parametrize("text", ["UTF-8", "1250", "88591", ""])
def test_cpg_file_that_names_another_encoding_is_schema_drift(
    tmp_path: Path, text: str, suffix: str
) -> None:
    raw = _fx(tmp_path).write()
    (raw / f"NRWN_SK_2_0_CROSSING{suffix}").write_text(text, encoding="ascii")
    with pytest.raises(PipelineError) as exc:
        read_layer(raw, "sk", "CROSSING")
    assert exc.value.code == "SCHEMA_DRIFT"
    assert f"_CROSSING{suffix}" in str(exc.value) and repr(text) in str(exc.value)


def test_missing_or_cut_off_dbf_is_schema_drift(tmp_path: Path) -> None:
    raw = _fx(tmp_path).write()
    dbf = next(raw.glob("*_CROSSING.dbf"))
    dbf.write_bytes(dbf.read_bytes()[:20])
    with pytest.raises(PipelineError, match=r"_CROSSING\.dbf") as exc:
        read_layer(raw, "sk", "CROSSING")
    assert exc.value.code == "SCHEMA_DRIFT"
    dbf.unlink()
    with pytest.raises(PipelineError, match=r"_CROSSING\.dbf is missing") as exc:
        read_layer(raw, "sk", "CROSSING")
    assert exc.value.code == "SCHEMA_DRIFT"


def test_missing_required_field_is_schema_drift(tmp_path: Path) -> None:
    fx = _fx(tmp_path)
    fx.drop_fields.add(("TRACK", "OPERATOENA"))
    raw = fx.write()
    with pytest.raises(PipelineError) as exc:
        read_layer(raw, "sk", "TRACK")
    assert exc.value.code == "SCHEMA_DRIFT"
    assert "OPERATOENA" in str(exc.value)


def test_missing_layer_file_is_schema_drift(tmp_path: Path) -> None:
    raw = _fx(tmp_path).write()
    for p in raw.glob("*_STATION.*"):
        p.unlink()
    with pytest.raises(PipelineError) as exc:
        read_layer(raw, "sk", "STATION")
    assert exc.value.code == "SCHEMA_DRIFT"


def test_unknown_layer_name_is_schema_drift(tmp_path: Path) -> None:
    raw = _fx(tmp_path).write()
    with pytest.raises(PipelineError) as exc:
        read_layer(raw, "sk", "NOPE")
    assert exc.value.code == "SCHEMA_DRIFT"


def test_wrong_crs_is_rejected(tmp_path: Path) -> None:
    fx = _fx(tmp_path)
    fx.prj_text = WGS84_PRJ
    with pytest.raises(PipelineError) as exc:
        read_layer(fx.write(), "sk", "TRACK")
    assert exc.value.code == "CRS_MISMATCH"


def test_missing_prj_is_crs_mismatch(tmp_path: Path) -> None:
    raw = _fx(tmp_path).write()
    next(raw.glob("*_TRACK.prj")).unlink()
    with pytest.raises(PipelineError) as exc:
        read_layer(raw, "sk", "TRACK")
    assert exc.value.code == "CRS_MISMATCH"


def test_prj_whitespace_is_normalised(tmp_path: Path) -> None:
    fx = _fx(tmp_path)
    fx.prj_text = "  " + NRWN_PRJ.replace(",", ",\r\n  ") + "\n"
    assert len(read_layer(fx.write(), "sk", "TRACK")) == 1


def test_unexpected_shape_type_is_schema_drift(tmp_path: Path) -> None:
    raw = _fx(tmp_path).write()
    # Swap the CROSSING (point) files for the TRACK (polyline) ones: right fields are absent too,
    # so use a layer pair with the same fields instead: STRUCTURE_1 (line) read as a point layer.
    for ext in ("shp", "shx", "dbf", "prj"):
        (raw / f"NRWN_SK_2_0_STRUCTURE_0.{ext}").write_bytes(
            (raw / f"NRWN_SK_2_0_STRUCTURE_1.{ext}").read_bytes()
        )
    with pytest.raises(PipelineError) as exc:
        read_layer(raw, "sk", "STRUCTURE_0")
    assert exc.value.code == "SCHEMA_DRIFT"
    assert "shape type" in str(exc.value)


def test_a_record_marked_as_deleted_is_schema_drift(tmp_path: Path) -> None:
    """A GIS editor deletes a record by its flag alone and leaves the shape where it is. pyshp
    skips the record but not the shape, so every later record would get its neighbour's place."""
    fx = _fx(tmp_path)
    fx.crossing("X2", B, "SEG1", mp=3.9)
    raw = fx.write()
    dbf = next(raw.glob("*_CROSSING.dbf"))
    data = bytearray(dbf.read_bytes())
    header_size = struct.unpack_from("<H", data, 8)[0]
    data[header_size] = ord("*")  # the first byte of the first record is its deletion flag
    dbf.write_bytes(data)
    with pytest.raises(PipelineError, match="1 of 2 records are marked as deleted") as exc:
        read_layer(raw, "sk", "CROSSING")
    assert exc.value.code == "SCHEMA_DRIFT"


def test_different_numbers_of_shapes_and_records_are_schema_drift(tmp_path: Path) -> None:
    raw = _fx(tmp_path / "one").write()
    fx = _fx(tmp_path / "two")
    fx.crossing("X2", B, "SEG1", mp=3.9)
    longer = next(fx.write().glob("*_CROSSING.dbf"))
    next(raw.glob("*_CROSSING.dbf")).write_bytes(longer.read_bytes())
    with pytest.raises(PipelineError, match="1 shapes but 2 records") as exc:
        read_layer(raw, "sk", "CROSSING")
    assert exc.value.code == "SCHEMA_DRIFT"


def test_null_and_multipart_shapes_read_as_empty_and_multi(tmp_path: Path) -> None:
    fx = NrwnFixture(tmp_path)
    fx.track("N", None)
    fx.track("M", [A, B], extra_parts=[[B, LatLon(52.0, -105.98)]])
    nul, multi = read_layer(fx.write(), "sk", "TRACK")
    assert nul.parts == []
    assert len(multi.parts) == 2


def test_empty_layer_reads_as_empty_list(tmp_path: Path) -> None:
    raw = NrwnFixture(tmp_path).write()
    assert read_layer(raw, "sk", "TRACK") == []


def test_parse_mileage_sentinels() -> None:
    assert [parse_mileage(v) for v in ["12.34", "0.00", "-1.00", "", "None", "x", "-0.5"]] == [
        12.34,
        0.0,
        None,
        None,
        None,
        None,
        None,
    ]
    assert parse_mileage(" 7 ") == 7.0
    assert parse_mileage("-1") is None
    assert parse_mileage("nan") is None
    assert parse_mileage("inf") is None


def test_parse_record_year_reads_the_three_published_forms() -> None:
    # The packages leave out the day, or the day and the month, when they are not known.
    assert [parse_record_year(v) for v in ["20121030", "201305", "2014"]] == [2012, 2013, 2014]


@pytest.mark.parametrize(
    "value",
    [
        *("", "None", "-1", "0", "0000", "00000000"),  # nothing recorded
        *("20139901", "20130230", "201300", "20130100"),  # no such day or month
        *("13", "201", "20130", "2013050", "2013-05", "x2013", "2013 "),  # not a date
        *("1900", "19781231"),  # before the first year of the product's own time span
    ],
)
def test_parse_record_year_never_guesses(value: str) -> None:
    assert parse_record_year(value) is None


def test_norm_subdivision() -> None:
    assert norm_subdivision("Kingston - CN") == norm_subdivision("Kingston") == "kingston"
    assert norm_subdivision("Indian Head") == "indianhead"
    assert norm_subdivision("  QU'Appelle - CP ") == "quappelle"
    assert norm_subdivision("Sub-Division") == "subdivision"  # only a spaced " - word" is a suffix


def test_norm_subdivision_ignores_accents_and_the_language_of_a_direction() -> None:
    # NRWN writes "Levis" and "Chandler West" where Transport Canada writes "Lévis" and
    # "Chandler-Ouest".
    assert norm_subdivision("Lévis - CN") == norm_subdivision("Levis") == "levis"
    assert norm_subdivision("Trois-Rivières") == "troisrivieres"
    assert norm_subdivision("Chandler-Ouest") == norm_subdivision("Chandler West")
    assert norm_subdivision("Chandler-Est") == norm_subdivision("Chandler East")
    assert norm_subdivision("Forest") == "forest"  # not a direction, only the same letters


def test_tc_inventory_reads_province_rows(tmp_path: Path) -> None:
    fx = _fx(tmp_path)
    fx.tc_row(77, mile=3.5, subdivision="Alpha - CN", railway="CN")
    fx.tc_row(88, mile="bad", subdivision="Alpha", spur_mile_point="2.1")
    fx.tc_row(99, mile=1.0, subdivision="Alberta", province="AB")
    fx.write()
    rows = read_tc_inventory(fx.tc_path, "sk")
    assert sorted(rows) == ["77", "88"]
    assert rows["77"].mile == 3.5
    assert rows["77"].subdivision == "Alpha - CN"
    assert rows["77"].railway == "CN"
    assert rows["77"].province == "SK"
    assert rows["88"].mile is None
    assert rows["88"].spur_mile_point == "2.1"


def test_tc_inventory_header_drift_and_duplicate_numbers(tmp_path: Path) -> None:
    fx = _fx(tmp_path)
    fx.tc_row(5, mile=1.0, subdivision="Alpha")
    fx.tc_row(5, mile=2.0, subdivision="Alpha")
    fx.tc_row(6, mile=3.0, subdivision="Alpha")
    fx.write()
    inv = read_tc_inventory_full(fx.tc_path, "SK")
    assert sorted(inv.rows) == ["6"]  # the repeated number is used for neither record
    assert inv.duplicates == {"5": 2}
    audit = tc_duplicate_audit(inv)
    assert [(a.layer, a.nid, a.reason, a.severity) for a in audit] == [
        ("TC", "5", "TC_DUPLICATE_NUMBER", "info")
    ]
    assert read_tc_inventory(fx.tc_path, "sk").keys() == {"6"}

    fx.drop_tc_columns.add("Spur Mile Point")
    fx.write()
    with pytest.raises(PipelineError) as exc:
        read_tc_inventory(fx.tc_path, "sk")
    assert exc.value.code == "SCHEMA_DRIFT"
    assert "Spur Mile Point" in str(exc.value)


def test_tc_empty_file_is_schema_drift(tmp_path: Path) -> None:
    p = tmp_path / "empty.csv"
    p.write_bytes(b"")
    with pytest.raises(PipelineError) as exc:
        read_tc_inventory(p, "sk")
    assert exc.value.code == "SCHEMA_DRIFT"


def test_tc_required_columns_are_the_nine_documented() -> None:
    assert set(TC_REQUIRED_COLUMNS) == {
        "TC Number",
        "Province",
        "Mile",
        "Subdivision",
        "Spur Mile Point",
        "Spur Name",
        "Railway Company",
        "Latitude",
        "Longitude",
    }


@needs_real_sk
def test_reads_real_layer_shapes_when_raw_dir_set() -> None:
    shp_dir, csv_path = real_sk_paths()
    track = read_layer(shp_dir, "sk", "TRACK")
    assert len(track) == 7084
    assert {len(f.parts) for f in track} == {1}
    for layer, n in {
        "CROSSING": 7660,
        "STATION": 256,
        "MARKERPOST": 2430,
        "STRUCTURE_0": 4,
        "STRUCTURE_1": 451,
        "JUNCTION": 5163,
    }.items():
        assert len(read_layer(shp_dir, "sk", layer)) == n
    assert len(read_tc_inventory(csv_path, "SK")) >= 4700  # 4,744 rows less repeated numbers
