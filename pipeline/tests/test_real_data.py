"""Tests for the shared real-data gate (tests/real_data.py)."""

import json
from pathlib import Path

import pytest

import real_data


def recorded(source_id: str) -> str:
    """The folder the acquire command puts a source in: the SHA-256 of its source record."""
    path = real_data.SOURCES_DIR / f"{source_id}.json"
    return str(json.loads(path.read_text(encoding="utf-8"))["sha256"])


def test_gate_skips_with_a_reason_when_unset(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("CANTRE_RAW_DIR", raising=False)
    assert real_data.raw_dir() is None
    assert "not set" in (real_data._skip_reason() or "")


def test_gate_skips_when_directory_missing_or_empty(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    monkeypatch.setenv("CANTRE_RAW_DIR", str(tmp_path / "nope"))
    assert "does not exist" in (real_data._skip_reason() or "")
    monkeypatch.setenv("CANTRE_RAW_DIR", str(tmp_path))
    assert "acquire --source sk" in (real_data._skip_reason() or "")
    sk, tc = tmp_path / recorded("sk"), tmp_path / recorded("tc-gci")
    sk.mkdir()
    (sk / "NRWN_SK_2_0_TRACK.shp").write_bytes(b"")
    assert "acquire --source tc-gci" in (real_data._skip_reason() or "")
    tc.mkdir()
    (tc / "whatever-the-publisher-calls-it-next-year.csv").write_bytes(b"")
    assert real_data._skip_reason() is None
    shp, csv = real_data.real_sk_paths()
    assert shp == sk and csv.parent == tc


def test_gate_ignores_the_files_of_another_release(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    """Only the recorded bytes count: an older package left in the cache is not the source."""
    monkeypatch.setenv("CANTRE_RAW_DIR", str(tmp_path))
    old = tmp_path / ("0" * 64)
    old.mkdir()
    (old / "NRWN_SK_1_0_TRACK.shp").write_bytes(b"")
    assert "acquire --source sk" in (real_data._skip_reason() or "")


def test_gate_stops_the_run_when_the_data_is_required_but_missing(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    """CI sets the second variable, so a renamed file cannot quietly skip the real-data tests."""
    monkeypatch.setenv("CANTRE_RAW_DIR", str(tmp_path))
    monkeypatch.delenv("CANTRE_REQUIRE_REAL_DATA", raising=False)
    assert real_data._gate().args == (True,)
    monkeypatch.setenv("CANTRE_REQUIRE_REAL_DATA", "1")
    with pytest.raises(RuntimeError, match="acquire --source sk"):
        real_data._gate()
