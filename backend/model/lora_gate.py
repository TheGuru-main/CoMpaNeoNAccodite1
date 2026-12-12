"""Snapshot gate for the LoRA helper. Standard library only, so Termux can run its check.

Asleep while the platform snapshot files are missing. Awake once both exist.
"""

from __future__ import annotations

import os
from pathlib import Path

SNAPSHOT_FILES = ("companion_model.pth", "tokenizer_vocab.json")


def snapshot_ready(snapshot_dir: str | os.PathLike) -> bool:
    root = Path(snapshot_dir)
    return all((root / name).is_file() for name in SNAPSHOT_FILES)


def gate(snapshot_dir: str | os.PathLike) -> tuple[bool, str]:
    if snapshot_ready(snapshot_dir):
        return True, "awake: platform snapshot present"
    return False, "asleep: no platform snapshot yet"
