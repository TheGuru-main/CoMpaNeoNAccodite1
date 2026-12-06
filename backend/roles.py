"""Role ranks for Accodite."""

# ACCD-P4-ROLE-RANK (lower number = higher authority)
ROLE_RANK = {
    "owner": 0,
    "ceo": 1,
    "c_suite": 2,
    "hr": 3,
    "dept_head": 4,
    "manager": 5,
    "member": 6,
    "reviewer": 7,
    "viewer": 8,
}

def role_authority_multiplier(role: str) -> float:
    r = (role or "member").strip().lower()
    rank = ROLE_RANK.get(r, 6)
    if rank <= 1:
        return 1.50
    if rank <= 3:
        return 1.35
    if rank <= 5:
        return 1.20
    return 1.0

def dbase_control_mode(role: str) -> str:
    """view_only | proposed_edit | direct_commit"""
    r = (role or "member").strip().lower()
    rank = ROLE_RANK.get(r, 6)
    if rank <= 5:
        return "direct_commit"
    if rank == 6:
        return "proposed_edit"
    return "view_only"
