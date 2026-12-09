"""ACCD curriculum sampling ratios for seed + train batches."""
from __future__ import annotations

# Target mix of training records (must sum \~1.0)
CURRICULUM_RATIOS = {
    "language_web": 0.40,   # greetings, general text, local language
    "code": 0.25,           # coding, guru_core repos, CSS/HTML
    "domain_qa": 0.20,      # 25×7 structured Q&A
    "accodite_ops": 0.15,   # GSP, rooms, HITL, REBAC, tools
}

DOMAIN_BUCKET = {
    "software_engineering": "code",
    "coding": "code",
    "programming_languages": "code",
    "codespace_and_sandbox_ops": "code",
    "cloud_and_devops": "code",
    "ai_agents_and_ml": "code",
    "cyber_security": "code",
    "cyber_attack": "code",
    "mathematics": "domain_qa",
    "engineering": "domain_qa",
    "business": "domain_qa",
    "education": "domain_qa",
    "medicine": "domain_qa",
    "commerce": "domain_qa",
    "transaction": "domain_qa",
    "geography": "domain_qa",
    "islamic_religion": "domain_qa",
    "idioms": "language_web",
    "local_language": "language_web",
    "greeting": "language_web",
    "convo": "language_web",
    "gsp_memory_and_retrieval": "accodite_ops",
    "workspace_and_org_rooms": "accodite_ops",
    "rebac_and_identity_governance": "accodite_ops",
    "task_planning_and_markers": "accodite_ops",
    "expert_board_review": "accodite_ops",
    "hitl_and_approval_workflows": "accodite_ops",
}

def bucket_for_domain(domain: str) -> str:
    return DOMAIN_BUCKET.get((domain or "").strip().lower(), "domain_qa")

def sample_weight_for_domain(domain: str) -> float:
    b = bucket_for_domain(domain)
    return float(CURRICULUM_RATIOS.get(b, 0.20))
