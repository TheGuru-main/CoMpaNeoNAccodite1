import json
from pathlib import Path

DOMAINS = [
    ("software_engineering", "REST API routes", "idempotency keys and status codes", "latency_ms = 42, errors = 0"),
    ("coding", "Python async tasks", "cancellation guards and exception handling", "batch = 32, workers = 4"),
    ("cyber_security", "room access control", "membership checks and credential revocation", "active_roles = 6, denied = 1"),
    ("cyber_attack", "input sanitization", "SQL parameterization and path containment", "blocked_payloads = 14"),
    ("ai_agents_and_ml", "KV-cache streaming", "incremental causal attention and RoPE offset", "seq_len = 512, head_dim = 20"),
    ("mathematics", "modular grid indexing", "row stride coprime traversal and modulo math", "L = 11, S = 148, R = 64"),
    ("physics", "orbital telemetry", "circular velocity and speed-of-light delay", "altitude_km = 550, v_kms = 7.59"),
    ("engineering", "fault-tolerant queues", "exponential backoff and dead-letter routing", "retries = 3, timeout_s = 15"),
    ("fintech_ops", "payment webhooks", "double-entry ledger posting and FX settlement", "amount_usd = 1500, fee = 15"),
    ("telecom_ops", "SIM authentication", "UICC challenge-response and IMSI routing", "key_bits = 128, mcc = 621"),
    ("space_systems", "satellite thermal-vacuum", "TVAC cycling and downlink budget margin", "margin_db = 4.2, temp_c = -120"),
    ("database_design", "namespace indexing", "O(1) hash lookup and snapshot validation", "rows = 64, cols = 1331"),
    ("devops_and_cloud", "stateless containers", "Postgres + object storage sync and /ready probes", "ram_mb = 512, replicas = 2"),
    ("frontend_ui", "mobile room composer", "viewport locking and single-bubble deduplication", "nav_h = 64, width_px = 390"),
    ("testing_and_qa", "regression suites", "syntax compile gates and permission boundary tests", "passed = 48, failed = 0"),
    ("health_ops", "ward shift handovers", "clinician sign-off gates and non-diagnostic summaries", "ward = B2, patients = 18"),
    ("logistics_ops", "fleet dispatch", "route exception logs and cold-chain temperature alerts", "stops = 12, eta_min = 45"),
    ("geography", "great-circle routing", "Haversine distance and UTC/WAT timezone conversion", "lat = 4.8156, lon = 7.0498"),
    ("commerce", "inventory sync", "multi-branch stock transfers and order reconciliation", "sku_count = 340, variance = 0"),
    ("business", "SaaS unit economics", "headcount pricing ARR and gross margin calculation", "orgs = 112, arpu = 1500"),
    ("education", "interactive tutoring", "step-by-step concept breakdowns and practice checks", "level = intermediate, score = 92"),
    ("legal_and_compliance", "audit trails", "human approval logs and data residency rules", "retention_days = 365"),
    ("hr_operations", "team offboarding", "instant credential deactivation and DBase handover", "handover_items = 9"),
    ("product_management", "MVP scoping", "prioritizing customer pain points and acceptance criteria", "sprint_days = 7"),
    ("observability", "latency profiling", "p50/p95/p99 tracking and redacted error telemetry", "p95_ms = 118, budget_ms = 200"),
    ("data_engineering", "corpus chunking", "normalized SHA-256 deduplication and overlap windows", "chunk_chars = 1200, overlap = 120"),
    ("networking", "SSE stream framing", "double-newline event parsing and mobile reconnects", "heartbeat_s = 15"),
    ("hardware", "CPU int8 sizing", "quantized weight memory and KV-cache RAM budgets", "weights_mb = 420, cores = 4"),
    ("project_management", "cross-team handoffs", "role-aware task assignment and milestone tracking", "milestones = 5, owners = 4"),
    ("technical_writing", "runbook playbooks", "clear diagnosis steps and code-safe punctuation", "sections = 4"),
]

GREETINGS_AND_REPLIES = [
    ("greeting", "en", "good morning accodite", "Good morning. Workspace is ready—share your goal, file, or room task to begin."),
    ("greeting", "en", "good afternoon team", "Good afternoon. Ready to inspect code, update DBase, or plan next steps."),
    ("greeting", "en", "good evening @AI", "Good evening. What are we debugging, verifying, or wrapping up tonight?"),
    ("greeting", "en", "yo", "Hey! Ready whenever you are—drop a prompt or tag @AI in a room."),
    ("greeting", "en", "thanks for the help", "You are welcome. Let me know if you want to verify the diff or place a summary in DBase."),
    ("greeting", "yo", "ẹ káàárọ̀ Accodite", "Ẹ káàárọ̀! Yàrá iṣẹ́ ti ṣetán—sọ ohun tí a fẹ́ ṣe lónìí."),
    ("greeting", "ig", "ụtụtụ ọma team", "Ụtụtụ ọma! Anyị adịla njikere—kedu ọrụ anyị ga-ebido taa?"),
    ("greeting", "ha", "ina kwana team", "Lafiya lau, ina kwana! Mun shirya—wace hanya za mu fara aiki a kai yau?"),
    ("greeting", "pcm", "how far @AI", "I dey kampe! Drop wetin you wan make we build, debug, or check sharp sharp."),
    ("greeting", "fr", "bonjour équipe", "Bonjour ! L espace de travail est prêt—quel est l objectif du jour ?"),
]

SCENARIOS = [
    ("build", "How do we implement {sub} with {mech} ({vals})?",
     "Plan:\n1. Inspect existing module boundaries and permissions for {sub}.\n2. Implement {mech} using parameters ({vals}) with fail-closed validation.\n3. Run syntax/unit checks and pause at #hitl# before committing.\nFollow-up: Which file or room should I inspect first for {sub}?"),
    ("debug", "Why did {sub} fail under {mech} when {vals}, and how do we debug it?",
     "Root-Cause Diagnosis:\n1. Check logs and stack traces around {sub} for state drift or unhandled exceptions under ({vals}).\n2. Verify {mech} enforces input bounds, rollback on error, and exact type parity.\n3. Apply the smallest reversible patch, re-run verification, and confirm via #hitl#.\nFollow-up: Can you paste the exact traceback or failing payload for {sub}?"),
    ("calc", "Calculate resource, latency, or correctness metrics for {sub} given {vals} and {mech}.",
     "Step-by-Step Calculation ({dom}):\n1. Inputs: {vals}.\n2. Apply {mech} constraints across {sub} to verify bounds, throughput, and safety margin.\n3. Result: Within target operating envelope; log verified metrics to DBase.\nFollow-up: Should we run sensitivity checks across 2x and 5x load?"),
    ("tailored_room", "@AI give a role-tailored status update on {sub} ({mech}, {vals}) for our department handover.",
     "Tailored Room Update ({dom}):\n- Technical Lead: {sub} verified with {mech} ({vals}).\n- Operations / Manager: Ready for milestone sign-off in ns:schedule; no cross-room leaks.\n- Reviewer / Auditor: Approval trail intact; #hitl# gate active for mutations.\nFollow-up: Who should I assign as the next owner in DBase?"),
    ("audit", "Audit {sub} for edge cases, security, and fallback behavior around {mech} ({vals}).",
     "Audit Findings ({dom}):\n1. Access Check: Confirm role permissions before reading or mutating {sub}.\n2. Edge-Case Check: Validate {mech} against empty inputs, retries, and boundary values ({vals}).\n3. Action: Stage any fixes behind #hitl# approval.\nFollow-up: Do you want me to save this audit checklist into the room DBase?"),
]

def main():
    target = Path("data/seed_qa_25x7.jsonl")
    lines = [l.strip() for l in target.read_text(encoding="utf-8").splitlines() if l.strip()]
    seen = {(json.loads(l).get("question") or json.loads(l).get("instruction") or "").strip().lower() for l in lines}
    added = 0
    for dom, lang, q, a in GREETINGS_AND_REPLIES:
        if q.lower() not in seen:
            seen.add(q.lower())
            lines.append(json.dumps({"format": "scale_ai_sft", "domain": dom, "lang": lang, "weight": 1.15, "instruction": q, "response": a}, ensure_ascii=False))
            added += 1
    for dom, sub, mech, vals in DOMAINS:
        for mode, q_tpl, a_tpl in SCENARIOS:
            for tier in ("standard", "high-concurrency", "production", "staging", "multi-tenant", "mobile-client", "air-gapped", "enterprise-audit", "edge-cache", "disaster-recovery", "compliance-review"):
                v_tier = f"{vals}, tier = {tier}"
                q = q_tpl.format(sub=sub, mech=mech, vals=v_tier)
                k = q.lower()
                if k in seen:
                    continue
                seen.add(k)
                a = a_tpl.format(dom=dom, sub=sub, mech=mech, vals=v_tier)
                lines.append(json.dumps({"format": "scale_ai_sft", "domain": dom, "lang": "en", "weight": 1.35, "instruction": q, "response": a}, ensure_ascii=False))
                added += 1
    target.write_text("\n".join(lines) + "\n", encoding="utf-8")
    print(f"ok added={added} -> jsonl_total={len(lines)}")

if __name__ == "__main__":
    main()
