"""Clone TheGuru-main product repos and seed code chunks into the grid."""
from __future__ import annotations
import os
import subprocess
import tempfile
from pathlib import Path
from typing import Any, Dict, List

GURU_CORE_REPOS = [
    "https://github.com/TheGuru-main/lominii",
    "https://github.com/TheGuru-main/shop-near-me",
    "https://github.com/TheGuru-main/Hi-Mate-Messenger",
    "https://github.com/TheGuru-main/GURUINNOVATIONS",
    "https://github.com/TheGuru-main/CoMpaNeoNAccodite1",
]

CODE_EXT = {".py", ".js", ".ts", ".tsx", ".jsx", ".go", ".rs", ".java", ".css", ".html", ".md"}

def _clone(url: str, dest: Path) -> bool:
    if dest.exists():
        return True
    try:
        subprocess.run(
            ["git", "clone", "--depth", "1", url, str(dest)],
            check=True, capture_output=True, timeout=180,
        )
        return True
    except Exception as e:
        print("[guru_core] clone fail", url, type(e).__name__, e)
        return False

def iter_code_chunks(root: Path, *, max_files: int = 80, max_chars: int = 4000) -> List[Dict[str, str]]:
    out: List[Dict[str, str]] = []
    n = 0
    for p in sorted(root.rglob("*")):
        if not p.is_file():
            continue
        if p.suffix.lower() not in CODE_EXT:
            continue
        if any(x in p.parts for x in (".git", "node_modules", "dist", "__pycache__", ".venv")):
            continue
        try:
            text = p.read_text(encoding="utf-8", errors="ignore").strip()
        except Exception:
            continue
        if len(text) < 40:
            continue
        out.append({
            "path": str(p.relative_to(root)),
            "text": text[:max_chars],
            "lang": "code",
        })
        n += 1
        if n >= max_files:
            break
    return out

def seed_guru_codebases_into_grid(grid, *, work_dir: str = None) -> Dict[str, Any]:
    base = Path(work_dir or os.environ.get("ACCD_GURU_SEED_DIR") or (tempfile.gettempdir() + "/accd_guru_seed"))
    base.mkdir(parents=True, exist_ok=True)
    seeded = 0
    repos_ok = 0
    for url in GURU_CORE_REPOS:
        name = url.rstrip("/").split("/")[-1]
        dest = base / name
        if not _clone(url, dest):
            continue
        repos_ok += 1
        for ch in iter_code_chunks(dest):
            body = f"Repo: {name}\nFile: {ch['path']}\n\n{ch['text']}"
            meta = {
                "source_type": "guru_core",
                "repo": name,
                "path": ch["path"],
                "training_eligible": True,
                "curriculum_bucket": "code",
                "sample_weight": 0.25,
            }
            try:
                if hasattr(grid, "add_document"):
                    grid.add_document(body, lang="code", source=f"seed:guru_core:{name}", metadata=meta)
                elif isinstance(grid, dict):
                    grid.setdefault("docs", []).append({"text": body, "lang": "code", "source": f"seed:guru_core:{name}", "metadata": meta})
                seeded += 1
            except Exception as e:
                print("[guru_core] add", type(e).__name__, e)
    return {"ok": True, "repos_ok": repos_ok, "seeded_chunks": seeded, "repos": GURU_CORE_REPOS}
