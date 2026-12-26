"""The two lock files must pin what ``pyproject.toml`` asks for."""

import re
import tomllib
from pathlib import Path

import pytest

PIPELINE = Path(__file__).resolve().parents[1]


@pytest.mark.parametrize(
    ("name", "extras"), [("requirements.txt", []), ("requirements-dev.txt", ["dev"])]
)
def test_a_lock_file_pins_what_the_project_asks_for(name: str, extras: list[str]) -> None:
    config = tomllib.loads((PIPELINE / "pyproject.toml").read_text(encoding="utf-8"))
    asked = config["project"]["dependencies"] + config["dependency-groups"]["build"]
    for extra in extras:
        asked += config["project"]["optional-dependencies"][extra]
    text = (PIPELINE / name).read_text(encoding="utf-8")
    entries = re.findall(r"^(\S+)(?: ; .*)? \\\n((?: {4}.*\n)+)", text, re.MULTILINE)
    direct = [pin for pin, notes in entries if "cantre-pipeline (" in notes]
    assert sorted(direct) == sorted(asked), "run the lock commands in pipeline/README.md again"
