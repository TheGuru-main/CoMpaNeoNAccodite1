"""
Accodite Org Rooms
==================
Org-scoped room creation. Completely separate from /rooms (solo/group).

Endpoint:
    POST /orgs/{org_id}/rooms    { workspace_type, name }

Authorization:
    - caller must be an active member of {org_id}
    - role must permit the requested workspace_type (see ROOM_ROLES)

Regular users create personal_brainstorm / group via /rooms instead.
"""
from __future__ import annotations
import uuid
from typing import Any, Dict, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from database import SessionLocal
from db_models import User, Workspace, Organization, OrganizationMembership
from auth import get_current_user
from org.roles import (
    ROLE_CEO, ROLE_C_SUITE, ROLE_HR, ROLE_DEPT_HEAD, ROLE_MANAGER,
)

router = APIRouter(prefix="/orgs", tags=["org-rooms"])

ORG_ROOM_TYPES = {"department", "team", "meeting", "organization"}

# who can create what inside an org
ROOM_ROLES = {
    "department":   {ROLE_CEO, ROLE_C_SUITE, ROLE_HR, ROLE_DEPT_HEAD, ROLE_MANAGER},
    "team":         {ROLE_CEO, ROLE_C_SUITE, ROLE_DEPT_HEAD, ROLE_MANAGER},
    "meeting":      {ROLE_CEO, ROLE_C_SUITE, ROLE_HR, ROLE_DEPT_HEAD, ROLE_MANAGER},
    "organization": {ROLE_CEO, ROLE_C_SUITE},
}


class CreateOrgRoomReq(BaseModel):
    workspace_type: str = Field(..., min_length=2, max_length=40)
    name: str = Field(..., min_length=1, max_length=255)
    domain: str = "general"
    department: Optional[str] = None    # dept tag for scoping


def _membership(db, user_id, org_id):
    return db.query(OrganizationMembership).filter(
        OrganizationMembership.user_id == user_id,
        OrganizationMembership.organization_id == org_id,
        OrganizationMembership.credential_active.is_(True),
    ).first()


def _serialize(db, ws, org) -> Dict[str, Any]:
    n = 0
    if ws.user_id is not None:
        n += 1
    try:
        from db.models_org import WorkspaceMember
        n += db.query(WorkspaceMember).filter(
            WorkspaceMember.workspace_id == ws.id,
            WorkspaceMember.removed_at.is_(None),
        ).count()
    except Exception:
        pass
    return {
        "id": str(ws.id),
        "workspace_type": ws.workspace_type,
        "project_name": ws.project_name,
        "project_domain": ws.project_domain,
        "user_id": str(ws.user_id) if ws.user_id else None,
        "organization_id": str(ws.organization_id) if ws.organization_id else None,
        "org_name": org.name if org else None,
        "ai_invocation": getattr(ws, "ai_invocation", "@AI"),
        "brain_uid": getattr(ws, "brain_uid", None),
        "member_count": max(n, 1),
        "created_at": ws.created_at.isoformat() if ws.created_at else None,
        "updated_at": ws.updated_at.isoformat() if ws.updated_at else None,
    }


@router.post("/{org_id}/rooms")
async def create_org_room(
    org_id: str,
    req: CreateOrgRoomReq,
    user: User = Depends(get_current_user),
):
    """Create a department / team / meeting / organization room inside an org."""
    db = SessionLocal()
    try:
        if req.workspace_type not in ORG_ROOM_TYPES:
            raise HTTPException(
                400,
                f"'{req.workspace_type}' is not an org room type — "
                "use POST /rooms for personal_brainstorm / group",
            )

        org = db.query(Organization).filter(Organization.id == org_id).first()
        if org is None:
            raise HTTPException(404, "organization not found")

        m = _membership(db, user.id, org_id)
        if m is None:
            raise HTTPException(403, "not an active member of this organization")

        allowed = ROOM_ROLES.get(req.workspace_type, set())
        if m.role not in allowed:
            raise HTTPException(
                403,
                f"role '{m.role}' cannot create '{req.workspace_type}' "
                f"(allowed: {sorted(allowed)})",
            )

        # BRAIN-UID-ORG: every org room shares the org's brain uid
        ws = Workspace(
            id=uuid.uuid4(),
            user_id=None,
            organization_id=org.id,
            workspace_type=req.workspace_type,
            project_name=req.name.strip(),
            project_domain=(req.department or req.domain or "general").strip(),
            ai_invocation="@AI",
            brain_uid=org.ai_uid,
        )
        db.add(ws)
        db.flush()

        # creator membership is mandatory — atomic with room create
        try:
            from db.models_org import WorkspaceMember
            db.add(WorkspaceMember(
                workspace_id=ws.id,
                user_id=user.id,
                added_by=user.id,
            ))
            db.commit()
        except Exception as e:
            db.rollback()
            print(f"[org-rooms] membership insert failed, rolled back: {e}")
            raise HTTPException(
                500,
                "room could not be created: membership insert failed",
            ) from e

        db.refresh(ws)
        return _serialize(db, ws, org)
    finally:
        db.close()


@router.get("/{org_id}/rooms")
async def list_org_rooms(
    org_id: str,
    workspace_type: Optional[str] = None,
    user: User = Depends(get_current_user),
):
    """List rooms in an org the caller is a member of."""
    db = SessionLocal()
    try:
        m = _membership(db, user.id, org_id)
        if m is None:
            raise HTTPException(403, "not an active member of this organization")

        q = db.query(Workspace).filter(
            Workspace.organization_id == org_id,
            Workspace.workspace_type.in_(list(ORG_ROOM_TYPES)),
        )
        if m.role not in {ROLE_CEO, ROLE_C_SUITE, ROLE_HR}:
            from db.models_org import WorkspaceMember
            member_ws = db.query(WorkspaceMember.workspace_id).filter(
                WorkspaceMember.user_id == user.id,
                WorkspaceMember.removed_at.is_(None),
            )
            q = q.filter(Workspace.id.in_(member_ws))
        if workspace_type:
            q = q.filter(Workspace.workspace_type == workspace_type)
        if hasattr(Workspace, "deleted_at"):
            q = q.filter(Workspace.deleted_at.is_(None))

        org = db.query(Organization).filter(Organization.id == org_id).first()
        return [_serialize(db, w, org) for w in q.all()]
    finally:
        db.close()


# ============================================================================
# PATCH-ORG-ROOM / DELETE-ORG-ROOM
# ============================================================================

class RenameOrgRoomReq(BaseModel):
    name: str = Field(..., min_length=1, max_length=255)


@router.patch("/{org_id}/rooms/{room_id}")
async def rename_org_room(
    org_id: str,
    room_id: str,
    req: RenameOrgRoomReq,
    user: User = Depends(get_current_user),
):
    """Rename an org room. Requires admin / dept_head / manager in the org."""
    db = SessionLocal()
    try:
        m = _membership(db, user.id, org_id)
        if m is None:
            raise HTTPException(403, "not a member of this organization")
        if m.role not in {ROLE_CEO, ROLE_C_SUITE, ROLE_HR, ROLE_DEPT_HEAD, ROLE_MANAGER}:
            raise HTTPException(403, f"role '{m.role}' cannot rename rooms")

        ws = db.query(Workspace).filter(
            Workspace.id == room_id,
            Workspace.organization_id == org_id,
        ).first()
        if ws is None:
            raise HTTPException(404, "room not found")

        ws.project_name = req.name.strip()
        from datetime import datetime as _dt
        ws.updated_at = _dt.utcnow()
        db.commit()
        return {"ok": True, "id": str(ws.id), "name": ws.project_name}
    finally:
        db.close()


@router.delete("/{org_id}/rooms/{room_id}")
async def delete_org_room(
    org_id: str,
    room_id: str,
    user: User = Depends(get_current_user),
):
    """Delete an org room. CEO / HR only (dept_head can delete in their dept)."""
    db = SessionLocal()
    try:
        m = _membership(db, user.id, org_id)
        if m is None:
            raise HTTPException(403, "not a member of this organization")
        if m.role not in {ROLE_CEO, ROLE_C_SUITE, ROLE_HR, ROLE_DEPT_HEAD}:
            raise HTTPException(403, f"role '{m.role}' cannot delete rooms")

        ws = db.query(Workspace).filter(
            Workspace.id == room_id,
            Workspace.organization_id == org_id,
        ).first()
        if ws is None:
            raise HTTPException(404, "room not found")

        if hasattr(Workspace, "deleted_at"):
            from datetime import datetime as _dt
            ws.deleted_at = _dt.utcnow()
        else:
            db.delete(ws)
        db.commit()
        return {"ok": True, "id": str(room_id)}
    finally:
        db.close()
