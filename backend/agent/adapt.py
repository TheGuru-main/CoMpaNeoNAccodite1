"""Continuous style, terminology, and workflow adaptation per user/room."""
from __future__ import annotations
from typing import Any, Dict, List, Optional

def build_adaptation_directive(
    *,
    query: str = "",
    pstm: Optional[Dict[str, Any]] = None,
    preferences: Optional[Dict[str, Any]] = None,
    history: str = "",
) -> str:
    notes: List[str] = []
    if isinstance(pstm, dict):
        role = str(pstm.get("role") or "").strip()
        dept = str(pstm.get("department") or pstm.get("dept") or "").strip()
        if role or dept:
            notes.append(f"Tailor depth and vocabulary for role={role or 'member'} in dept={dept or 'general'}.")
    if isinstance(preferences, dict):
        along = preferences.get("along") or []
        pivot = preferences.get("pivot") or []
        if along:
            notes.append("Reinforce approved patterns: " + "; ".join(str(x.get("text", x))[:80] for x in along[:3]))
        if pivot:
            notes.append("Respect user corrections: " + "; ".join(str(x.get("text", x))[:80] for x in pivot[:3]))
    q = (query or "").strip()
    if len(q.split()) <= 6:
        notes.append("User sent a brief prompt: reply concisely first, then offer one clear follow-up.")
    elif "step" in q.lower() or "how" in q.lower():
        notes.append("User asked for actionable guidance: structure as numbered steps with verification.")
    if not notes:
        return ""
    return "ADAPTATION: " + " ".join(notes)
