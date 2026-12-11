"""
ACCD seed Q&A: greetings + compact batch + optional full 25×7 JSONL.
Curriculum weights via training.curriculum.
"""
from __future__ import annotations
import json
from pathlib import Path
from typing import Any, Dict, List, Optional

try:
    from training.curriculum import sample_weight_for_domain, bucket_for_domain
except Exception:
    def sample_weight_for_domain(domain: str) -> float:
        return 1.0
    def bucket_for_domain(domain: str) -> str:
        return "domain_qa"

GREETINGS: List[Dict[str, str]] = [
    {"domain": "greeting", "lang": "en", "room": "general", "time": "morning",
     "question": "hi team", "answer": "Good morning. Ready to build. How can the room help today?"},
    {"domain": "greeting", "lang": "en", "room": "general", "time": "morning",
     "question": "hello", "answer": "Hello. Accodite is online. What should we work on?"},
    {"domain": "greeting", "lang": "en", "room": "general", "time": "evening",
     "question": "hello accodite", "answer": "Good evening. What are we wrapping up or debugging tonight?"},
    {"domain": "greeting", "lang": "en", "room": "general", "time": "any",
     "question": "hey", "answer": "Hey. Say the goal in one line and we start."},
    {"domain": "greeting", "lang": "en", "room": "frontend", "time": "any",
     "question": "center a div", "answer": "Use Flexbox: display: flex; justify-content: center; align-items: center;"},
    {"domain": "greeting", "lang": "en", "room": "frontend", "time": "any",
     "question": "responsive grid css", "answer": "display: grid; grid-template-columns: repeat(auto-fit, minmax(250px, 1fr)); gap: 1rem;"},
    {"domain": "convo", "lang": "en", "room": "general", "time": "any",
     "question": "what can you do", "answer": "Code in the room repo, place docs on the GSP grid, run sandbox checks, and pause on HITL for risky changes."},
    {"domain": "convo", "lang": "en", "room": "team", "time": "any",
     "question": "@AI help", "answer": "Listening in this room only. State the file or task; I plan before mutating shared files."},
]

# High-signal inline batch (always available offline)
SEED_QA_BATCH: List[Dict[str, str]] = [
    {"domain": "software_engineering", "lang": "en",
     "question": "How do you design an idempotent REST POST for DB mutations?",
     "answer": "Clients send a unique Idempotency-Key. Server stores key→response; repeats return the cached result without re-running side effects. Pair with unique constraints and row locks."},
    {"domain": "coding", "lang": "en",
     "question": "Write FNV-1a 32-bit in Python.",
     "answer": "def fnv1a_32(data: bytes) -> int:\n    h = 2166136261\n    for b in data:\n        h = ((h ^ b) * 16777619) & 0xFFFFFFFF\n    return h"},
    {"domain": "gsp_memory_and_retrieval", "lang": "en",
     "question": "How is start_row computed for placement?",
     "answer": "start_row = ((L + S - 1) % 64) + 1 where L is length structure and S is the sum of sequence unit ids (not digit-sum of a joined string). c is unit mod grid columns."},
    {"domain": "rebac_and_identity_governance", "lang": "en",
     "question": "Why separate worker PSTM identity from org grid phone?",
     "answer": "Org phone scopes the tenant grid and rooms. PSTM scopes the speaker. Merging them would leak admin clearance across rooms. REBAC must fail closed."},
    {"domain": "hitl_and_approval_workflows", "lang": "en",
     "question": "When must the agent pause for HITL?",
     "answer": "Before mutating shared team files, schema changes, or external deploy. Show ordered steps, diff summary, and wait for approve; rejection leaves the tree unchanged."},
    {"domain": "task_planning_and_markers", "lang": "en",
     "question": "What does #plan vs #debug require?",
     "answer": "#plan lists milestones and acceptance checks without writes. #debug names file:line first, then the smallest reversible patch and a compile check."},
    {"domain": "codespace_and_sandbox_ops", "lang": "en",
     "question": "What must terminal jobs respect?",
     "answer": "Only the active room-bound repo root. List tree, compile, and fix from stack traces without littering stray scripts outside that root."},
    {"domain": "local_language", "lang": "yo",
     "question": "Báwo ni a ṣe ṣàlàyé ìpamọ́ dátà cloud?",
     "answer": "Ìpamọ́ dátà lórí ayélujára túmọ̀ sí fífi fáìlì pamọ́ lórí àwọn kọ̀mpútà tí a lè rí gbà pẹ̀lú íńtánẹ́ẹ̀tì. Lo password tó lágbára àti ìdánimọ̀ onípele méjì."},
    {"domain": "ai_agents_and_ml", "lang": "en",
     "question": "How do causal masks and KV-cache help streaming?",
     "answer": "Causal masks limit attention to past tokens. Cached keys/values avoid recomputing past layers each step, cutting latency toward linear in new tokens."},
    {"domain": "workspace_and_org_rooms", "lang": "en",
     "question": "How do personal and org rooms differ for AI context?",
     "answer": "Personal brainstorm uses the user instance grid and PSTM. Org team rooms use the org instance; workers never inherit another tenant’s grid."},
]

def qa_to_text(item: Dict[str, str]) -> str:
    q = (item.get("question") or item.get("instruction") or item.get("in") or "").strip()
    a = (item.get("answer") or item.get("response") or item.get("out") or "").strip()
    ctx = (item.get("context") or "").strip()
    rubric = (item.get("rubric") or "").strip()
    parts = [f"Domain: {item.get('domain') or ''} | Lang: {item.get('lang') or 'en'}"]
    if ctx:
        parts.append(f"Context: {ctx}")
    parts.append(f"Instruction: {q}")
    if rubric:
        parts.append(f"Rubric: {rubric}")
    parts.append(f"Response: {a}")
    return "\n\n".join(parts)

def load_qa_jsonl(path) -> List[Dict[str, str]]:
    p = Path(path)
    if not p.is_file():
        return []
    out: List[Dict[str, str]] = []
    for line in p.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line:
            continue
        try:
            rec = json.loads(line)
            if isinstance(rec, dict) and (rec.get("question") or rec.get("instruction") or rec.get("in")):
                out.append(rec)
        except Exception:
            continue
    return out

def default_jsonl_path() -> Path:
    root = Path(__file__).resolve().parents[2]
    return root / "data" / "seed_qa_25x7.jsonl"

def all_qa_records(jsonl_path: Optional[str] = None) -> List[Dict[str, str]]:
    batch = list(GREETINGS) + list(SEED_QA_BATCH)
    path = jsonl_path or str(default_jsonl_path())
    batch.extend(load_qa_jsonl(path))
    # de-dupe by question text
    seen = set()
    uniq = []
    for it in batch:
        k = (it.get("question") or it.get("instruction") or it.get("in") or "").strip().lower()
        if not k or k in seen:
            continue
        seen.add(k)
        uniq.append(it)
    return uniq

def seed_qa_into_grid(grid, *, use_finetuner: bool = True, jsonl_path: str = None) -> Dict[str, Any]:
    batch = all_qa_records(jsonl_path)
    ft = None
    if use_finetuner:
        try:
            from training.fine_tuner_and_weight_scalar import FineTunerAndWeightScalar
            ft = FineTunerAndWeightScalar(memory_grid=grid)
            batch = batch + ft.cross_merge_qa_with_datamixer(batch, max_pairs=24)
        except Exception as e:
            print("[seed_qa] FineTuner skip", e)
    n = 0
    by_bucket: Dict[str, int] = {}
    for item in batch:
        text = qa_to_text(item)
        dom = item.get("domain") or "general"
        w = sample_weight_for_domain(dom)
        b = bucket_for_domain(dom)
        by_bucket[b] = by_bucket.get(b, 0) + 1
        meta = {
            "domain": dom,
            "source_type": "seed_qa",
            "training_eligible": True,
            "curriculum_bucket": b,
            "sample_weight": w,
            "room": item.get("room"),
            "lang": item.get("lang") or "en",
        }
        if ft is not None:
            try:
                cal = ft.process_user_input(text=text, lang=meta["lang"], metadata=meta, store=False)
                tp = ((cal.get("learning_unit") or {}).get("training_parameters") or {})
                if tp.get("sample_weight"):
                    meta["sample_weight"] = float(tp["sample_weight"])
                meta["training_eligible"] = bool(tp.get("training_eligible", True))
            except Exception as e:
                print("[seed_qa] ft", type(e).__name__)
        try:
            if hasattr(grid, "add_document"):
                grid.add_document(text, lang=meta["lang"], source="seed:qa", metadata=meta)
            elif isinstance(grid, dict):
                grid.setdefault("docs", []).append({"text": text, "lang": meta["lang"], "source": "seed:qa", "metadata": meta})
            n += 1
        except Exception as e:
            print("[seed_qa] add", type(e).__name__, e)
    return {"ok": True, "seeded": n, "batch": len(batch), "by_bucket": by_bucket}
