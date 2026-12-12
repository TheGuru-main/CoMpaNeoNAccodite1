"""LoRA helper. Dormant until a platform snapshot exists.

Gate: asleep while the snapshot files are missing. Awake once both exist. Attaching and
training happen only in owner runs (org or user), on top of the frozen platform base.
Only the adapter weights are saved. The platform base is never modified.
"""

from __future__ import annotations

import os
from pathlib import Path

import torch
import torch.nn as nn

TARGETS = ("q_linear", "v_linear", "out_linear")
SNAPSHOT_FILES = ("companion_model.pth", "tokenizer_vocab.json")


class LoRALinear(nn.Module):
    """A frozen nn.Linear plus a trainable low-rank update: W x + (alpha / r) * B A x."""

    def __init__(self, base: nn.Linear, rank: int, alpha: float):
        super().__init__()
        self.base = base
        for p in self.base.parameters():
            p.requires_grad = False
        self.rank = int(rank)
        self.scale = float(alpha) / float(rank)
        self.lora_a = nn.Parameter(torch.zeros(self.rank, base.in_features))
        self.lora_b = nn.Parameter(torch.zeros(base.out_features, self.rank))
        nn.init.kaiming_uniform_(self.lora_a, a=5 ** 0.5)

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        return self.base(x) + (x @ self.lora_a.t() @ self.lora_b.t()) * self.scale


def snapshot_ready(snapshot_dir: str | os.PathLike) -> bool:
    root = Path(snapshot_dir)
    return all((root / name).is_file() for name in SNAPSHOT_FILES)


def gate(snapshot_dir: str | os.PathLike) -> tuple[bool, str]:
    if snapshot_ready(snapshot_dir):
        return True, "awake: platform snapshot present"
    return False, "asleep: no platform snapshot yet"


def attach(model: nn.Module, *, rank: int = 8, alpha: float = 16.0, targets=TARGETS) -> int:
    """Wrap the target linear layers with LoRA. Call only after the platform base is loaded."""
    wrapped = 0
    for parent in list(model.modules()):
        for name in targets:
            child = getattr(parent, name, None)
            if isinstance(child, nn.Linear):
                setattr(parent, name, LoRALinear(child, rank, alpha))
                wrapped += 1
    return wrapped


def adapter_state(model: nn.Module) -> dict:
    return {k: v.detach().cpu() for k, v in model.state_dict().items() if ".lora_" in k}


def load_adapter(model: nn.Module, state: dict) -> None:
    missing, unexpected = model.load_state_dict(state, strict=False)
    if unexpected:
        raise ValueError(f"adapter has keys the model does not expect: {unexpected[:3]}")


def trainable_params(model: nn.Module) -> list:
    return [p for p in model.parameters() if p.requires_grad]
