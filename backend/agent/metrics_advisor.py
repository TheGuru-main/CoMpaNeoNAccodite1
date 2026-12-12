"""Proactive suggestions, improvement metrics, and career-tailored news."""
from __future__ import annotations
from typing import Any, Dict, List, Optional

def build_improvement_metrics(db, user_id: str, org_id: Optional[str] = None) -> Dict[str, Any]:
    from db_models import Workspace, WorkspaceMember, Message, OrganizationMembership
    rooms_q = db.query(WorkspaceMember).filter(WorkspaceMember.user_id == user_id)
    room_count = rooms_q.count()
    msg_total = db.query(Message).filter(Message.user_id == user_id).count()
    ws_ids = [r.workspace_id for r in rooms_q.limit(50).all()]
    ai_turns = 0
    if ws_ids:
        ai_turns = db.query(Message).filter(Message.workspace_id.in_(ws_ids), Message.role == "ai").count()
    active_staff = 1
    if org_id:
        active_staff = max(1, db.query(OrganizationMembership).filter(
            OrganizationMembership.organization_id == org_id,
            OrganizationMembership.credential_active == True,
        ).count())
    suggestions: List[str] = []
    if room_count == 0:
        suggestions.append("Create a Personal Brainstorming room or Department room to organize active tasks.")
    if ai_turns == 0:
        suggestions.append("Summon @AI inside any room with #plan or #analyze to generate a verified execution checklist.")
    if org_id and active_staff <= 1:
        suggestions.append("Share your organization worker credential from Dashboard so teammates can join scoped rooms.")
    if not suggestions:
        suggestions.append("Import your active CSV/XLSX tracker into DBase so @AI can track owners and deadlines automatically.")
    return {
        "rooms_joined": room_count,
        "messages_sent": msg_total,
        "ai_assisted_runs": ai_turns,
        "active_org_headcount": active_staff,
        "velocity_score": min(99, 62 + (room_count * 4) + min(25, ai_turns * 2)),
        "suggestions": suggestions,
    }

def fetch_career_tailored_news(*, role: str = "builder", department: str = "engineering", title: str = "", org_type: str = "software") -> Dict[str, Any]:
    topic = " ".join(x for x in [org_type, department, role, title] if x).strip() or "software engineering AI"
    items: List[Dict[str, str]] = []
    try:
        from external.external import fetch_news
        raw = fetch_news(topic, max_items=6) or []
        for it in raw[:6]:
            if isinstance(it, dict):
                items.append({
                    "title": str(it.get("title") or it.get("headline") or topic),
                    "summary": str(it.get("summary") or it.get("snippet") or it.get("description") or "")[:220],
                    "url": str(it.get("url") or it.get("link") or ""),
                    "source": str(it.get("source") or "Briefing"),
                })
    except Exception:
        items = []
    if not items:
        items = [
            {"title": f"{org_type.title()} & {department.title()} Briefing", "summary": f"Focus areas for {role}: verify approval gates, keep DBase handover records current, and audit critical workflows.", "url": "", "source": "Accodite Advisor"},
        ]
    return {"topic": topic, "role": role, "department": department, "items": items}
