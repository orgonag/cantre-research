"""Tests for cantre_pipeline.acquire, provinces and the CLI stub, using a local HTTP server."""

import hashlib
import io
import json
import shutil
import struct
import threading
import tracemalloc
import zipfile
from collections.abc import Callable, Iterator
from dataclasses import dataclass, replace
from functools import partial
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from typing import Any
from urllib.request import urlopen

import pytest

from cantre_pipeline import cli
from cantre_pipeline.acquire import (
    MAX_DOWNLOAD_BYTES,
    MAX_MEMBERS,
    MAX_UNPACKED_BYTES,
    Member,
    SourceRecord,
    acquire,
    load_source,
    write_source,
)
from cantre_pipeline.errors import PipelineError
from cantre_pipeline.provinces import PROVINCES, TC_GCI, source_spec
from cantre_pipeline.reader import TC_REQUIRED_COLUMNS

PRJ = 'GEOGCS["GCS_North_American_1983_CSRS",DATUM["D_North_American_1983_CSRS"]]'
XML_NAME = "RFN_SK_2.0_20161006-135018.xml"
MEMBERS = {
    "NRWN_SK_2_0_TRACK.shp": b"shp-bytes",
    "NRWN_SK_2_0_TRACK.dbf": b"dbf-bytes",
    "NRWN_SK_2_0_TRACK.prj": PRJ.encode(),
    XML_NAME: b"<xml/>",
}
SOURCES = Path(__file__).resolve().parents[1] / "sources"
LAST_MODIFIED = "Thu, 25 Jul 2019 00:03:12 GMT"
CATALOGUE = "https://open.canada.ca/data/en/dataset/ac26807e-a1e8-49fa-87bf-451175a859b8"


def make_zip(members: dict[str, bytes], method: int = zipfile.ZIP_STORED) -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", method) as zf:
        for name, data in members.items():
            zf.writestr(name, data)
    return buf.getvalue()


@dataclass
class Served:
    """A payload served on a local port, plus an opener that redirects any URL to it."""

    payload: bytes
    sha256: str
    members: dict[str, bytes]
    opener: Callable[..., Any]
    calls: list[str]

    def record_with(self, **changes: Any) -> SourceRecord:
        base = SourceRecord(
            sourceId="sk",
            kind="zip",
            url=PROVINCES["sk"],
            publisher="Natural Resources Canada",
            catalogueUrl=CATALOGUE,
            licenceName="Open Government Licence - Canada",
            licenceUrl="https://open.canada.ca/en/open-government-licence-canada",
            httpLastModified=LAST_MODIFIED,
            contentLength=len(self.payload),
            sha256=self.sha256,
            retrievedUtc="2026-10-24T00:00:00Z",
            packageVersion="2.0",
            crsWkt=PRJ,
            metadataMember=XML_NAME,
            members=tuple(
                Member(n, len(d), hashlib.sha256(d).hexdigest())
                for n, d in sorted(self.members.items())
            ),
        )
        return replace(base, **changes)


def serve(
    payload: bytes, members: dict[str, bytes], declared: int | None = None
) -> Iterator[Served]:
    class Handler(BaseHTTPRequestHandler):
        def do_GET(self) -> None:
            self.send_response(200)
            self.send_header("Content-Length", str(len(payload) if declared is None else declared))
            self.send_header("Last-Modified", LAST_MODIFIED)
            self.end_headers()
            self.wfile.write(payload)

        def log_message(self, format: str, *args: Any) -> None:
            return

    server = HTTPServer(("127.0.0.1", 0), Handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    calls: list[str] = []
    local = f"http://127.0.0.1:{server.server_address[1]}/x"

    def opener(request: Any, timeout: float | None = None) -> Any:
        calls.append(getattr(request, "full_url", str(request)))
        return urlopen(local, timeout=timeout)

    try:
        yield Served(payload, hashlib.sha256(payload).hexdigest(), members, opener, calls)
    finally:
        server.shutdown()
        server.server_close()


@pytest.fixture
def served_zip() -> Iterator[Served]:
    yield from serve(make_zip(MEMBERS), MEMBERS)


@pytest.fixture
def served_csv() -> Iterator[Served]:
    header = ",".join(TC_REQUIRED_COLUMNS)
    row = ",".join("2.5" if c == "Mile" else "1" for c in TC_REQUIRED_COLUMNS)
    yield from serve(f"\ufeff{header}\n{row}\n".encode(), {})


def canonical(data: Any) -> str:
    return json.dumps(data, sort_keys=True, separators=(",", ":"), ensure_ascii=False) + "\n"


def test_record_mode_writes_canonical_source_file(tmp_path: Path, served_zip: Served) -> None:
    rec, extracted = acquire(
        "sk",
        cache_dir=tmp_path / "c",
        sources_dir=tmp_path / "s",
        record=True,
        opener=served_zip.opener,
    )
    text = (tmp_path / "s" / "sk.json").read_text(encoding="utf-8")
    data = json.loads(text)
    assert data["sha256"] == served_zip.sha256 and text.endswith("\n")
    assert [m["name"] for m in data["members"]] == sorted(served_zip.members)
    first = data["members"][0]
    assert first["sha256"] == hashlib.sha256(MEMBERS[first["name"]]).hexdigest()
    assert first["size"] == len(MEMBERS[first["name"]])
    assert data["packageVersion"] == "2.0" and data["crsWkt"] == PRJ
    assert data["metadataMember"] == XML_NAME
    assert data["httpLastModified"] == LAST_MODIFIED
    assert data["contentLength"] == len(served_zip.payload)
    assert data["retrievedUtc"].endswith("Z") and rec.sha256 == served_zip.sha256
    assert text == canonical(data)
    assert (extracted / "NRWN_SK_2_0_TRACK.prj").exists()
    assert extracted == tmp_path / "c" / served_zip.sha256
    assert load_source(tmp_path / "s", "sk") == rec


def test_verify_mode_accepts_matching_bytes_and_keeps_recorded_time(
    tmp_path: Path, served_zip: Served
) -> None:
    write_source(tmp_path / "s", served_zip.record_with())
    rec, extracted = acquire(
        "sk", cache_dir=tmp_path / "c", sources_dir=tmp_path / "s", opener=served_zip.opener
    )
    assert rec.retrievedUtc == "2026-10-24T00:00:00Z"
    assert (extracted / "NRWN_SK_2_0_TRACK.shp").read_bytes() == b"shp-bytes"


def test_verify_mode_rejects_changed_bytes(tmp_path: Path, served_zip: Served) -> None:
    write_source(tmp_path / "s", served_zip.record_with(sha256="0" * 64))
    with pytest.raises(PipelineError) as e:
        acquire(
            "sk", cache_dir=tmp_path / "c", sources_dir=tmp_path / "s", opener=served_zip.opener
        )
    assert e.value.code == "HASH_MISMATCH"
    assert not list((tmp_path / "c").glob("*.zip"))  # nothing unverified is kept


def test_cached_bytes_are_reverified_without_network(tmp_path: Path, served_zip: Served) -> None:
    write_source(tmp_path / "s", served_zip.record_with())
    acquire("sk", cache_dir=tmp_path / "c", sources_dir=tmp_path / "s", opener=served_zip.opener)
    assert len(served_zip.calls) == 1

    def no_network(*_a: Any, **_k: Any) -> Any:
        raise AssertionError("network used")

    _, extracted = acquire(
        "sk", cache_dir=tmp_path / "c", sources_dir=tmp_path / "s", opener=no_network
    )
    assert (extracted / "NRWN_SK_2_0_TRACK.prj").exists()
    cached = tmp_path / "c" / f"{served_zip.sha256}.zip"
    cached.write_bytes(b"tampered")
    with pytest.raises(PipelineError) as e:
        acquire("sk", cache_dir=tmp_path / "c", sources_dir=tmp_path / "s", opener=no_network)
    assert e.value.code == "HASH_MISMATCH"


def test_an_intact_extracted_folder_is_left_alone(tmp_path: Path, served_zip: Served) -> None:
    # Two builds, or a build and the real-data tests, may share one cache. Replacing the folder
    # would delete the files the other one is reading.
    write_source(tmp_path / "s", served_zip.record_with())

    def folder() -> Path:
        return acquire(
            "sk", cache_dir=tmp_path / "c", sources_dir=tmp_path / "s", opener=served_zip.opener
        )[1]

    track = folder() / "NRWN_SK_2_0_TRACK.shp"
    before = track.stat().st_ino
    assert folder() == track.parent and track.stat().st_ino == before
    track.write_bytes(b"damaged")
    folder()
    assert track.read_bytes() == b"shp-bytes"  # a folder that differs is replaced


def test_unknown_province_raises() -> None:
    with pytest.raises(PipelineError) as e:
        source_spec("zz")
    assert e.value.code == "UNKNOWN_PROVINCE"


@pytest.mark.parametrize("code", ["nu", "pe"])
def test_a_territory_without_a_package_says_so(code: str) -> None:
    with pytest.raises(PipelineError) as e:
        source_spec(code)
    assert e.value.code == "UNKNOWN_PROVINCE" and "publishes no" in str(e.value)


@pytest.mark.parametrize(
    "body",
    [
        b"<html><body>Request Rejected. Your support ID is 0.</body></html>",
        ("\ufeff" + ",".join(TC_REQUIRED_COLUMNS) + "\n").encode(),
        b"",
    ],
    ids=["web page", "columns but no crossing", "empty"],
)
def test_record_mode_refuses_a_reply_that_is_not_the_inventory(tmp_path: Path, body: bytes) -> None:
    """The server has answered "200 OK" with a block page. Its hash must never be recorded."""
    write_source(tmp_path / "s", replace(load_source(SOURCES, "tc-gci"), sha256="1" * 64))
    before = (tmp_path / "s" / "tc-gci.json").read_bytes()
    for served in serve(body, {}):
        with pytest.raises(PipelineError) as e:
            record(tmp_path, served, "tc-gci")
        assert e.value.code == "SCHEMA_DRIFT"
    assert (tmp_path / "s" / "tc-gci.json").read_bytes() == before


def test_registry_values() -> None:
    assert PROVINCES["sk"].endswith("/sk/nrwn_rfn_sk_shp_en.zip")
    assert TC_GCI.sourceId == "tc-gci" and TC_GCI.kind == "file"
    assert source_spec("sk").kind == "zip" and source_spec("tc-gci") is TC_GCI


def test_file_source_is_hashed_and_copied_without_extraction(
    tmp_path: Path, served_csv: Served
) -> None:
    rec, extracted = acquire(
        "tc-gci",
        cache_dir=tmp_path / "c",
        sources_dir=tmp_path / "s",
        record=True,
        opener=served_csv.opener,
    )
    assert rec.kind == "file" and rec.members == () and rec.crsWkt is None
    assert rec.metadataMember is None and rec.packageVersion == "2023 update"
    assert rec.sha256 == served_csv.sha256
    copied = extracted / "en-grade-crossing-inventory-2023-update.csv"
    assert copied.read_bytes() == served_csv.payload
    assert [p.name for p in extracted.iterdir()] == [copied.name]
    # verify mode: from the cache, then with changed bytes.
    again, _ = acquire(
        "tc-gci", cache_dir=tmp_path / "c", sources_dir=tmp_path / "s", opener=served_csv.opener
    )
    assert again == rec
    write_source(tmp_path / "s", replace(rec, sha256="1" * 64))
    with pytest.raises(PipelineError) as e:
        acquire(
            "tc-gci",
            cache_dir=tmp_path / "c2",
            sources_dir=tmp_path / "s",
            opener=served_csv.opener,
        )
    assert e.value.code == "HASH_MISMATCH"


@pytest.mark.parametrize("bad", ["../x", "/abs/x", "a/../../x", "C:/x", "..\\x"])
def test_zip_member_path_traversal_is_rejected(tmp_path: Path, bad: str) -> None:
    members = {**MEMBERS, bad: b"evil"}
    for served in serve(make_zip(members), members):
        with pytest.raises(PipelineError) as e:
            acquire(
                "sk",
                cache_dir=tmp_path / "c",
                sources_dir=tmp_path / "s",
                record=True,
                opener=served.opener,
            )
        assert e.value.code == "UNSAFE_ARCHIVE"
    assert not (tmp_path / "x").exists() and not (tmp_path.parent / "x").exists()


def test_zip_without_track_prj_or_metadata_is_schema_drift(tmp_path: Path) -> None:
    for drop in ("NRWN_SK_2_0_TRACK.prj", XML_NAME):
        members = {k: v for k, v in MEMBERS.items() if k != drop}
        for served in serve(make_zip(members), members):
            with pytest.raises(PipelineError) as e:
                acquire(
                    "sk",
                    cache_dir=tmp_path / "c",
                    sources_dir=tmp_path / "s",
                    record=True,
                    opener=served.opener,
                )
            assert e.value.code == "SCHEMA_DRIFT"


def test_unversioned_members_are_schema_drift(tmp_path: Path) -> None:
    members = {"TRACK.prj": b"x", "RFN.xml": b"<x/>"}
    for served in serve(make_zip(members), members):
        with pytest.raises(PipelineError) as e:
            acquire(
                "sk",
                cache_dir=tmp_path / "c",
                sources_dir=tmp_path / "s",
                record=True,
                opener=served.opener,
            )
        assert e.value.code == "SCHEMA_DRIFT"


def test_file_without_update_year_is_schema_drift(
    tmp_path: Path, served_csv: Served, monkeypatch: pytest.MonkeyPatch
) -> None:
    import cantre_pipeline.acquire as mod

    spec = replace(TC_GCI, url="https://example.invalid/inventory.csv")
    monkeypatch.setattr(mod, "source_spec", lambda _id: spec)
    with pytest.raises(PipelineError) as e:
        acquire(
            "tc-gci",
            cache_dir=tmp_path / "c",
            sources_dir=tmp_path / "s",
            record=True,
            opener=served_csv.opener,
        )
    assert e.value.code == "SCHEMA_DRIFT"


def test_download_failure_is_reported(tmp_path: Path) -> None:
    def broken(*_a: Any, **_k: Any) -> Any:
        raise OSError("no route")

    with pytest.raises(PipelineError) as e:
        acquire(
            "sk", cache_dir=tmp_path / "c", sources_dir=tmp_path / "s", record=True, opener=broken
        )
    assert e.value.code == "DOWNLOAD_FAILED"


def test_load_source_missing_or_malformed(tmp_path: Path) -> None:
    with pytest.raises(PipelineError) as e:
        load_source(tmp_path, "sk")
    assert e.value.code == "SCHEMA_DRIFT"
    (tmp_path / "sk.json").write_text('{"sourceId":"sk"}\n', encoding="utf-8")
    with pytest.raises(PipelineError) as e2:
        load_source(tmp_path, "sk")
    assert e2.value.code == "SCHEMA_DRIFT"


def test_committed_source_files_are_well_formed() -> None:
    for sid in ("sk", "tc-gci"):
        rec = load_source(SOURCES, sid)
        assert len(rec.sha256) == 64 and rec.retrievedUtc.endswith("Z")
        assert rec.licenceName == "Open Government Licence - Canada"
        text = (SOURCES / f"{sid}.json").read_text(encoding="utf-8")
        assert text.endswith("\n") and "\r" not in text


def test_cli_acquire(
    tmp_path: Path,
    served_zip: Served,
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
) -> None:
    monkeypatch.setenv("CANTRE_RAW_DIR", str(tmp_path / "raw"))
    monkeypatch.setattr(cli, "SOURCES_DIR", tmp_path / "s")
    monkeypatch.setattr(cli, "acquire", partial(acquire, opener=served_zip.opener))
    assert cli.main(["acquire", "--province", "sk", "--record"]) == 0
    first = capsys.readouterr().out
    assert served_zip.sha256 in first and "was" not in first
    write_source(tmp_path / "s", served_zip.record_with(sha256="1" * 64, contentLength=7))
    assert cli.main(["acquire", "--province", "sk", "--record"]) == 0
    assert f"was sha256={'1' * 64} bytes=7" in capsys.readouterr().out  # for the reviewer
    assert (tmp_path / "raw" / served_zip.sha256).is_dir()
    assert cli.main(["acquire", "--source", "SK"]) == 0  # as "build --province" accepts it
    assert cli.main(["acquire", "--source", "zz"]) == 2
    assert "UNKNOWN_PROVINCE" in capsys.readouterr().err


def test_cli_default_cache_dir(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("CANTRE_RAW_DIR", raising=False)
    assert cli.raw_dir().parts[-2:] == (".cache", "raw")


def test_module_entry_point_exits_with_cli_status(monkeypatch: pytest.MonkeyPatch) -> None:
    import runpy

    monkeypatch.setattr("sys.argv", ["cantre_pipeline", "acquire", "--source", "zz"])
    with pytest.raises(SystemExit) as e:
        runpy.run_module("cantre_pipeline", run_name="__main__")
    assert e.value.code == 2


def leftovers(cache: Path) -> list[str]:
    return sorted(
        p.name for p in cache.iterdir() if p.name.endswith(".part") or ".stage-" in p.name
    )


def record(tmp_path: Path, served: Served, source: str = "sk") -> tuple[SourceRecord, Path]:
    return acquire(
        source,
        cache_dir=tmp_path / "c",
        sources_dir=tmp_path / "s",
        record=True,
        opener=served.opener,
        sleep=lambda _s: None,
    )


def test_short_body_against_content_length_is_truncated(tmp_path: Path) -> None:
    payload = make_zip(MEMBERS)
    for served in serve(payload, MEMBERS, declared=len(payload) + 10):
        with pytest.raises(PipelineError) as e:
            record(tmp_path, served)
        assert e.value.code == "TRUNCATED_DOWNLOAD"
    assert leftovers(tmp_path / "c") == [] and not (tmp_path / "s" / "sk.json").exists()


def test_content_length_mismatch_is_detected_without_an_exception_from_http(
    tmp_path: Path,
) -> None:
    class Response:
        def __init__(self) -> None:
            self.headers = {"Content-Length": "100", "Last-Modified": LAST_MODIFIED}
            self.chunks = [b"abc", b""]

        def read(self, _n: int) -> bytes:
            return self.chunks.pop(0)

        def __enter__(self) -> "Response":
            return self

        def __exit__(self, *_a: object) -> None:
            return None

    with pytest.raises(PipelineError) as e:
        acquire(
            "tc-gci",
            cache_dir=tmp_path / "c",
            sources_dir=tmp_path / "s",
            record=True,
            opener=lambda *_a, **_k: Response(),
            sleep=lambda _s: None,
        )
    assert e.value.code == "TRUNCATED_DOWNLOAD" and "received 3 bytes" in str(e.value)
    assert leftovers(tmp_path / "c") == []


def test_truncated_zip_with_honest_length_is_rejected(tmp_path: Path) -> None:
    for served in serve(make_zip(MEMBERS)[:-30], MEMBERS):
        with pytest.raises(PipelineError) as e:
            record(tmp_path, served)
        assert e.value.code == "TRUNCATED_DOWNLOAD"
    assert leftovers(tmp_path / "c") == []


# The bytes to change, counted from the start of a record: the first entry in the archive's list of
# files (flags 8 and 9, unpacked size 24, name 46), or the end record, which says where that list
# starts (16 to 19).
@pytest.mark.parametrize(
    ("signature", "changes"),
    [
        (b"PK\x01\x02", {8: 1}),
        (b"PK\x01\x02", {24: 0}),
        (b"PK\x01\x02", {9: 8, 46: 255}),
        (b"PK\x05\x06", {19: 1}),
    ],
    ids=["encrypted", "claims to be empty", "name is not UTF-8", "wrong start"],
)
def test_an_archive_that_cannot_be_unpacked_is_rejected(
    tmp_path: Path, signature: bytes, changes: dict[int, int]
) -> None:
    payload = bytearray(make_zip(MEMBERS))
    start = payload.index(signature)
    for offset, value in changes.items():
        payload[start + offset] = value
    for served in serve(bytes(payload), MEMBERS):
        with pytest.raises(PipelineError) as e:
            record(tmp_path, served)
        assert e.value.code == "TRUNCATED_DOWNLOAD"
    assert leftovers(tmp_path / "c") == [] and not (tmp_path / "s" / "sk.json").exists()


def test_an_archive_that_unpacks_to_too_much_is_refused(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr("cantre_pipeline.acquire.MAX_UNPACKED_BYTES", 1_000)
    members = {**MEMBERS, "NRWN_SK_2_0_STATION.dbf": bytes(1_000)}
    for served in serve(make_zip(members), members):
        with pytest.raises(PipelineError) as e:
            record(tmp_path, served)
        assert e.value.code == "UNSAFE_ARCHIVE"
    assert leftovers(tmp_path / "c") == [] and not (tmp_path / "s" / "sk.json").exists()


def test_an_archive_of_too_many_files_and_folders_is_refused(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    members = {**MEMBERS, "a/b/readme.txt": b""}  # one more file, in two folders
    monkeypatch.setattr("cantre_pipeline.acquire.MAX_MEMBERS", len(MEMBERS) + 2)
    for served in serve(make_zip(members), members):
        with pytest.raises(PipelineError) as e:
            record(tmp_path, served)
        assert e.value.code == "UNSAFE_ARCHIVE"
        assert leftovers(tmp_path / "c") == [] and not (tmp_path / "s" / "sk.json").exists()
        monkeypatch.setattr("cantre_pipeline.acquire.MAX_MEMBERS", len(MEMBERS) + 3)
        assert record(tmp_path, served)[0].sha256 == served.sha256


def test_an_archive_that_python_unpacks_without_a_limit_is_rejected(tmp_path: Path) -> None:
    for served in serve(make_zip(MEMBERS, zipfile.ZIP_BZIP2), MEMBERS):
        with pytest.raises(PipelineError) as e:
            record(tmp_path, served)
        assert e.value.code == "TRUNCATED_DOWNLOAD"
    assert leftovers(tmp_path / "c") == [] and not (tmp_path / "s" / "sk.json").exists()


def test_a_member_is_unpacked_only_as_far_as_it_declares(tmp_path: Path) -> None:
    # The limit counts the declared sizes, so a member that holds more must not get past it.
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("NRWN_SK_2_0_TRACK.dbf", bytes(20_000_000))
    payload = buf.getvalue().replace(struct.pack("<L", 20_000_000), struct.pack("<L", 10))
    for served in serve(payload, {}):
        tracemalloc.start()
        with pytest.raises(PipelineError) as e:
            record(tmp_path, served)
        peak = tracemalloc.get_traced_memory()[1]
        tracemalloc.stop()
        assert e.value.code == "TRUNCATED_DOWNLOAD"  # the checksum is that of all 20 MB
        assert peak < 10_000_000
    assert leftovers(tmp_path / "c") == []


def test_every_recorded_source_is_within_the_limits() -> None:
    for path in SOURCES.glob("*.json"):
        rec = load_source(SOURCES, path.stem)
        assert rec.contentLength <= MAX_DOWNLOAD_BYTES, path.name
        assert sum(m.size for m in rec.members) <= MAX_UNPACKED_BYTES, path.name
        assert len(rec.members) <= MAX_MEMBERS, path.name


def test_non_utf8_prj_is_schema_drift(tmp_path: Path) -> None:
    members = {**MEMBERS, "NRWN_SK_2_0_TRACK.prj": b"\xff\xfe\x00bad"}
    for served in serve(make_zip(members), members):
        with pytest.raises(PipelineError) as e:
            record(tmp_path, served)
        assert e.value.code == "SCHEMA_DRIFT"


def test_short_extraction_is_detected_in_record_mode(
    tmp_path: Path, served_zip: Served, monkeypatch: pytest.MonkeyPatch
) -> None:
    import cantre_pipeline.acquire as mod

    real = mod._write_member

    def skip_dbf(target: Path, data: bytes) -> None:
        if target.suffix != ".dbf":
            real(target, data)

    monkeypatch.setattr(mod, "_write_member", skip_dbf)
    with pytest.raises(PipelineError) as e:
        record(tmp_path, served_zip)
    assert e.value.code == "INCOMPLETE_EXTRACTION" and "CANTRE_RAW_DIR" in str(e.value)
    assert not (tmp_path / "s" / "sk.json").exists()
    assert not (tmp_path / "c" / served_zip.sha256).exists() and leftovers(tmp_path / "c") == []


def test_record_mode_members_come_from_the_zip_listing(tmp_path: Path, served_zip: Served) -> None:
    rec, _ = record(tmp_path, served_zip)
    assert [(m.name, m.size) for m in rec.members] == [
        (n, len(MEMBERS[n])) for n in sorted(MEMBERS)
    ]


def test_short_extraction_is_detected_in_verify_mode(
    tmp_path: Path, served_zip: Served, monkeypatch: pytest.MonkeyPatch
) -> None:
    import cantre_pipeline.acquire as mod

    rec, extracted = record(tmp_path, served_zip)
    shutil.rmtree(extracted)  # an intact folder would be used as it is
    real = mod._write_member
    monkeypatch.setattr(
        mod, "_write_member", lambda t, d: None if t.suffix == ".shp" else real(t, d)
    )
    with pytest.raises(PipelineError) as e:
        acquire(
            "sk", cache_dir=tmp_path / "c", sources_dir=tmp_path / "s", opener=served_zip.opener
        )
    assert e.value.code == "INCOMPLETE_EXTRACTION" and "CANTRE_RAW_DIR" in str(e.value)
    assert rec.members  # the recorded list was non-empty, so the shortfall was real


def test_verify_mode_rejects_stale_recorded_members(tmp_path: Path, served_zip: Served) -> None:
    stale = (Member("NRWN_SK_2_0_TRACK.shp", 1, "0" * 64),)
    write_source(tmp_path / "s", served_zip.record_with(members=stale))
    with pytest.raises(PipelineError) as e:
        acquire(
            "sk", cache_dir=tmp_path / "c", sources_dir=tmp_path / "s", opener=served_zip.opener
        )
    assert e.value.code == "INCOMPLETE_EXTRACTION" and "1 recorded" in str(e.value)


def test_write_failure_names_cantre_raw_dir_and_path_length(
    tmp_path: Path, served_zip: Served, monkeypatch: pytest.MonkeyPatch
) -> None:
    import cantre_pipeline.acquire as mod

    def boom(_t: Path, _d: bytes) -> None:
        raise OSError("path too long")

    monkeypatch.setattr(mod, "_write_member", boom)
    with pytest.raises(PipelineError) as e:
        record(tmp_path, served_zip)
    assert e.value.code == "INCOMPLETE_EXTRACTION"
    assert "CANTRE_RAW_DIR" in str(e.value) and "-character path" in str(e.value)
    assert leftovers(tmp_path / "c") == []


def test_corrupt_file_copy_is_detected(
    tmp_path: Path, served_csv: Served, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(shutil, "copyfile", lambda _s, d: Path(d).write_bytes(b"junk"))
    with pytest.raises(PipelineError) as e:
        record(tmp_path, served_csv, "tc-gci")
    assert e.value.code == "INCOMPLETE_EXTRACTION"


def test_files_unreadable_at_final_path_are_detected(
    tmp_path: Path, served_zip: Served, monkeypatch: pytest.MonkeyPatch
) -> None:
    import cantre_pipeline.acquire as mod

    real = mod._members_of
    # Simulate a path limit that only bites after staging is renamed to <cache>/<sha256>.
    monkeypatch.setattr(
        mod, "_members_of", lambda d: real(d) if d.name.startswith(".stage-") else ()
    )
    with pytest.raises(PipelineError) as e:
        record(tmp_path, served_zip)
    assert e.value.code == "INCOMPLETE_EXTRACTION" and "CANTRE_RAW_DIR" in str(e.value)
    assert not (tmp_path / "c" / served_zip.sha256).exists()
