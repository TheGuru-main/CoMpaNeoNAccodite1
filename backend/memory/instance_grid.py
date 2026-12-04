
"""
ACCD-A3-INSTANCE-GRID
Tenant instance grid: org phone or personal phone snapshot.
Seed/train platform grid is NEVER used for user RAG crawl.
Workers share org instance; personal_brainstorm uses user phone instance.
"""
from __future__ import annotations
import os
from pathlib import Path
from typing import Any, Optional

def _root(base: Optional[str] = None) -> Path:
    """Prefer env; else writable local. Never require /var on Termux."""
    if base:
        r = Path(base)
    else:
        env = os.environ.get("ACCD_MEMORY_ROOT") or os.environ.get("ACCD_MODEL_DIR")
        if env:
            r = Path(env)
        else:
            # local / Termux: project-relative or home (not /var)
            candidates = [
                Path.home() / "accd_memory",
                Path.cwd() / "data" / "accd_memory",
                Path("/var/data/accd_memory"),  # Render/prod only if writable
            ]
            r = None
            for c in candidates:
                try:
                    c.mkdir(parents=True, exist_ok=True)
                    test = c / ".write_test"
                    test.write_text("ok", encoding="utf-8")
                    test.unlink(missing_ok=True)
                    r = c
                    break
                except Exception:
                    continue
            if r is None:
                r = Path.home() / "accd_memory"
                r.mkdir(parents=True, exist_ok=True)
    return Path(r) / "instances"

def instance_path(owner_key: str, base: Optional[str] = None) -> Path:
    safe = "".join(c if c.isalnum() or c in "-_" else "_" for c in str(owner_key or "anon"))[:120]
    return _root(base) / safe / "grid.pkl"

def load_instance_grid(owner_key: str, *, create_if_missing: bool = True, base: Optional[str] = None):
    path = instance_path(owner_key, base)
    if path.is_file():
        try:
            from memory.memory_grid import load_grid
        except Exception:
            from memory_grid import load_grid
        return load_grid(str(path))
    if not create_if_missing:
        return None
    # bootstrap from platform snapshot if present, else empty
    try:
        from memory.platform_grid import load_platform_grid
        plat = load_platform_grid(require_docs=False, allow_empty=True)
    except Exception:
        plat = None
    try:
        from memory.memory_grid import MemoryGrid, save_grid, GRID_ROWS, GRID_COLS
    except Exception:
        from memory_grid import MemoryGrid, save_grid
        GRID_ROWS, GRID_COLS = 64, 1331
    if plat is not None and getattr(plat, "documents", None):
        # shallow copy docs into new grid
        g = MemoryGrid(rows=getattr(plat, "rows", GRID_ROWS), cols=getattr(plat, "cols", GRID_COLS))
        try:
            for did, doc in (plat.documents or {}).items():
                if isinstance(doc, dict) and doc.get("text"):
                    g.add_document(
                        doc["text"],
                        lang=doc.get("lang") or doc.get("language") or "en",
                        source=doc.get("source") or "snapshot:platform",
                        metadata=dict(doc.get("metadata") or {}),
                    )
        except Exception as e:
            print("[instance_grid] snapshot copy:", type(e).__name__, e)
            g = MemoryGrid(rows=GRID_ROWS, cols=GRID_COLS)
    else:
        g = MemoryGrid(rows=GRID_ROWS, cols=GRID_COLS)
    path.parent.mkdir(parents=True, exist_ok=True)
    try:
        save_grid(g, str(path))
    except Exception as e:
        print("[instance_grid] save:", type(e).__name__, e)
    return g

def save_instance_grid(owner_key: str, grid, base: Optional[str] = None) -> str:
    path = instance_path(owner_key, base)
    path.parent.mkdir(parents=True, exist_ok=True)
    try:
        from memory.memory_grid import save_grid
    except Exception:
        from memory_grid import save_grid
    return str(save_grid(grid, str(path)))

def resolve_instance_owner(*, phone: str = "", org_phone: str = "", org_id: str = "", room_kind: str = "") -> str:
    """Org rooms -> org_phone; personal -> user phone. Never platform."""
    rk = (room_kind or "").lower()
    if org_phone and rk not in ("personal_brainstorm", "personal", ""):
        return f"org:{org_phone}"
    if org_phone and rk in ("organization", "department", "team", "meeting", "group"):
        return f"org:{org_phone}"
    if phone:
        return f"user:{phone}"
    if org_id:
        return f"orgid:{org_id}"
    return "user:anon"

def crawl_instance_context(query: str, owner_key: str, *, lang: str = "en", limit: int = 24) -> str:
    grid = load_instance_grid(owner_key, create_if_missing=True)
    if grid is None:
        return ""
    try:
        from grid_crawler import crawl_query
    except Exception:
        try:
            from memory.grid_crawler import crawl_query
        except Exception:
            return ""
    try:
        raw = crawl_query(grid, query, lang=lang, limit=limit)
    except Exception as e:
        print("[instance_grid] crawl:", type(e).__name__, e)
        return ""
    candidates = []
    if isinstance(raw, dict):
        candidates = raw.get("candidates") or raw.get("full_query") or []
    elif isinstance(raw, list):
        candidates = raw
    parts, seen = [], set()
    for c in (candidates or [])[:limit]:
        if not isinstance(c, dict):
            continue
        t = (c.get("text") or "").strip()
        doc_id = c.get("doc_id")
        if not t and doc_id is not None and hasattr(grid, "documents"):
            doc = grid.documents.get(int(doc_id)) if not isinstance(doc_id, str) else grid.documents.get(doc_id)
            if isinstance(doc, dict):
                t = (doc.get("text") or "").strip()
        if t and t not in seen:
            seen.add(t)
            parts.append(t[:800])
    return "\n\n".join(parts)
