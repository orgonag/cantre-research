"""Tests for download retries (M4 Task 1): timeouts retry with backoff, hash mismatches never."""

import hashlib
import io
from pathlib import Path
from typing import Any
from urllib.error import HTTPError, URLError

import pytest

from cantre_pipeline.acquire import MAX_ATTEMPTS, SourceRecord, acquire, write_source
from cantre_pipeline.errors import PipelineError
from test_acquire import MEMBERS, make_zip

PAYLOAD = make_zip(MEMBERS)
SHA = hashlib.sha256(PAYLOAD).hexdigest()


class FakeResponse:
    def __init__(self, data: bytes, declared: int | None = None) -> None:
        self._buf = io.BytesIO(data)
        length = len(data) if declared is None else declared
        self.headers = {"Content-Length": str(length), "Last-Modified": "x"}

    def read(self, n: int = -1) -> bytes:
        return self._buf.read(n)

    def __enter__(self) -> "FakeResponse":
        return self

    def __exit__(self, *exc: object) -> None:
        return None


class FlakyOpener:
    """Raises each of ``failures`` in turn, then serves ``data``."""

    def __init__(self, failures: list[BaseException], data: bytes = PAYLOAD) -> None:
        self.failures = list(failures)
        self.data = data
        self.calls = 0

    def __call__(self, request: Any, timeout: float = 0) -> FakeResponse:
        self.calls += 1
        if self.failures:
            raise self.failures.pop(0)
        return FakeResponse(self.data)


def _record(sources: Path, sha: str) -> None:
    base = SourceRecord(
        sourceId="sk",
        kind="zip",
        url="https://example.invalid/sk.zip",
        publisher="p",
        catalogueUrl="c",
        licenceName="l",
        licenceUrl="u",
        httpLastModified=None,
        contentLength=len(PAYLOAD),
        sha256=sha,
        retrievedUtc="2026-01-01T00:00:00Z",
        packageVersion="2.0",
        crsWkt="w",
        metadataMember="m",
        members=(),
    )
    write_source(sources, base)


def test_retry_then_verify(tmp_path: Path) -> None:
    sources, cache = tmp_path / "s", tmp_path / "c"
    opener = FlakyOpener([TimeoutError("t1"), TimeoutError("t2")])
    sleeps: list[float] = []
    rec, _ = acquire(
        "sk", cache_dir=cache, sources_dir=sources, record=True, opener=opener, sleep=sleeps.append
    )
    assert opener.calls == 3 and sleeps == [1, 2]
    assert rec.sha256 == SHA


def test_gives_up_after_max_attempts_with_backoff(tmp_path: Path) -> None:
    opener = FlakyOpener([TimeoutError("t")] * 10)
    sleeps: list[float] = []
    with pytest.raises(PipelineError) as err:
        acquire(
            "sk",
            cache_dir=tmp_path / "c",
            sources_dir=tmp_path / "s",
            record=True,
            opener=opener,
            sleep=sleeps.append,
        )
    assert err.value.code == "DOWNLOAD_FAILED"
    assert opener.calls == MAX_ATTEMPTS == 5 and sleeps == [1, 2, 4, 8]


@pytest.mark.parametrize(
    "error",
    [ConnectionResetError("reset"), URLError(TimeoutError("timed out"))],  # urllib wraps the second
)
def test_connection_error_retries(tmp_path: Path, error: OSError) -> None:
    opener = FlakyOpener([error])
    sleeps: list[float] = []
    acquire(
        "sk",
        cache_dir=tmp_path / "c",
        sources_dir=tmp_path / "s",
        record=True,
        opener=opener,
        sleep=sleeps.append,
    )
    assert opener.calls == 2 and sleeps == [1]


def test_http_error_is_not_retried(tmp_path: Path) -> None:
    err = HTTPError("https://example.invalid/sk.zip", 404, "Not Found", {}, None)  # type: ignore[arg-type]
    opener = FlakyOpener([err])
    sleeps: list[float] = []
    with pytest.raises(PipelineError) as exc:
        acquire(
            "sk",
            cache_dir=tmp_path / "c",
            sources_dir=tmp_path / "s",
            record=True,
            opener=opener,
            sleep=sleeps.append,
        )
    assert exc.value.code == "DOWNLOAD_FAILED"
    assert opener.calls == 1 and sleeps == []


@pytest.mark.parametrize("status", [429, 500, 502, 503, 504])
def test_a_busy_or_failing_server_is_asked_again(tmp_path: Path, status: int) -> None:
    err = HTTPError("https://example.invalid/sk.zip", status, "busy", {}, None)  # type: ignore[arg-type]
    opener = FlakyOpener([err])
    sleeps: list[float] = []
    rec, _ = acquire(
        "sk",
        cache_dir=tmp_path / "c",
        sources_dir=tmp_path / "s",
        record=True,
        opener=opener,
        sleep=sleeps.append,
    )
    assert rec.sha256 == SHA and opener.calls == 2 and sleeps == [1]


def test_a_download_cut_short_is_fetched_again(tmp_path: Path) -> None:
    responses = [FakeResponse(PAYLOAD[:-10], declared=len(PAYLOAD)), FakeResponse(PAYLOAD)]
    sleeps: list[float] = []
    rec, _ = acquire(
        "sk",
        cache_dir=tmp_path / "c",
        sources_dir=tmp_path / "s",
        record=True,
        opener=lambda *_a, **_k: responses.pop(0),
        sleep=sleeps.append,
    )
    assert rec.sha256 == SHA and responses == [] and sleeps == [1]


def test_a_download_that_goes_past_the_limit_is_stopped_and_not_retried(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr("cantre_pipeline.acquire.MAX_DOWNLOAD_BYTES", len(PAYLOAD) - 1)
    opener = FlakyOpener([])
    with pytest.raises(PipelineError) as exc:
        acquire(
            "sk", cache_dir=tmp_path / "c", sources_dir=tmp_path / "s", record=True, opener=opener
        )
    assert exc.value.code == "DOWNLOAD_FAILED" and opener.calls == 1
    assert list((tmp_path / "c").iterdir()) == []  # nothing is kept
    monkeypatch.setattr("cantre_pipeline.acquire.MAX_DOWNLOAD_BYTES", len(PAYLOAD))
    rec, _ = acquire(
        "sk", cache_dir=tmp_path / "c", sources_dir=tmp_path / "s", record=True, opener=opener
    )
    assert rec.sha256 == SHA


def test_hash_mismatch_is_never_retried(tmp_path: Path) -> None:
    sources, cache = tmp_path / "s", tmp_path / "c"
    _record(sources, "0" * 64)
    opener = FlakyOpener([])
    sleeps: list[float] = []
    with pytest.raises(PipelineError) as exc:
        acquire("sk", cache_dir=cache, sources_dir=sources, opener=opener, sleep=sleeps.append)
    assert exc.value.code == "HASH_MISMATCH"
    assert opener.calls == 1 and sleeps == []
