"""Myers inline diff explanation and co-teacher micro-lessons."""
from __future__ import annotations
import difflib
from typing import Any, Dict, List

def explain_myers_diff(before: str, after: str, *, filename: str = "snippet", role: str = "member") -> Dict[str, Any]:
    a_lines = (before or "").splitlines()
    b_lines = (after or "").splitlines()
    sm = difflib.SequenceMatcher(None, a_lines, b_lines, autojunk=False)
    hunks: List[Dict[str, Any]] = []
    added_n, removed_n = 0, 0
    for tag, i1, i2, j1, j2 in sm.get_opcodes():
        if tag == "equal":
            continue
        old_seg = a_lines[i1:i2]
        new_seg = b_lines[j1:j2]
        added_n += len(new_seg)
        removed_n += len(old_seg)
        joined_new = " ".join(new_seg).lower()
        if "raise httpexception" in joined_new or "403" in joined_new or "can_access" in joined_new:
            why = "Enforces fail-closed permission checks before mutating or reading state."
        elif "try:" in joined_new or "except" in joined_new or "rollback" in joined_new:
            why = "Adds structured error handling and transaction safety to prevent partial writes."
        elif "async " in joined_new or "await " in joined_new:
            why = "Updates asynchronous execution flow so network or DB I/O does not block workers."
        elif tag == "insert":
            why = f"Adds {len(new_seg)} new line(s) at line {j1 + 1} to handle the requested behavior."
        elif tag == "delete":
            why = f"Removes {len(old_seg)} obsolete line(s) from line {i1 + 1} to simplify logic."
        else:
            why = f"Replaces {len(old_seg)} line(s) with {len(new_seg)} updated line(s) for correctness."
        hunks.append({
            "op": tag,
            "old_range": [i1 + 1, i2],
            "new_range": [j1 + 1, j2],
            "removed": old_seg[:25],
            "added": new_seg[:25],
            "inline_why": why,
        })
    lesson = (
        "Co-Teacher Tip: Always verify role boundaries and error rollback paths around changed lines before approving a commit."
        if str(role).lower() in ("junior_staff", "member", "viewer")
        else "Co-Teacher Note: Small, single-responsibility hunks reduce merge conflicts and simplify #hitl# review."
    )
    return {
        "filename": filename,
        "added_lines": added_n,
        "removed_lines": removed_n,
        "hunks": hunks,
        "co_teacher_note": lesson,
    }
