"""Check for the LoRA helper. Run from the repo root: python backend/tests/lora_helper_check.py"""

import importlib.util
import pathlib
import sys
import tempfile

import torch
import torch.nn as nn

ROOT = pathlib.Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location("lora_helper", ROOT / "backend/model/lora_helper.py")
lh = importlib.util.module_from_spec(spec)
spec.loader.exec_module(lh)


class Attn(nn.Module):
    def __init__(self, d=16):
        super().__init__()
        self.q_linear = nn.Linear(d, d, bias=False)
        self.v_linear = nn.Linear(d, d, bias=False)
        self.out_linear = nn.Linear(d, d, bias=False)

    def forward(self, x):
        return self.out_linear(self.q_linear(x) + self.v_linear(x))


class Toy(nn.Module):
    def __init__(self):
        super().__init__()
        self.blocks = nn.ModuleList([Attn(), Attn()])

    def forward(self, x):
        for b in self.blocks:
            x = b(x)
        return x


torch.manual_seed(0)
x = torch.randn(4, 5, 16)
results = {}

m = Toy()
y_before = m(x).detach().clone()
results["wraps 3 layers x 2 blocks"] = lh.attach(m, rank=4, alpha=8.0) == 6
results["zero init keeps output unchanged"] = torch.allclose(m(x).detach(), y_before, atol=1e-6)

base_ids = [p for name, p in m.named_parameters() if ".base." in name]
results["base weights frozen"] = all(not p.requires_grad for p in base_ids)
results["only lora weights trainable"] = all(
    ".lora_" in name for name, p in m.named_parameters() if p.requires_grad)

base_before = [p.detach().clone() for p in base_ids]
opt = torch.optim.SGD(lh.trainable_params(m), lr=0.1)
m(x).pow(2).mean().backward()
opt.step()
opt.zero_grad()
results["training step moves adapter"] = any(
    (p.detach() != 0).any().item() for name, p in m.named_parameters() if ".lora_b" in name)
results["training step leaves base unchanged"] = all(
    torch.equal(a, b.detach()) for a, b in zip(base_ids, base_before))

state = lh.adapter_state(m)
results["adapter holds only lora keys"] = len(state) == 12 and all(".lora_" in k for k in state)

m2 = Toy()
lh.attach(m2, rank=4, alpha=8.0)
lh.load_adapter(m2, state)
results["adapter loads onto a fresh base"] = torch.allclose(m2(x).detach(), m(x).detach(), atol=1e-6)

with tempfile.TemporaryDirectory() as d:
    asleep = lh.gate(d)[0]
    (pathlib.Path(d) / "companion_model.pth").write_bytes(b"x")
    (pathlib.Path(d) / "tokenizer_vocab.json").write_text("{}")
    awake = lh.gate(d)[0]
results["gate asleep without snapshot"] = asleep is False
results["gate awake with snapshot"] = awake is True

for k, v in results.items():
    print("PASS" if v else "FAIL", k)
print("ALL PASS" if all(results.values()) else "SOME FAIL")
sys.exit(0 if all(results.values()) else 1)
