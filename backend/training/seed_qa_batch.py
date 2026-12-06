"""
ACCD seed Q&A pairs for FineTuner domain weights + MemoryGrid docs.
Stage 1 train can ingest as plain docs; Stage 2 FineTuner uses domain signals.
"""
from __future__ import annotations
from typing import Any, Dict, List, Optional

# Compact high-signal batch (expand via JSONL later)
SEED_QA_BATCH: List[Dict[str, str]] = [
    {
        "domain": "software_engineering",
        "lang": "en",
        "question": "How do you design an idempotent REST API endpoint for database mutations?",
        "answer": (
            "Clients send an Idempotency-Key; the server stores the first response and returns it on retries.\n\n"
            "Unique constraints plus row locks prevent double writes under concurrent retries during deployment."
        ),
    },
    {
        "domain": "coding",
        "lang": "en",
        "question": "How do you write FNV-1a 32-bit hash in Python?",
        "answer": (
            "XOR each byte into the state then multiply by the FNV prime; mask with 0xFFFFFFFF each step.\n\n"
            "def fnv1a_32(data: bytes) -> int:\n"
            "    h = 2166136261\n"
            "    for b in data:\n"
            "        h = ((h ^ b) * 16777619) & 0xFFFFFFFF\n"
            "    return h"
        ),
    },
    {
        "domain": "gsp_memory_and_retrieval",
        "lang": "en",
        "question": "How is start_row computed for GSP placement?",
        "answer": (
            "start_row = ((L + S - 1) % 64) + 1 maps length and chain sum into rows 1..64.\n\n"
            "Placement uses content_place_from_name only; crawlers must not invent keyboard fallbacks."
        ),
    },
    {
        "domain": "rebac_and_identity_governance",
        "lang": "en",
        "question": "How should org room documents be scoped for workers?",
        "answer": (
            "Workers share the org instance grid; personal brainstorm uses the user phone instance.\n\n"
            "REBAC checks run before read or mutate; fail closed across tenants."
        ),
    },
    {
        "domain": "hitl_and_approval_workflows",
        "lang": "en",
        "question": "When must the agent pause for HITL approval?",
        "answer": (
            "Mutating tools, calendar assigns, and external side effects require Approve before dispatch.\n\n"
            "Rejection must not alter repository state; refine constraints and re-propose."
        ),
    },
    {
        "domain": "local_language",
        "lang": "yo",
        "question": "Báwo ni a ṣe ṣàlàyé cloud storage ní Yorùbá àti English?",
        "answer": (
            "Ìpamọ́ dátà lórí ayélujára jẹ́ fífi fáìlì pamọ́ níbi tí a lè ràá padà pẹ̀lú íńtánẹ́ẹ̀tì.\n\n"
            "Password tó lágbára àti MFA ń dáàbò bo àkọsílẹ̀ ẹgbẹ́."
        ),
    },
    {
        "domain": "ai_agents_and_ml",
        "lang": "en",
        "question": "Why reuse KV-cache during token streaming?",
        "answer": (
            "Past keys and values do not change when appending a new token under causal masking.\n\n"
            "Caching them drops per-step cost from quadratic recomputation toward linear decode."
        ),
    },
]


def qa_to_text(item: Dict[str, str]) -> str:
    q = item.get("question") or ""
    a = item.get("answer") or ""
    dom = item.get("domain") or ""
    return f"Domain: {dom}\n\nQuestion: {q}\n\nAnswer: {a}"


def seed_qa_into_grid(grid, *, use_finetuner: bool = True) -> Dict[str, Any]:
    """Add Q&A as docs; optionally run FineTuner.process_user_input for weights metadata."""
    n = 0
    ft = None
    if use_finetuner:
        try:
            from training.fine_tuner_and_weight_scalar import FineTunerAndWeightScalar
            ft = FineTunerAndWeightScalar(memory=grid)
        except Exception as e:
            print("[seed_qa] FineTuner skip", e)
    for item in SEED_QA_BATCH:
        text = qa_to_text(item)
        lang = item.get("lang") or "en"
        meta = {
            "domain": item.get("domain"),
            "source_type": "seed_qa",
            "training_eligible": True,
            "sample_weight": 1.2,
        }
        if ft is not None:
            try:
                ft.process_user_input(text, lang=lang, metadata=meta, store=True)
                n += 1
                continue
            except Exception as e:
                print("[seed_qa] ft", e)
        try:
            grid.add_document(text, lang=lang, source="seed:qa", metadata=meta)
            n += 1
        except TypeError:
            try:
                grid.add_document(text)
                n += 1
            except Exception as e:
                print("[seed_qa] add", e)
        except Exception as e:
            print("[seed_qa] add", e)
    return {"ok": True, "seeded": n, "batch": len(SEED_QA_BATCH)}

def load_qa_jsonl(path) -> list:
    import json
    from pathlib import Path as P
    p = P(path)
    if not p.is_file():
        return []
    out = []
    for line in p.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line:
            continue
        try:
            out.append(json.loads(line))
        except Exception:
            pass
    return out

def seed_qa_into_grid(grid, *, use_finetuner: bool = True, jsonl_path: str = None):
    batch = list(SEED_QA_BATCH)
    if jsonl_path:
        batch.extend(load_qa_jsonl(jsonl_path))
    n = 0
    ft = None
    if use_finetuner:
        try:
            from training.fine_tuner_and_weight_scalar import FineTunerAndWeightScalar
            ft = FineTunerAndWeightScalar(memory=grid)
        except Exception as e:
            print("[seed_qa] FineTuner skip", e)
    for item in batch:
        if not isinstance(item, dict):
            continue
        text = qa_to_text(item) if "question" in item else (item.get("text") or "")
        if not text.strip():
            continue
        lang = item.get("lang") or "en"
        meta = {
            "domain": item.get("domain"),
            "source_type": "seed_qa",
            "training_eligible": True,
            "sample_weight": float(item.get("weight") or 1.2),
        }
        if ft is not None:
            try:
                ft.process_user_input(text, lang=lang, metadata=meta, store=True)
                n += 1
                continue
            except Exception:
                pass
        try:
            grid.add_document(text, lang=lang, source="seed:qa", metadata=meta)
            n += 1
        except Exception:
            try:
                grid.add_document(text)
                n += 1
            except Exception as e:
                print("[seed_qa]", e)
    return {"ok": True, "seeded": n, "batch": len(batch)}
