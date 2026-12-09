"""
ACCD-FULLSTACK-CONTRACT-GATE
Verifies backend FastAPI routes & Pydantic schemas against frontend api()/fetch() calls.
"""
from __future__ import annotations

import ast
import re
from pathlib import Path
from typing import Any, Dict, List, Optional, Set, Tuple


_ROUTE_RX = re.compile(
    r"""@(?:router|app)\.(get|post|put|patch|delete)\(\s*["']([^"']+)["']""",
    re.IGNORECASE,
)
_PREFIX_RX = re.compile(r"""APIRouter\([^)]*prefix\s*=\s*["']([^"']+)["']""")
_JS_API_RX = re.compile(
    r"""\bapi\(\s*[`"']([^`"']+)[`"']\s*(?:,\s*["'](GET|POST|PUT|PATCH|DELETE)["'])?(?:\s*,\s*\{([^}]*)\})?""",
    re.IGNORECASE | re.DOTALL,
)
_JS_FETCH_RX = re.compile(
    r"""\bfetch\(\s*(?:_apiBase\(\)\s*\+\s*|API_BASE\s*\+\s*)?[`"']([^`"']+)[`"']\s*,\s*\{([\s\S]*?)\}\)""",
    re.IGNORECASE,
)


def _normalize_path(path: str) -> str:
    p = str(path or "").split("?")[0].strip()
    p = re.sub(r"\$\{[^}]+\}", "{param}", p)
    p = re.sub(r"\{[^}]+\}", "{param}", p)
    if len(p) > 1 and p.endswith("/"):
        p = p[:-1]
    return p


def _extract_pydantic_models(py_src: str) -> Dict[str, Set[str]]:
    models: Dict[str, Set[str]] = {}
    try:
        tree = ast.parse(py_src)
    except SyntaxError:
        return models
    for node in ast.walk(tree):
        if isinstance(node, ast.ClassDef):
            bases = [getattr(b, "id", "") for b in node.bases]
            if "BaseModel" in bases:
                required: Set[str] = set()
                for item in node.body:
                    if isinstance(item, ast.AnnAssign) and isinstance(item.target, ast.Name):
                        if item.value is None or (
                            isinstance(item.value, ast.Constant) and item.value.value is Ellipsis
                        ):
                            required.add(item.target.id)
                models[node.name] = required
    return models


def extract_backend_contracts(py_sources: List[str]) -> Dict[str, Any]:
    routes: Dict[Tuple[str, str], Dict[str, Any]] = {}
    for src in py_sources:
        prefix = ""
        pm = _PREFIX_RX.search(src)
        if pm:
            prefix = pm.group(1).rstrip("/")
        models = _extract_pydantic_models(src)
        for m in _ROUTE_RX.finditer(src):
            method = m.group(1).upper()
            raw_path = m.group(2)
            full_path = f"{prefix}{raw_path}" if prefix and not raw_path.startswith(prefix) else raw_path
            norm = _normalize_path(full_path)
            tail = src[m.end(): m.end() + 400]
            req_fields: Set[str] = set()
            for model_name, fields in models.items():
                if re.search(rf":\s*{re.escape(model_name)}\b", tail):
                    req_fields = fields
                    break
            routes[(method, norm)] = {
                "raw_path": full_path,
                "required_fields": req_fields,
            }
    return {"routes": routes}


def extract_frontend_calls(js_sources: List[str]) -> List[Dict[str, Any]]:
    calls: List[Dict[str, Any]] = []
    for src in js_sources:
        for m in _JS_API_RX.finditer(src):
            raw_path = m.group(1)
            if not raw_path.startswith("/"):
                continue
            method = (m.group(2) or "GET").upper()
            body_blob = m.group(3) or ""
            keys = set(re.findall(r"([A-Za-z_][A-Za-z0-9_]*)\s*:", body_blob))
            for token in body_blob.split(","):
                t = token.strip()
                if re.match(r"^[A-Za-z_][A-Za-z0-9_]*$", t):
                    keys.add(t)
            calls.append({
                "raw_path": raw_path,
                "norm_path": _normalize_path(raw_path),
                "method": method,
                "keys": keys,
            })
        for m in _JS_FETCH_RX.finditer(src):
            raw_path = m.group(1)
            if not raw_path.startswith("/"):
                continue
            opts = m.group(2) or ""
            mm = re.search(r"""method\s*:\s*["'](GET|POST|PUT|PATCH|DELETE)["']""", opts, re.I)
            method = mm.group(1).upper() if mm else "GET"
            jm = re.search(r"JSON\.stringify\(\s*\{([^}]*)\}", opts, re.S)
            keys = set(re.findall(r"([A-Za-z_][A-Za-z0-9_]*)\s*:", jm.group(1))) if jm else set()
            calls.append({
                "raw_path": raw_path,
                "norm_path": _normalize_path(raw_path),
                "method": method,
                "keys": keys,
            })
    return calls


def verify_fullstack_contract(
    py_sources: List[str],
    js_sources: List[str],
    repo_dir: Optional[Path] = None,
) -> Dict[str, Any]:
    """
    Compare generated/modified frontend calls against backend routes (generated + repo).
    Returns {"ok": bool, "errors": List[str], "checked_calls": int}.
    """
    all_py = list(py_sources or [])
    if repo_dir and repo_dir.exists():
        for p in repo_dir.rglob("*.py"):
            if ".git" not in p.parts:
                try:
                    all_py.append(p.read_text(encoding="utf-8", errors="ignore"))
                except Exception:
                    pass

    contracts = extract_backend_contracts(all_py)
    routes = contracts["routes"]
    calls = extract_frontend_calls(js_sources or [])

    if not routes or not calls:
        return {"ok": True, "errors": [], "checked_calls": len(calls)}

    errors: List[str] = []
    known_paths = {norm for (_, norm) in routes.keys()}

    for call in calls:
        method = call["method"]
        norm = call["norm_path"]
        raw = call["raw_path"]
        if (method, norm) not in routes:
            if norm in known_paths:
                allowed = [m for (m, p) in routes.keys() if p == norm]
                errors.append(
                    f"HTTP method mismatch on '{raw}': frontend uses {method}, backend expects {', '.join(allowed)}"
                )
            else:
                errors.append(
                    f"Missing backend route for frontend call '{method} {raw}'"
                )
            continue

        req_fields = routes[(method, norm)]["required_fields"]
        if req_fields and call["keys"]:
            missing = sorted(req_fields - call["keys"])
            if missing:
                errors.append(
                    f"Payload contract mismatch on '{method} {raw}': missing required fields {missing}"
                )

    return {
        "ok": len(errors) == 0,
        "errors": errors,
        "checked_calls": len(calls),
    }
