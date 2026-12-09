"""
Accodite Default Tools
======================
Concrete tools registered on ToolRegistry.

Pairs (added incrementally):
    1. fs.read_file            / fs.write_file
    2. fs.list_dir             / fs.glob
    3. ts.parse                / ts.symbols
    4. lsp.diagnostics         / lsp.symbols
    5. build.compile           / build.lint
    6. test.run                / sandbox.verify
    7. doc.pdf.create          / archive.zip.create
    8. web.http.get            / web.http.post

Every tool:
    - role-checked before dispatch
    - sandboxed to workspace root (path traversal refused)
    - traced via ToolRegistry
"""
from __future__ import annotations
import os
import fnmatch
from pathlib import Path
from typing import Any, Dict, List, Optional

from agent.tools import ToolRegistry, ToolSpec, ToolCall, ToolResult


# ============================================================================
# PATH GUARD
# ============================================================================

class WorkspaceGuard:
    """Refuses paths that escape the workspace root."""

    def __init__(self, root: str):
        self.root = Path(root).resolve()

    def resolve(self, path: str) -> Path:
        p = (self.root / (path or "")).resolve()
        try:
            p.relative_to(self.root)
        except ValueError:
            raise PermissionError(f"path escapes workspace: {path}")
        return p


# ============================================================================
# FACTORY
# ============================================================================

# ============================================================================
# ACCD-CLI-AGENT-PARITY — repo.acd.rootcheck, repo.acd.grep, repo.gh.sync
# ============================================================================
def _accd_resolve_repo_ctx(args: dict, ctx: dict):
    import os, json
    from pathlib import Path
    repo = str((args or {}).get("repo") or (ctx or {}).get("repo") or "").strip()
    scope = str((args or {}).get("scope") or (ctx or {}).get("scope") or "").strip().lower()
    org_id = (args or {}).get("org_id") or (ctx or {}).get("org_id")
    if not scope:
        scope = "org" if org_id else "user"
    owner = str(org_id if scope == "org" and org_id else ((ctx or {}).get("owner_phone") or (ctx or {}).get("user_phone") or "default")).strip()
    if owner.startswith("org:"):
        owner = owner[4:]
    elif owner.startswith("user:"):
        owner = owner[5:]
    sandbox_root = Path(os.getenv("ACCD_SANDBOX_ROOT", "/tmp/accd_sandbox"))
    repo_dir = sandbox_root / scope / owner / repo if repo else None
    return repo, scope, owner, repo_dir

def _tool_acd_rootcheck(args: dict, ctx: dict) -> dict:
    import json
    repo, scope, owner, repo_dir = _accd_resolve_repo_ctx(args, ctx)
    if not repo or repo_dir is None:
        return {"ok": False, "error": "repo name is required"}
    on_disk = repo_dir.exists() and repo_dir.is_dir()
    gsp_file = repo_dir / ".gsp.json"
    meta = {}
    if gsp_file.exists():
        try:
            meta = json.loads(gsp_file.read_text(encoding="utf-8"))
        except Exception:
            meta = {}
    expected_row = None
    try:
        from gsp_chain import content_place_from_name
        place = content_place_from_name(repo, "en")
        expected_row = place.get("start_row")
    except Exception:
        pass
    files = [str(p.relative_to(repo_dir)) for p in repo_dir.rglob("*") if p.is_file() and ".git" not in p.parts] if on_disk else []
    start_row = meta.get("start_row")
    issues = []
    if not on_disk:
        issues.append("repo directory missing on disk")
    if not meta:
        issues.append(".gsp.json missing")
    if expected_row and start_row and int(start_row) != int(expected_row):
        issues.append(f"start_row mismatch: {start_row} != {expected_row}")
    return {
        "ok": on_disk and len(issues) == 0,
        "repo": repo,
        "scope": scope,
        "on_disk": on_disk,
        "start_row": start_row,
        "expected_start_row": expected_row,
        "repo_uid": meta.get("repo_uid", ""),
        "files": len(files),
        "sample_files": files[:25],
        "issues": issues,
    }

def _tool_acd_grep(args: dict, ctx: dict) -> dict:
    import re
    pattern = str((args or {}).get("pattern") or (args or {}).get("query") or "").strip()
    subpath = str((args or {}).get("path") or "").strip().lstrip("/")
    if not pattern:
        return {"ok": False, "error": "pattern is required"}
    repo, scope, owner, repo_dir = _accd_resolve_repo_ctx(args, ctx)
    if not repo or repo_dir is None or not repo_dir.exists():
        return {"ok": False, "error": f"repo '{repo}' not found on disk"}
    target = (repo_dir / subpath).resolve() if subpath else repo_dir.resolve()
    if not str(target).startswith(str(repo_dir.resolve())):
        return {"ok": False, "error": "path escapes repo root"}
    matches = []
    rx = re.compile(re.escape(pattern), re.IGNORECASE)
    for fpath in sorted(target.rglob("*") if target.is_dir() else [target]):
        if not fpath.is_file() or ".git" in fpath.parts:
            continue
        try:
            text = fpath.read_text(encoding="utf-8", errors="ignore")
        except Exception:
            continue
        rel = str(fpath.relative_to(repo_dir))
        for lineno, line in enumerate(text.splitlines(), 1):
            if rx.search(line):
                matches.append({"file": rel, "line": lineno, "text": line.strip()[:160]})
                if len(matches) >= 50:
                    break
        if len(matches) >= 50:
            break
    return {"ok": True, "repo": repo, "scope": scope, "pattern": pattern, "count": len(matches), "matches": matches}

def _tool_gh_sync(args: dict, ctx: dict) -> dict:
    import subprocess
    message = str((args or {}).get("message") or "ai gh sync snapshot").strip()
    repo, scope, owner, repo_dir = _accd_resolve_repo_ctx(args, ctx)
    if not repo or repo_dir is None or not repo_dir.exists():
        return {"ok": False, "error": f"repo '{repo}' not found on disk"}
    git_out = ""
    if (repo_dir / ".git").exists():
        try:
            subprocess.run(["git", "add", "-A"], cwd=str(repo_dir), check=False, capture_output=True, timeout=30)
            c = subprocess.run(["git", "commit", "-m", message], cwd=str(repo_dir), check=False, capture_output=True, text=True, timeout=30)
            p = subprocess.run(["git", "push"], cwd=str(repo_dir), check=False, capture_output=True, text=True, timeout=60)
            git_out = ((c.stdout or "") + "\n" + (p.stdout or p.stderr or "")).strip()
        except Exception as e:
            git_out = f"git sync note: {e}"
    # Place updated repo summary onto owner's MemoryGrid under ns:codespace
    gsp_info = {}
    try:
        from memory.grid_namespaces import place_ns_object
        grid = (ctx or {}).get("grid")
        if grid is not None:
            gsp_info = place_ns_object(
                grid,
                ns="codespace",
                object_name=repo,
                description=message,
                text=f"Repo {repo} synced ({scope}): {message}",
                owner_phone_uid=owner,
                workspace_id=(ctx or {}).get("workspace_id"),
            )
    except Exception as e:
        gsp_info = {"note": str(e)}
    return {
        "ok": True,
        "repo": repo,
        "scope": scope,
        "message": message,
        "git_output": git_out[:500],
        "gsp_placement": gsp_info,
    }


def build_registry(
    *,
    root: str = ".",
    tracer=None,
    role_lookup=None,
    sandbox=None,
) -> ToolRegistry:
    reg = ToolRegistry(tracer=tracer, role_lookup=role_lookup)
    guard = WorkspaceGuard(root)
    ctx = {"root": root, "guard": guard, "sandbox": sandbox}

    # ---------------------------------------------------------------
    # PAIR 1: fs.read_file / fs.write_file
    # ---------------------------------------------------------------

    @reg.tool(
        name="fs.read_file",
        category="fs",
        description="Read a file inside the workspace.",
        mutating=False,
    )
    def fs_read_file(path: str, encoding: str = "utf-8") -> Dict[str, Any]:
        p = ctx["guard"].resolve(path)
        if not p.exists() or not p.is_file():
            raise FileNotFoundError(f"no such file: {path}")
        text = p.read_text(encoding=encoding)
        return {
            "path": str(p.relative_to(ctx["guard"].root)),
            "size": len(text),
            "content": text,
        }

    @reg.tool(
        name="fs.write_file",
        category="fs",
        description="Write a file inside the workspace.",
        mutating=True,
    )
    def fs_write_file(path: str, content: str, encoding: str = "utf-8") -> Dict[str, Any]:
        p = ctx["guard"].resolve(path)
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(content or "", encoding=encoding)
        return {
            "path": str(p.relative_to(ctx["guard"].root)),
            "size": len(content or ""),
        }

    # ---------------------------------------------------------------
    # PAIR 2: fs.list_dir / fs.glob
    # ---------------------------------------------------------------

    @reg.tool(
        name="fs.list_dir",
        category="fs",
        description="List entries in a workspace directory (non-recursive).",
        mutating=False,
    )
    def fs_list_dir(path: str = ".", show_hidden: bool = False) -> Dict[str, Any]:
        p = ctx["guard"].resolve(path or ".")
        if not p.exists() or not p.is_dir():
            raise NotADirectoryError(f"no such directory: {path}")
        entries = []
        for child in sorted(p.iterdir()):
            if not show_hidden and child.name.startswith("."):
                continue
            try:
                st = child.stat()
            except OSError:
                continue
            entries.append({
                "name": child.name,
                "kind": "dir" if child.is_dir() else "file",
                "size": st.st_size if child.is_file() else None,
            })
        return {
            "path": str(p.relative_to(ctx["guard"].root)) or ".",
            "count": len(entries),
            "entries": entries,
        }

    @reg.tool(
        name="fs.glob",
        category="fs",
        description="Glob workspace paths (supports ** via recursive=True).",
        mutating=False,
    )
    def fs_glob(
        pattern: str,
        recursive: bool = True,
        limit: int = 500,
    ) -> Dict[str, Any]:
        p = ctx["guard"].resolve(".")
        pattern = (pattern or "").strip() or "*"
        if pattern.startswith("/"):
            raise PermissionError("absolute patterns are not allowed")
        # BADPAT: reject any path traversal in the pattern
        parts = pattern.replace("\\", "/").split("/")
        if any(seg == ".." for seg in parts):
            raise PermissionError("parent-directory patterns are not allowed")
        matches = []
        if recursive:
            for path in p.rglob(pattern):
                try:
                    path.relative_to(ctx["guard"].root)
                except ValueError:
                    continue
                matches.append(path.relative_to(ctx["guard"].root).as_posix())
                if len(matches) >= limit:
                    break
        else:
            for path in p.glob(pattern):
                try:
                    path.relative_to(ctx["guard"].root)
                except ValueError:
                    continue
                matches.append(path.relative_to(ctx["guard"].root).as_posix())
                if len(matches) >= limit:
                    break
        return {
            "pattern": pattern,
            "recursive": bool(recursive),
            "count": len(matches),
            "matches": sorted(matches),
        }

    # ---------------------------------------------------------------
    # PAIR 3: ts.parse / ts.symbols
    # ---------------------------------------------------------------

    @reg.tool(
        name="ts.parse",
        category="ts",
        description="Parse a file with tree-sitter (falls back to ast / regex).",
        mutating=False,
    )
    def ts_parse(path: str) -> Dict[str, Any]:
        from tree_sitter.parser import parse_file
        p = ctx["guard"].resolve(path)
        if not p.exists() or not p.is_file():
            raise FileNotFoundError(f"no such file: {path}")
        source = p.read_text(encoding="utf-8", errors="replace")
        res = parse_file(str(p.relative_to(ctx["guard"].root)), source)
        return res.as_dict()

    @reg.tool(
        name="ts.symbols",
        category="ts",
        description="Extract symbols from a workspace file.",
        mutating=False,
    )
    def ts_symbols(
        path: str,
        kind: str = "",
        limit: int = 500,
    ) -> Dict[str, Any]:
        from tree_sitter.parser import parse_file
        p = ctx["guard"].resolve(path)
        if not p.exists() or not p.is_file():
            raise FileNotFoundError(f"no such file: {path}")
        source = p.read_text(encoding="utf-8", errors="replace")
        res = parse_file(str(p.relative_to(ctx["guard"].root)), source)
        syms = [s.as_dict() for s in res.symbols]
        if kind:
            syms = [s for s in syms if s.get("kind") == kind]
        return {
            "path": str(p.relative_to(ctx["guard"].root)),
            "lang": res.lang,
            "backend": res.backend,
            "ok": res.ok,
            "count": len(syms[:limit]),
            "symbols": syms[:limit],
        }

    # ---------------------------------------------------------------
    # PAIR 4: lsp.diagnostics / lsp.symbols
    # ---------------------------------------------------------------

    @reg.tool(
        name="lsp.diagnostics",
        category="lsp",
        description="Run LSP diagnostics on a workspace file (fallback: compiler_gate).",
        mutating=False,
    )
    def lsp_diagnostics(path: str) -> Dict[str, Any]:
        from lsp.manager import LSPManager
        p = ctx["guard"].resolve(path)
        if not p.exists() or not p.is_file():
            raise FileNotFoundError(f"no such file: {path}")
        source = p.read_text(encoding="utf-8", errors="replace")
        mgr = ctx.get("lsp")
        if mgr is None:
            mgr = LSPManager()
            ctx["lsp"] = mgr
        diags = mgr.diagnose(
            root=str(ctx["guard"].root),
            path=str(p.relative_to(ctx["guard"].root)),
            source=source,
        )
        return {
            "path": str(p.relative_to(ctx["guard"].root)),
            "backend": mgr.last_backend,
            "count": len(diags),
            "errors": [d.as_dict() for d in diags if d.severity == "error"],
            "warnings": [d.as_dict() for d in diags if d.severity == "warning"],
        }

    @reg.tool(
        name="lsp.symbols",
        category="lsp",
        description="Symbol view of a file (currently delegates to tree_sitter).",
        mutating=False,
    )
    def lsp_symbols(
        path: str,
        kind: str = "",
        limit: int = 500,
    ) -> Dict[str, Any]:
        from tree_sitter.parser import parse_file
        p = ctx["guard"].resolve(path)
        if not p.exists() or not p.is_file():
            raise FileNotFoundError(f"no such file: {path}")
        source = p.read_text(encoding="utf-8", errors="replace")
        res = parse_file(str(p.relative_to(ctx["guard"].root)), source)
        syms = [s.as_dict() for s in res.symbols]
        if kind:
            syms = [s for s in syms if s.get("kind") == kind]
        return {
            "path": str(p.relative_to(ctx["guard"].root)),
            "backend": "tree-sitter",
            "count": len(syms[:limit]),
            "symbols": syms[:limit],
        }

    # ---------------------------------------------------------------
    # PAIR 5: build.compile / build.lint  (SANDBOXPATH FIX applied)
    # ---------------------------------------------------------------

    @reg.tool(
        name="build.compile",
        category="build",
        description="Compile-check a file in the sandbox.",
        mutating=False,
    )
    def build_compile(
        path: str,
        lang: str = "python",
        timeout_s: int = 15,
    ) -> Dict[str, Any]:
        from sandbox.runner import SandboxRunner
        p = ctx["guard"].resolve(path)
        if not p.exists() or not p.is_file():
            raise FileNotFoundError(f"no such file: {path}")

        rel = str(p.relative_to(ctx["guard"].root))
        source = p.read_text(encoding="utf-8", errors="replace")

        runner = ctx.get("sandbox")
        if runner is None:
            runner = SandboxRunner(prefer="subprocess", timeout_s=timeout_s)
            ctx["sandbox"] = runner

        if lang == "python":
            extra = {rel: source}
            wrapped = (
                "import py_compile\n"
                f"py_compile.compile({rel!r}, doraise=True)\n"
                "print('compile-ok')\n"
            )
            res = runner.run_code(
                source=wrapped, filename="_accd_compile_check.py",
                lang="python", extra_files=extra,
            )
        else:
            res = runner.run_code(source=source, filename=rel, lang=lang)

        return {
            "path": rel,
            "lang": lang,
            "ok": res.ok,
            "exit_code": res.exit_code,
            "stdout": res.stdout[-2000:],
            "stderr": res.stderr[-2000:],
            "duration_s": res.duration_s,
            "timed_out": res.timed_out,
        }

    @reg.tool(
        name="build.lint",
        category="build",
        description="Lint a file (py_compile fallback for python).",
        mutating=False,
    )
    def build_lint(
        path: str,
        lang: str = "python",
        timeout_s: int = 15,
    ) -> Dict[str, Any]:
        from sandbox.runner import SandboxRunner
        p = ctx["guard"].resolve(path)
        if not p.exists() or not p.is_file():
            raise FileNotFoundError(f"no such file: {path}")

        rel = str(p.relative_to(ctx["guard"].root))
        source = p.read_text(encoding="utf-8", errors="replace")

        runner = ctx.get("sandbox")
        if runner is None:
            runner = SandboxRunner(prefer="subprocess", timeout_s=timeout_s)
            ctx["sandbox"] = runner

        if lang != "python":
            return {
                "path": rel, "lang": lang,
                "ok": True, "skipped": True,
                "reason": f"lint not implemented for {lang}",
                "findings": [],
            }

        extra = {rel: source}
        wrapper = (
            "import py_compile\n"
            f"py_compile.compile({rel!r}, doraise=True)\n"
            "print('lint-fallback-compile-ok')\n"
        )
        res = runner.run_code(
            source=wrapper, filename="_accd_lint_check.py",
            lang="python", extra_files=extra,
        )

        findings = []
        if res.stderr.strip():
            for line in res.stderr.strip().splitlines()[-20:]:
                findings.append({"message": line})

        return {
            "path": rel,
            "lang": lang,
            "ok": res.ok,
            "exit_code": res.exit_code,
            "stdout": res.stdout[-2000:],
            "stderr": res.stderr[-2000:],
            "duration_s": res.duration_s,
            "findings": findings,
        }

    # ---------------------------------------------------------------
    # PAIR 6: test.run / sandbox.verify
    # ---------------------------------------------------------------

    @reg.tool(
        name="test.run",
        category="test",
        description="Run a workspace file as a test target in the sandbox.",
        mutating=False,
    )
    def test_run(
        path: str,
        lang: str = "python",
        timeout_s: int = 20,
    ) -> Dict[str, Any]:
        from sandbox.runner import SandboxRunner
        p = ctx["guard"].resolve(path)
        if not p.exists() or not p.is_file():
            raise FileNotFoundError(f"no such file: {path}")

        rel = str(p.relative_to(ctx["guard"].root))
        source = p.read_text(encoding="utf-8", errors="replace")

        runner = ctx.get("sandbox")
        if runner is None:
            runner = SandboxRunner(prefer="subprocess", timeout_s=timeout_s)
            ctx["sandbox"] = runner

        res = runner.run_code(source=source, filename=rel, lang=lang)
        return {
            "path": rel,
            "lang": lang,
            "ok": res.ok,
            "exit_code": res.exit_code,
            "stdout": res.stdout[-4000:],
            "stderr": res.stderr[-4000:],
            "duration_s": res.duration_s,
            "timed_out": res.timed_out,
        }

    @reg.tool(
        name="sandbox.verify",
        category="sandbox",
        description="Run the 6-stage verification pipeline on a file.",
        mutating=False,
    )
    def sandbox_verify(
        path: str,
        lang: str = "python",
        run_tests: bool = True,
        run_security: bool = True,
    ) -> Dict[str, Any]:
        from verification.pipeline import VerificationPipeline
        p = ctx["guard"].resolve(path)
        if not p.exists() or not p.is_file():
            raise FileNotFoundError(f"no such file: {path}")

        rel = str(p.relative_to(ctx["guard"].root))
        source = p.read_text(encoding="utf-8", errors="replace")

        pipe = ctx.get("pipeline")
        if pipe is None:
            pipe = VerificationPipeline(
                root=str(ctx["guard"].root),
                stop_on_first_failure=True,
            )
            ctx["pipeline"] = pipe

        report = pipe.verify(
            path=rel, source=source, lang=lang,
            run_tests=run_tests, run_security=run_security,
        )
        return {
            "path": rel,
            "lang": lang,
            "ok": report.ok,
            "stopped_at": report.stopped_at,
            "stages": [s.as_dict() for s in report.stages],
        }

    # ---------------------------------------------------------------
    # PAIR 7: doc.pdf.create / archive.zip.create
    # ---------------------------------------------------------------

    @reg.tool(
        name="doc.pdf.create",
        category="doc",
        description="Create a PDF from text (reportlab if available, minimal fallback).",
        mutating=True,
    )
    def doc_pdf_create(
        output: str,
        content: str,
        title: str = "",
    ) -> Dict[str, Any]:
        p = ctx["guard"].resolve(output)
        p.parent.mkdir(parents=True, exist_ok=True)

        text_lines = (content or "").splitlines() or [""]
        try:
            from reportlab.lib.pagesizes import A4
            from reportlab.pdfgen import canvas
            c = canvas.Canvas(str(p), pagesize=A4)
            w, h = A4
            y = h - 40
            if title:
                c.setFont("Helvetica-Bold", 14)
                c.drawString(40, y, title[:80])
                y -= 24
            c.setFont("Helvetica", 10)
            for line in text_lines:
                if y < 40:
                    c.showPage()
                    c.setFont("Helvetica", 10)
                    y = h - 40
                c.drawString(40, y, line[:110])
                y -= 14
            c.save()
            engine = "reportlab"
        except ImportError:
            # minimal valid PDF (single page, plain text)
            escaped = (content or "").replace("(", "\\(").replace(")", "\\)")
            body = f"BT /F1 12 Tf 40 780 Td ({escaped[:2000]}) Tj ET"
            pdf = (
                b"%PDF-1.4\n"
                b"1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n"
                b"2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n"
                b"3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]"
                b"/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj\n"
                + f"4 0 obj<</Length {len(body)}>>stream\n".encode()
                + body.encode()
                + b"\nendstream endobj\n"
                b"5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj\n"
                b"xref\n0 6\n0000000000 65535 f \n"
                b"trailer<</Size 6/Root 1 0 R>>\nstartxref\n0\n%%EOF\n"
            )
            p.write_bytes(pdf)
            engine = "minimal"

        return {
            "path": str(p.relative_to(ctx["guard"].root)),
            "size": p.stat().st_size,
            "engine": engine,
            "lines": len(text_lines),
        }

    @reg.tool(
        name="archive.zip.create",
        category="archive",
        description="Create a ZIP from workspace files (zip-slip protected).",
        mutating=True,
    )
    def archive_zip_create(
        output: str,
        sources: List[str],
        compression: str = "deflate",
    ) -> Dict[str, Any]:
        import zipfile
        p = ctx["guard"].resolve(output)
        p.parent.mkdir(parents=True, exist_ok=True)

        compression_map = {
            "store":   zipfile.ZIP_STORED,
            "deflate": zipfile.ZIP_DEFLATED,
            "bzip2":   zipfile.ZIP_BZIP2,
            "lzma":    zipfile.ZIP_LZMA,
        }
        cmode = compression_map.get(compression, zipfile.ZIP_DEFLATED)

        added = []
        skipped = []
        with zipfile.ZipFile(str(p), "w", compression=cmode) as zf:
            for src in sources or []:
                try:
                    sp = ctx["guard"].resolve(src)
                except PermissionError:
                    skipped.append({"src": src, "reason": "escapes workspace"})
                    continue
                if not sp.exists():
                    skipped.append({"src": src, "reason": "not found"})
                    continue
                if sp.is_file():
                    arc = sp.relative_to(ctx["guard"].root).as_posix()
                    zf.write(str(sp), arcname=arc)
                    added.append(arc)
                elif sp.is_dir():
                    for child in sp.rglob("*"):
                        if child.is_file():
                            arc = child.relative_to(ctx["guard"].root).as_posix()
                            zf.write(str(child), arcname=arc)
                            added.append(arc)

        return {
            "path": str(p.relative_to(ctx["guard"].root)),
            "size": p.stat().st_size,
            "compression": compression,
            "added_count": len(added),
            "added": added[:200],
            "skipped": skipped,
        }

    # ---------------------------------------------------------------
    # PAIR 8: web.http.get / web.http.post
    # ---------------------------------------------------------------

    _web_allow = {"allow_hosts": None}  # None = all HTTPS hosts

    @reg.tool(
        name="web.http.get",
        category="web",
        description="HTTPS GET. HTTP refused unless insecure=True.",
        mutating=False,
    )
    def web_http_get(
        url: str,
        timeout_s: int = 20,
        max_bytes: int = 2_000_000,
        insecure: bool = False,
        headers: Optional[Dict[str, str]] = None,
    ) -> Dict[str, Any]:
        import urllib.request
        import urllib.error

        if not url.startswith("https://"):
            if not insecure:
                raise PermissionError("only HTTPS is allowed (pass insecure=True to override)")
        try:
            req = urllib.request.Request(
                url, headers=headers or {}, method="GET",
            )
            with urllib.request.urlopen(req, timeout=timeout_s) as r:
                raw = r.read(max_bytes + 1)
                truncated = len(raw) > max_bytes
                raw = raw[:max_bytes]
                text = raw.decode("utf-8", errors="replace")
                return {
                    "url": url,
                    "status": getattr(r, "status", None),
                    "content_type": r.headers.get("Content-Type", ""),
                    "bytes": len(raw),
                    "truncated": truncated,
                    "text": text,
                }
        except urllib.error.HTTPError as e:
            return {
                "url": url, "status": e.code, "bytes": 0,
                "truncated": False, "text": "",
                "error": f"HTTP {e.code} {e.reason}",
            }
        except Exception as e:
            raise RuntimeError(f"{type(e).__name__}: {e}")

    @reg.tool(
        name="web.http.post",
        category="web",
        description="HTTPS POST with JSON or raw data.",
        mutating=False,
    )
    def web_http_post(
        url: str,
        json_body: Optional[Dict[str, Any]] = None,
        data: Optional[str] = None,
        timeout_s: int = 20,
        max_bytes: int = 2_000_000,
        insecure: bool = False,
        headers: Optional[Dict[str, str]] = None,
    ) -> Dict[str, Any]:
        import urllib.request
        import urllib.error

        if not url.startswith("https://"):
            if not insecure:
                raise PermissionError("only HTTPS is allowed (pass insecure=True to override)")

        body_bytes = b""
        hdrs = dict(headers or {})
        if json_body is not None:
            import json as _json
            body_bytes = _json.dumps(json_body).encode("utf-8")
            hdrs.setdefault("Content-Type", "application/json")
        elif data is not None:
            body_bytes = str(data).encode("utf-8")

        try:
            req = urllib.request.Request(url, data=body_bytes, headers=hdrs, method="POST")
            with urllib.request.urlopen(req, timeout=timeout_s) as r:
                raw = r.read(max_bytes + 1)
                truncated = len(raw) > max_bytes
                raw = raw[:max_bytes]
                text = raw.decode("utf-8", errors="replace")
                return {
                    "url": url,
                    "status": getattr(r, "status", None),
                    "content_type": r.headers.get("Content-Type", ""),
                    "bytes": len(raw),
                    "truncated": truncated,
                    "text": text,
                }
        except urllib.error.HTTPError as e:
            return {
                "url": url, "status": e.code, "bytes": 0,
                "truncated": False, "text": "",
                "error": f"HTTP {e.code} {e.reason}",
            }
        except Exception as e:
            raise RuntimeError(f"{type(e).__name__}: {e}")

    # ---------------------------------------------------------------
    # PAIR 9: external.dictionary / external.datamuse
    # ---------------------------------------------------------------

    @reg.tool(
        name="external.dictionary",
        category="ext",
        description="Look up a word in the free Dictionary API (keyless).",
        mutating=False,
    )
    def external_dictionary(
        word: str,
        lang: str = "en",
        max_results: int = 3,
    ) -> Dict[str, Any]:
        try:
            from external.external import fetch_dictionary  # type: ignore
        except Exception:
            from external import fetch_dictionary  # type: ignore
        # tolerate multiple signatures
        try:
            res = fetch_dictionary(word, lang=lang, max_results=max_results)
        except TypeError:
            try:
                res = fetch_dictionary(word, lang)
            except TypeError:
                res = fetch_dictionary(word)
        if isinstance(res, dict):
            return {"word": word, "lang": lang, "ok": True, "data": res}
        if isinstance(res, list):
            return {"word": word, "lang": lang, "ok": True, "entries": res[:max_results]}
        return {"word": word, "lang": lang, "ok": True, "raw": str(res)[:4000]}

    @reg.tool(
        name="external.datamuse",
        category="ext",
        description="Datamuse word relations (ml/rel_syn/rel_ant/sp/sl/sug). Keyless.",
        mutating=False,
    )
    def external_datamuse(
        query: str,
        op: str = "ml",
        max_results: int = 10,
    ) -> Dict[str, Any]:
        try:
            from external.datamuse import fetch_datamuse
        except Exception:
            from datamuse import fetch_datamuse  # fallback
        return fetch_datamuse(query, op=op, max_results=max_results)


    @reg.tool(name="fs.eof_append", category="fs", description="Append text at EOF to a workspace file.", mutating=True)
    def fs_eof_append(path: str, content: str, encoding: str = "utf-8", newline: bool = True):
        sp = ctx["guard"].resolve(path)
        sp.parent.mkdir(parents=True, exist_ok=True)
        text = content or ""
        if newline and text and not text.endswith("\n"):
            text += "\n"
        with open(sp, "a", encoding=encoding) as f:
            f.write(text)
        return {"path": str(sp.relative_to(ctx["guard"].root)), "appended": len(text), "size": sp.stat().st_size}

    @reg.tool(name="debug.traceback_format", category="debug", description="Format a traceback for console display.", mutating=False)
    def debug_traceback_format(message: str = "", exc_type: str = "Error"):
        import traceback as tb
        return {"traceback": f"{exc_type}: {message}\n" + "".join(tb.format_stack()[-6:-1])}

    @reg.tool(name="project.trace", category="project", description="Append project trace event (name, uid, room_type).", mutating=True)
    def project_trace(project_name: str, project_uid: str = "", room_type: str = "", note: str = ""):
        import json, time
        log = ctx["guard"].root / ".accd_project_trace.jsonl"
        evt = {"ts": time.time(), "project_name": project_name, "project_uid": project_uid, "room_type": room_type, "note": note}
        with open(log, "a", encoding="utf-8") as f:
            f.write(json.dumps(evt) + "\n")
        return {"ok": True, "event": evt}

    @reg.tool(name="project.pin", category="project", description="Pin project/repo by name+uid for team reach.", mutating=True)
    def project_pin(project_name: str, project_uid: str = "", room_type: str = "repo"):
        import json
        pins = ctx["guard"].root / ".accd_pins.json"
        data = []
        if pins.is_file():
            try: data = json.loads(pins.read_text(encoding="utf-8"))
            except Exception: data = []
        if not isinstance(data, list): data = []
        entry = {"name": project_name, "uid": project_uid, "room_type": room_type}
        data = [e for e in data if not (e.get("name")==project_name and e.get("room_type")==room_type)]
        data.insert(0, entry)
        pins.write_text(json.dumps(data[:50], indent=2), encoding="utf-8")
        return {"ok": True, "pins": data[:20]}

    @reg.tool(name="docs.team_open", category="doc", description="Open doc by name under parent repo|room (uid optional check).", mutating=False)
    def docs_team_open(doc_name: str, doc_uid: str = "", parent_type: str = "repo", parent_id: str = ""):
        try:
            from docs_store import get_document
            return get_document(parent_type, parent_id, doc_name)
        except Exception as e:
            return {"ok": False, "error": f"{type(e).__name__}: {e}"}


    # ---------------------------------------------------------------
    # ACCD: schedule / alarm / grid namespaces (owner instance)
    # ---------------------------------------------------------------

    @reg.tool(
        name="grid.ns.place",
        category="grid",
        description="Place object on owner MemoryGrid namespace (dbase|sheets|collabsheet|presentations|codespace|schedule|workflow).",
        mutating=True,
    )
    def grid_ns_place(
        ns: str,
        object_name: str,
        description: str = "",
        text: str = "",
        org_id: str = "",
        user_id: str = "",
        user_phone: str = "",
        org_phone: str = "",
        workspace_id: str = "",
    ) -> Dict[str, Any]:
        from memory.grid_ns_api import place_ns_object
        return place_ns_object(
            ns=ns,
            object_name=object_name,
            text=text or description or object_name,
            description=description,
            user_id=user_id,
            org_id=org_id,
            user_phone=user_phone,
            org_phone=org_phone,
            workspace_id=workspace_id,
        )

    @reg.tool(
        name="grid.ns.list",
        category="grid",
        description="List or monitor owner-grid namespaces (ns or all/monitor).",
        mutating=False,
    )
    def grid_ns_list(
        ns: str = "dbase",
        org_id: str = "",
        user_id: str = "",
        user_phone: str = "",
        org_phone: str = "",
        workspace_id: str = "",
    ) -> Dict[str, Any]:
        from memory.grid_ns_api import list_ns
        return list_ns(
            ns=ns,
            user_id=user_id,
            org_id=org_id,
            user_phone=user_phone,
            org_phone=org_phone,
            workspace_id=workspace_id,
        )

    @reg.tool(
        name="schedule.add",
        category="schedule",
        description="Add a schedule/calendar entry onto ns:schedule on the owner grid.",
        mutating=True,
    )
    def schedule_add(
        title: str,
        when: str = "",
        note: str = "",
        org_id: str = "",
        user_id: str = "",
        user_phone: str = "",
        org_phone: str = "",
        workspace_id: str = "",
    ) -> Dict[str, Any]:
        body = f"SCHEDULE\ntitle: {title}\nwhen: {when}\nnote: {note}".strip()
        from memory.grid_ns_api import place_ns_object
        # object names must start with a letter
        safe = "".join(ch for ch in (title or "event") if ch.isalnum() or ch in " _-")[:48].strip() or "Event"
        if safe[0].isdigit():
            safe = "E" + safe
        return place_ns_object(
            ns="schedule",
            object_name=safe.replace(" ", "_"),
            text=body,
            description=note or when or title,
            user_id=user_id,
            org_id=org_id,
            user_phone=user_phone,
            org_phone=org_phone,
            workspace_id=workspace_id,
        )

    @reg.tool(
        name="schedule.list",
        category="schedule",
        description="List schedule entries from ns:schedule on the owner grid.",
        mutating=False,
    )
    def schedule_list(
        org_id: str = "",
        user_id: str = "",
        user_phone: str = "",
        org_phone: str = "",
        workspace_id: str = "",
    ) -> Dict[str, Any]:
        from memory.grid_ns_api import list_ns
        return list_ns(
            ns="schedule",
            user_id=user_id,
            org_id=org_id,
            user_phone=user_phone,
            org_phone=org_phone,
            workspace_id=workspace_id,
        )

    @reg.tool(
        name="dbase.place",
        category="grid",
        description="Create/update a DBase record (name + description) on ns:dbase.",
        mutating=True,
    )
    def dbase_place(
        object_name: str,
        description: str = "",
        text: str = "",
        org_id: str = "",
        user_id: str = "",
        user_phone: str = "",
        org_phone: str = "",
        workspace_id: str = "",
    ) -> Dict[str, Any]:
        from memory.grid_ns_api import place_ns_object
        return place_ns_object(
            ns="dbase",
            object_name=object_name,
            text=text or description or object_name,
            description=description,
            user_id=user_id,
            org_id=org_id,
            user_phone=user_phone,
            org_phone=org_phone,
            workspace_id=workspace_id,
        )

    @reg.tool(
        name="dbase.list",
        category="grid",
        description="List DBase records on owner grid ns:dbase.",
        mutating=False,
    )
    def dbase_list(
        org_id: str = "",
        user_id: str = "",
        user_phone: str = "",
        org_phone: str = "",
        workspace_id: str = "",
    ) -> Dict[str, Any]:
        from memory.grid_ns_api import list_ns
        return list_ns(
            ns="dbase",
            user_id=user_id,
            org_id=org_id,
            user_phone=user_phone,
            org_phone=org_phone,
            workspace_id=workspace_id,
        )


    @reg.tool(
        name="alarm.set",
        category="schedule",
        description="Record an alarm/reminder on ns:schedule (grid only; not phone OS alarm).",
        mutating=True,
    )
    def alarm_set(
        time_spec: str,
        label: str = "alarm",
        org_id: str = "",
        user_id: str = "",
        user_phone: str = "",
        org_phone: str = "",
        workspace_id: str = "",
    ) -> Dict[str, Any]:
        body = f"ALARM\ntime: {time_spec}\nlabel: {label}\nstatus: recorded"
        safe = "".join(ch for ch in (label or "alarm") if ch.isalnum() or ch in " _-")[:40].strip() or "Alarm"
        if safe[0].isdigit():
            safe = "A" + safe
        from memory.grid_ns_api import place_ns_object
        out = place_ns_object(
            ns="schedule",
            object_name=("Alarm_" + safe).replace(" ", "_"),
            text=body,
            description=f"{label} @ {time_spec}",
            user_id=user_id,
            org_id=org_id,
            user_phone=user_phone,
            org_phone=org_phone,
            workspace_id=workspace_id,
        )
        if isinstance(out, dict):
            out["device_alarm"] = False
            out["note"] = "Stored on owner grid; device OS alarm not triggered from server."
        return out

    @reg.tool(
        name="followup.remember",
        category="schedule",
        description="Remember a task/follow-up on ns:workflow for later recall.",
        mutating=True,
    )
    def followup_remember(
        task: str,
        due: str = "",
        note: str = "",
        org_id: str = "",
        user_id: str = "",
        user_phone: str = "",
        org_phone: str = "",
        workspace_id: str = "",
    ) -> Dict[str, Any]:
        body = f"FOLLOWUP\ntask: {task}\ndue: {due}\nnote: {note}".strip()
        safe = "".join(ch for ch in (task or "Task") if ch.isalnum() or ch in " _-")[:48].strip() or "Task"
        if safe[0].isdigit():
            safe = "T" + safe
        from memory.grid_ns_api import place_ns_object
        return place_ns_object(
            ns="workflow",
            object_name=("Followup_" + safe).replace(" ", "_"),
            text=body,
            description=note or due or task,
            user_id=user_id,
            org_id=org_id,
            user_phone=user_phone,
            org_phone=org_phone,
            workspace_id=workspace_id,
        )

    @reg.tool(
        name="followup.list",
        category="schedule",
        description="List remembered follow-ups from ns:workflow.",
        mutating=False,
    )
    def followup_list(
        org_id: str = "",
        user_id: str = "",
        user_phone: str = "",
        org_phone: str = "",
        workspace_id: str = "",
    ) -> Dict[str, Any]:
        from memory.grid_ns_api import list_ns
        return list_ns(
            ns="workflow",
            user_id=user_id,
            org_id=org_id,
            user_phone=user_phone,
            org_phone=org_phone,
            workspace_id=workspace_id,
        )


    @reg.tool(
        name="sheets.place",
        category="doc",
        description="Place a SheetS object (name+description+optional media meta) on ns:sheets.",
        mutating=True,
    )
    def sheets_place(
        object_name: str,
        description: str = "",
        text: str = "",
        media_type: str = "",
        filename: str = "",
        payload_ref: str = "",
        org_id: str = "",
        user_id: str = "",
        user_phone: str = "",
        org_phone: str = "",
        workspace_id: str = "",
    ) -> Dict[str, Any]:
        from memory.grid_ns_api import place_ns_object
        return place_ns_object(
            ns="sheets",
            object_name=object_name,
            text=text or description,
            description=description,
            media_type=media_type,
            filename=filename,
            payload_ref=payload_ref,
            user_id=user_id,
            org_id=org_id,
            user_phone=user_phone,
            org_phone=org_phone,
            workspace_id=workspace_id,
        )

    @reg.tool(
        name="sheets.list",
        category="doc",
        description="List/search SheetS objects on owner grid (lookup by name/description/media).",
        mutating=False,
    )
    def sheets_list(
        q: str = "",
        org_id: str = "",
        user_id: str = "",
        user_phone: str = "",
        org_phone: str = "",
        workspace_id: str = "",
    ) -> Dict[str, Any]:
        from memory.grid_ns_api import list_ns
        return list_ns(
            ns="sheets",
            q=q,
            user_id=user_id,
            org_id=org_id,
            user_phone=user_phone,
            org_phone=org_phone,
            workspace_id=workspace_id,
        )


    @reg.tool(
        name="sheets.import_office",
        category="doc",
        description="Import Excel/CSV from url or payload_ref into Accodite SheetS.",
        mutating=True,
    )
    def sheets_import_office(
        doc_name: str,
        url: str = "",
        payload_ref: str = "",
        description: str = "",
        filename: str = "",
        org_id: str = "",
        user_id: str = "",
        user_phone: str = "",
        org_phone: str = "",
        workspace_id: str = "",
    ) -> Dict[str, Any]:
        from memory.office_import import import_spreadsheet
        from memory.grid_ns_api import place_ns_object
        parsed = import_spreadsheet(url=url or "", payload_ref=payload_ref or "", filename=filename or "")
        cells = parsed.get("cells") or {}
        # ACCD-WIRE-FT-SHEETS-IMPORT: compact cell text for FineTuner
        sample = []
        for i, (ck, cv) in enumerate(cells.items()):
            if i >= 64:
                break
            v = cv.get("v") if isinstance(cv, dict) else cv
            if v is not None and str(v).strip():
                sample.append(f"{ck}={v}")
        cell_blob = " ".join(sample)[:3500]
        place = place_ns_object(
            ns="sheets",
            object_name=doc_name,
            text=(
                f"import {parsed.get('format')} cells={len(cells)} "
                f"rows={parsed.get('n_rows')} cols={parsed.get('n_cols')} "
                f"{cell_blob}"
            ),
            description=description,
            media_type="spreadsheet",
            filename=filename,
            payload_ref=payload_ref or url,
            user_id=user_id,
            org_id=org_id,
            user_phone=user_phone,
            org_phone=org_phone,
            workspace_id=workspace_id,
            extra={
                "n_rows": parsed.get("n_rows"),
                "n_cols": parsed.get("n_cols"),
                "sheet_names": parsed.get("sheet_names"),
            },
        )
        return {
            "ok": True,
            "parsed": {
                "format": parsed.get("format"),
                "cell_count": len(cells),
                "sheet_names": parsed.get("sheet_names"),
            },
            "place": place,
        }


    

    # ACCD-AST-FASTAPI-TOOLS
    @reg.tool(
        name="code.ast_scrape",
        category="code",
        description="Python AST scrape: imports, classes, functions, FastAPI routes, Depends injections.",
        mutating=False,
    )
    def code_ast_scrape(path: str = "", source: str = "", max_nodes: int = 400):
        import ast
        from pathlib import Path as _P
        src = source or ""
        if path and not src:
            fp = _P(path)
            if not fp.is_file():
                return {"ok": False, "error": f"not a file: {path}"}
            src = fp.read_text(encoding="utf-8", errors="replace")
        if not src.strip():
            return {"ok": False, "error": "empty source"}
        try:
            tree = ast.parse(src)
        except SyntaxError as e:
            return {"ok": False, "error": f"SyntaxError: {e}", "lineno": e.lineno}
        imports, functions, classes, routes, depends = [], [], [], [], []
        for i, node in enumerate(ast.walk(tree)):
            if i > int(max_nodes):
                break
            if isinstance(node, (ast.Import, ast.ImportFrom)):
                if isinstance(node, ast.Import):
                    for a in node.names:
                        imports.append({"kind": "import", "name": a.name, "as": a.asname})
                else:
                    mod = node.module or ""
                    for a in node.names:
                        imports.append({
                            "kind": "from",
                            "module": mod,
                            "name": a.name,
                            "as": a.asname,
                            "level": getattr(node, "level", 0),
                        })
            elif isinstance(node, ast.FunctionDef) or isinstance(node, ast.AsyncFunctionDef):
                args = [a.arg for a in node.args.args]
                decos = []
                for d in node.decorator_list:
                    try:
                        decos.append(ast.unparse(d) if hasattr(ast, "unparse") else type(d).__name__)
                    except Exception:
                        decos.append(type(d).__name__)
                entry = {
                    "name": node.name,
                    "args": args,
                    "lineno": node.lineno,
                    "async": isinstance(node, ast.AsyncFunctionDef),
                    "decorators": decos,
                }
                functions.append(entry)
                # FastAPI route-ish decorators
                for d in decos:
                    ds = str(d)
                    if any(x in ds for x in (".get(", ".post(", ".put(", ".patch(", ".delete(", "APIRouter")):
                        routes.append({"handler": node.name, "decorator": ds, "lineno": node.lineno})
                # Depends in defaults
                for default in list(node.args.defaults) + list(getattr(node.args, "kw_defaults", []) or []):
                    if default is None:
                        continue
                    try:
                        u = ast.unparse(default) if hasattr(ast, "unparse") else ""
                    except Exception:
                        u = ""
                    if "Depends" in u:
                        depends.append({"handler": node.name, "expr": u, "lineno": node.lineno})
            elif isinstance(node, ast.ClassDef):
                classes.append({"name": node.name, "lineno": node.lineno, "bases": [
                    (ast.unparse(b) if hasattr(ast, "unparse") else getattr(b, "id", type(b).__name__))
                    for b in node.bases
                ]})
        return {
            "ok": True,
            "path": path or None,
            "imports": imports[:200],
            "functions": functions[:200],
            "classes": classes[:100],
            "fastapi_routes": routes[:100],
            "depends": depends[:100],
        }

    @reg.tool(
        name="code.ast_inject",
        category="code",
        description="Safe AST patch: insert import or function stub into a Python file (no exec).",
        mutating=True,
    )
    def code_ast_inject(
        path: str,
        mode: str = "append_function",
        name: str = "new_helper",
        body: str = "    pass\n",
        import_stmt: str = "",
        after_import: bool = True,
    ):
        """
        mode:
          - ensure_import: add import_stmt if missing
          - append_function: append def name(...): body if name missing
          - ensure_depends_param: report-only unless simple pattern (returns plan)
        Never executes user code. Writes source only.
        """
        import ast
        from pathlib import Path as _P
        fp = _P(path)
        if not fp.is_file():
            return {"ok": False, "error": f"not a file: {path}"}
        src = fp.read_text(encoding="utf-8", errors="replace")
        try:
            tree = ast.parse(src)
        except SyntaxError as e:
            return {"ok": False, "error": f"SyntaxError: {e}", "lineno": e.lineno}
        mode = (mode or "").strip().lower()
        if mode == "ensure_import":
            stmt = (import_stmt or "").strip()
            if not stmt:
                return {"ok": False, "error": "import_stmt required"}
            if stmt in src:
                return {"ok": True, "changed": False, "reason": "already present"}
            # insert after last import
            lines = src.splitlines(keepends=True)
            last_imp = 0
            for i, line in enumerate(lines):
                s = line.lstrip()
                if s.startswith("import ") or s.startswith("from "):
                    last_imp = i + 1
            if not stmt.endswith("\n"):
                stmt = stmt + "\n"
            lines.insert(last_imp if after_import else 0, stmt)
            new_src = "".join(lines)
            try:
                ast.parse(new_src)
            except SyntaxError as e:
                return {"ok": False, "error": f"patch SyntaxError: {e}"}
            fp.write_text(new_src, encoding="utf-8")
            return {"ok": True, "changed": True, "path": str(fp), "mode": mode}

        if mode == "append_function":
            fn = (name or "new_helper").strip()
            for node in tree.body:
                if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)) and node.name == fn:
                    return {"ok": True, "changed": False, "reason": f"function {fn} exists"}
            block = body if body.startswith(" ") or body.startswith("\t") else ("    " + body)
            if not block.endswith("\n"):
                block = block + "\n"
            chunk = f"\n\ndef {fn}():\n{block}"
            new_src = src.rstrip() + chunk + "\n"
            try:
                ast.parse(new_src)
            except SyntaxError as e:
                return {"ok": False, "error": f"patch SyntaxError: {e}"}
            fp.write_text(new_src, encoding="utf-8")
            return {"ok": True, "changed": True, "path": str(fp), "mode": mode, "name": fn}

        if mode == "ensure_depends_param":
            # analysis only: list handlers missing Depends-style params
            missing = []
            for node in tree.body:
                if not isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
                    continue
                decos = []
                for d in node.decorator_list:
                    try:
                        decos.append(ast.unparse(d) if hasattr(ast, "unparse") else "")
                    except Exception:
                        decos.append("")
                is_route = any(
                    any(x in str(d) for x in (".get(", ".post(", ".put(", ".delete("))
                    for d in decos
                )
                if not is_route:
                    continue
                args = [a.arg for a in node.args.args if a.arg not in ("self", "cls")]
                missing.append({
                    "handler": node.name,
                    "lineno": node.lineno,
                    "args": args,
                    "decorators": decos,
                    "hint": "add param with Depends(...) in signature when injecting services",
                })
            return {"ok": True, "changed": False, "mode": mode, "route_handlers": missing}

        return {"ok": False, "error": f"unknown mode: {mode}"}

    @reg.tool(
        name="code.fastapi_di_scan",
        category="code",
        description="Scan Python for FastAPI dependency injection patterns (Depends, security, yield deps).",
        mutating=False,
    )
    def code_fastapi_di_scan(path: str = "", source: str = ""):
        import ast
        import re as _re
        from pathlib import Path as _P
        src = source or ""
        if path and not src:
            fp = _P(path)
            if not fp.is_file():
                return {"ok": False, "error": f"not a file: {path}"}
            src = fp.read_text(encoding="utf-8", errors="replace")
        patterns = {
            "Depends": len(_re.findall(r"\bDepends\s*\(", src)),
            "Annotated_Depends": len(_re.findall(r"Annotated\s*\[.*Depends", src)),
            "Security": len(_re.findall(r"\bSecurity\s*\(", src)),
            "yield_dependency": len(_re.findall(r"yield\s+", src)),
            "APIRouter": len(_re.findall(r"\bAPIRouter\s*\(", src)),
            "app_include_router": len(_re.findall(r"include_router\s*\(", src)),
        }
        scrape = code_ast_scrape(path=path, source=src)
        return {
            "ok": True,
            "path": path or None,
            "pattern_counts": patterns,
            "depends_exprs": (scrape or {}).get("depends") if isinstance(scrape, dict) else [],
            "routes": (scrape or {}).get("fastapi_routes") if isinstance(scrape, dict) else [],
            "di_notes": [
                "Prefer Depends(get_db) or Annotated[Session, Depends(get_db)]",
                "Yield dependencies for setup/teardown (db session)",
                "Inject get_current_user via Depends on protected routes",
                "Do not hard-code globals for request-scoped services",
            ],
        }




    # ACCD-ONCALL-TOOLS
    _ONCALL_JOBS = {}

    @reg.tool(
        name="oncall.start",
        category="oncall",
        description="Start a job lifecycle (coding/import/build/ast). Returns job_id.",
        mutating=True,
    )
    def oncall_start(job: str = "generic", note: str = "", room_id: str = "", workspace_id: str = ""):
        import time, uuid
        jid = "job_" + uuid.uuid4().hex[:12]
        _ONCALL_JOBS[jid] = {
            "id": jid,
            "job": job,
            "note": note,
            "room_id": room_id or workspace_id,
            "status": "running",
            "started": time.time(),
            "log": [],
        }
        return {"ok": True, "job_id": jid, "status": "running", "job": job}

    @reg.tool(
        name="oncall.report",
        category="oncall",
        description="Append a progress line to an oncall job.",
        mutating=True,
    )
    def oncall_report(job_id: str, message: str = "", level: str = "info"):
        import time
        j = _ONCALL_JOBS.get(job_id)
        if not j:
            return {"ok": False, "error": "unknown job_id"}
        j["log"].append({"t": time.time(), "level": level, "message": message})
        return {"ok": True, "job_id": job_id, "status": j["status"], "log_len": len(j["log"])}

    @reg.tool(
        name="oncall.complete",
        category="oncall",
        description="Mark oncall job complete or failed.",
        mutating=True,
    )
    def oncall_complete(job_id: str, ok: bool = True, summary: str = ""):
        import time
        j = _ONCALL_JOBS.get(job_id)
        if not j:
            return {"ok": False, "error": "unknown job_id"}
        j["status"] = "done" if ok else "failed"
        j["ended"] = time.time()
        j["summary"] = summary
        return {"ok": True, "job_id": job_id, "status": j["status"], "summary": summary}

    @reg.tool(
        name="oncall.status",
        category="oncall",
        description="Read oncall job status and recent log.",
        mutating=False,
    )
    def oncall_status(job_id: str = ""):
        if not job_id:
            return {"ok": True, "jobs": list(_ONCALL_JOBS.keys())}
        j = _ONCALL_JOBS.get(job_id)
        if not j:
            return {"ok": False, "error": "unknown job_id"}
        return {"ok": True, "job": j}


    reg.register(
        name="repo.acd.rootcheck",
        description="Verify GSP .gsp.json integrity, start_row, repo_uid, and file manifest in a user or team repo.",
        parameters={"repo": "string", "scope": "user|org (optional)"},
        handler=_tool_acd_rootcheck,
        hitl=False,
    )
    reg.register(
        name="repo.acd.grep",
        description="Search code and files inside a user or team repo sandbox root (acd grep).",
        parameters={"repo": "string", "pattern": "string", "path": "string (optional)", "scope": "user|org (optional)"},
        handler=_tool_acd_grep,
        hitl=False,
    )
    reg.register(
        name="repo.gh.sync",
        description="Stage, commit, push to GitHub remote if configured, and snapshot repo onto GSP ns:codespace (gh sync). Requires #hitl# approval.",
        parameters={"repo": "string", "message": "string", "scope": "user|org (optional)"},
        handler=_tool_gh_sync,
        hitl=True,
    )

    return reg
