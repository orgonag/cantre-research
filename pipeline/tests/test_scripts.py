"""Tests for the helper scripts in ``pipeline/scripts``: safe output folders, empty results."""

import importlib.util
from pathlib import Path
from types import ModuleType

import pytest

SCRIPTS = Path(__file__).resolve().parents[1] / "scripts"


def load(name: str) -> ModuleType:
    spec = importlib.util.spec_from_file_location(name, SCRIPTS / f"{name}.py")
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


@pytest.mark.parametrize("name", ["make_golden", "make_e2e_fixture"])
def test_a_generator_refuses_a_folder_that_holds_other_files(
    tmp_path: Path, capsys: pytest.CaptureFixture[str], name: str
) -> None:
    notes = tmp_path / "my-notes.txt"
    notes.write_text("keep me", encoding="utf-8")
    assert load(name).main([name, str(tmp_path)]) == 2
    assert notes.read_text(encoding="utf-8") == "keep me"
    assert str(tmp_path) in capsys.readouterr().err


def test_residual_range_of_a_province_without_rejections() -> None:
    range_text = load("measure_residuals").range_text
    assert range_text([]) == "n=0"
    assert range_text([31.5, 26.0]) == "n=2 min_m=26.0 max_m=31.5"
