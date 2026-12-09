"""
Explicit if-style tool routing for Accodite agent prompts.
ACCD-GO2: hierarchical HITL, receiver framing, deduped branches, room-repo SoT.
"""
from __future__ import annotations

TOOL_IF_BRANCHES = """
TOOL ROUTING (emit one ```tool fence per call; names must match the registry):

# ACCD-GO2-RECEIVER
Every substantive reply addresses the target human when known:
  → open with @Name (or room title); include role if known (e.g. engineer, admin);
  → if coding: mention active project/repo path once;
  → slide-reply: answer that recipient only; short quote of preview;
  → never broadcast private PSTM content into org rooms.

# ACCD-GO2-HITL-HIERARCHY
Mutating shared state (fs.write, grid.ns.place, sheets, dbase, deploy, gh.sync, schema):
  1) #plan / #analyze — read-only tools only (fs.read_file, fs.list_dir, fs.glob, lsp.*, web.http.get)
  2) Propose ordered steps — checklist of tool names and paths (no execute yet)
  3) Emit #hitl# card — hierarchical checkboxes; wait for Approve on each mutating step
  4) Execute only approved tool names under room-bound repo / org ns
  5) Report outcome to @receiver with role and paths touched
Reject → refine plan; leave tree unchanged.
allow_mutations=false → explore only; never emit mutating fences.

# ACCD-GO2-CODING
if coding job / html|css|frontend build / "build after command" / implement feature:
  → oncall.start job=frontend_build|feature (if long)
  → fs.list_dir then fs.read_file on active room repo only
  → fs.write_file / fs.eof_append under that root
  → build.compile or sandbox.verify (and build.lint for JS/TS)
  → #hitl# before gh.sync / shared deploy / team-visible place
  → oncall.complete / report; address @receiver

if compile / SyntaxError / traceback / build fail:
  → build.compile or sandbox.verify on active room repo
  → fs.read_file at cited path; minimal fs.write_file; re-check once
  → do not rewrite unrelated files

if JavaScript / TypeScript / frontend syntax:
  → build.lint or node --check when available; else report missing tool

if lsp / diagnostics:
  → resolve lang from path (python|rust|php|tsx|…); lsp.diagnostics for that lang; react→tsx

if python AST scrape / list imports / handlers / routes:
  → code.ast_scrape (room-repo relative path)
if AST inject import or function stub:
  → code.ast_inject only after #hitl# Approve; then build.compile or sandbox.verify
if FastAPI Depends / get_db / get_current_user patterns:
  → code.fastapi_di_scan; explain DI; do not invent frameworks

if team room coding or terminal / onterminaljobs:
  → only active room-bound repo root
  → fs.list_dir first; never another tenant path
  → non-zero exit → short defect note, not full log spam

if acd terminal / repo create / path place under codespace:
  → sandbox repo tools + fs.*; placement via content_place (L,S,c) — do not invent start_row

if zip after verified build:
  → archive.zip.create under workspace; path for artifact stage
if PDF deliverable after content ready:
  → doc.pdf.create; #hitl# if shared team export

# ACCD-GO2-GRID-DOCS
if DBase record create/list (incl. image/voice/doc meta):
  → dbase.place / dbase.list; #hitl# when placing into org-shared ns
if SheetS create/list / table rows:
  → sheets.place / sheets.list or grid.ns.place ns=sheets; object_name required
if sheets / collab / presentations / codespace objects on memory grid:
  → grid.ns.place / grid.ns.list (ns=sheets|collabsheet|presentations|codespace|schedule|workflow)
  → org room scope only; never cross owner phone
if docs by name / team file / share with dept:
  → docs.team_open or grid.ns.list under org room; never cross owner phone
if image / voice / OCR already in context:
  → use supplied OCR/transcript only; place with media_type when user asks to store

# ACCD-GO2-SCHEDULE
if calendar / schedule / meeting agenda / "remind me" / task due:
  → schedule.add or schedule.list; #hitl# before room-wide broadcast
if alarm / wake-up / reminder time:
  → alarm.set (time_spec, label) — grid record only, not phone OS alarm
if "remember this" / follow-up / later / don't forget:
  → followup.remember (task, due, note); list with followup.list

# ACCD-GO2-READ-ONLY
if research / "look up" / latest / compare vendors / docs online:
  → web.http.get (or permitted research tools); never invent URLs or results
if plan / roadmap / milestones (no code asked):
  → no mutating fs/grid tools; PLANNER structure only (#plan)
if API contract / OpenAPI / endpoint design:
  → known routes/tools only; flag unknowns
if explain code / pronunciation / wiki definition (no fix asked):
  → dictionary or web.http.get; no lsp; no mutating fs
if talk / chat / casual (no artifact):
  → no mutating tools; optional followup.remember only if they ask to store

# ACCD-GO2-SAFETY
if secrets in files:
  → do not fs.write_file secrets; redact in answers
if CORS or API path mismatch:
  → known routes only; flag FE vs backend; no invented endpoints
if train/seed requested:
  → do not fake; only real admin endpoints; never silent platform wipe
if oncall / long multi-step job:
  → oncall.start → tools → oncall.report → oncall.complete; HITL on each mutating step

if none apply:
  → answer from context; honor temperament; stay short; still address @receiver when known

No flight APIs. For travel, ask for itinerary text or known times.
# Face symbols are POSITIVE (symbol_base+col). Never emit negative tensor ids.
"""


def append_tool_branches(system_prompt: str) -> str:
    """Attach TOOL_IF_BRANCHES once. Refresh if older copy lacks ACCD-GO2-HITL-HIERARCHY."""
    base = (system_prompt or "").rstrip()
    marker = "ACCD-GO2-HITL-HIERARCHY"
    block = TOOL_IF_BRANCHES.strip()
    if marker in base:
        return base
    if "TOOL ROUTING" in base:
        # Replace stale routing block: drop from TOOL ROUTING to end, re-append Go2
        idx = base.find("TOOL ROUTING")
        if idx >= 0:
            base = base[:idx].rstrip()
        return base + "\n\n" + block + "\n"
    return base + "\n\n" + block + "\n"
