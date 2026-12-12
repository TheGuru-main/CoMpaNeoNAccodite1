"""Snapshot gate check. Standard library only: runs in Termux with python3.

Run from the repo root: python3 backend/tests/lora_gate_check.py
"""

import importlib.util
import pathlib
import sys
import tempfile

ROOT = pathlib.Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location("lora_gate", ROOT / "backend/model/lora_gate.py")
gate_mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(gate_mod)

results = {}
with tempfile.TemporaryDirectory() as d:
    results["asleep when the folder is empty"] = gate_mod.gate(d)[0] is False
    (pathlib.Path(d) / "companion_model.pth").write_bytes(b"x")
    results["still asleep with only the weights"] = gate_mod.gate(d)[0] is False
    (pathlib.Path(d) / "tokenizer_vocab.json").write_text("{}")
    results["awake once both snapshot files exist"] = gate_mod.gate(d)[0] is True
with tempfile.TemporaryDirectory() as d:
    (pathlib.Path(d) / "companion_model.pth").mkdir()
    (pathlib.Path(d) / "tokenizer_vocab.json").write_text("{}")
    results["asleep when a snapshot file is a folder"] = gate_mod.gate(d)[0] is False

for k, v in results.items():
    print("PASS" if v else "FAIL", k)
print("ALL PASS" if all(results.values()) else "SOME FAIL")
sys.exit(0 if all(results.values()) else 1)
