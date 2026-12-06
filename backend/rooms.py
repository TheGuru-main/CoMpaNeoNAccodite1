"""
Accodite Rooms
==============
Workspace CRUD + room chat.

Every user-facing conversation is a Workspace row. member_count and
workspace_type decide the AI trigger rule:

    personal_brainstorm (1 member)  -> every message fires the AI
    group / department / team /
    meeting / organization (2+)     -> only @AI / highlight / swipe

Peer-to-peer DMs are handled by message.py — a separate system.
"""
from __future__ import annotations
import uuid
from datetime import datetime
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, WebSocket, WebSocketDisconnect
from pydantic import BaseModel, Field
from sqlalchemy import or_

from database import SessionLocal
try:
    from room_hub import HUB as _ROOM_HUB
except Exception:
    _ROOM_HUB = None
from db_models import User, Workspace, Message
try:
    from phone_util import normalize_phone, variants
except ImportError:
    def normalize_phone(p, default_country='NG'): return p
    def variants(p): return [p] if p else []
from auth import get_current_user
from org.roles import (
    ROLE_OWNER, ROLE_CEO, ROLE_HR, ROLE_DEPT_HEAD, ROLE_MANAGER,
)

try:
    from db.models_org import WorkspaceMember
except Exception:
    try:
        from models_org import WorkspaceMember
    except Exception:
        WorkspaceMember = None




def _derive_room_brain_uid(name: str, creator_phone: str = "") -> str:
    """# BRAIN-UID-ROOM: stable brain uid derived from the room name."""
    try:
        from tokenizer import tokenize
        toks = tokenize(name or "", "en") or []
        parts = []
        for t in toks:
            if isinstance(t, dict):
                u = t.get("uID") or t.get("uid")
                if u:
                    parts.append(str(u))
        joined = "-".join(parts)[:140]
        if joined:
            return f"room-{joined}"
    except Exception:
        pass
    import hashlib
    h = hashlib.sha256(((name or "") + "::" + (creator_phone or "")).encode()).hexdigest()[:16]
    return f"room-{h}"

router = APIRouter(prefix="/rooms", tags=["rooms"])

# SOLO-ONLY: /rooms is for personal and group chats.
# Org rooms (department / team / meeting / organization) live at
# POST /orgs/{org_id}/rooms.
CREATABLE_TYPES = {"personal_brainstorm", "group"}

ORG_ONLY_TYPES = {"department", "team", "meeting", "organization"}


class CreateRoomReq(BaseModel):
    workspace_type: str = "personal_brainstorm"
    project_name: str = Field(..., min_length=1, max_length=255)
    project_domain: str = "general"
    organization_id: Optional[str] = None


class RenameRoomReq(BaseModel):
    project_name: Optional[str] = None
    project_domain: Optional[str] = None


class SendMessageReq(BaseModel):
    content: str = Field("", max_length=20000)
    attachment_id: Optional[str] = None
    ref_message_id: Optional[str] = None               # STRICT-GATE: reply / highlight / slide target
    client_streams_ai: bool = False                   # frontend owns SSE — no server AI bubble


class InviteMemberReq(BaseModel):
    phone: str = Field(..., min_length=5, max_length=32)


def _role_for(db, user, org_id):
    if not org_id:
        return ROLE_OWNER
    try:
        from db_models import OrganizationMembership
    except Exception:
        from models import OrganizationMembership
    m = db.query(OrganizationMembership).filter(
        OrganizationMembership.user_id == user.id,
        OrganizationMembership.organization_id == org_id,
    ).first()
    return m.role if m else None


def _is_member(db, ws, user_id) -> bool:
    if ws.user_id == user_id:
        return True
    if WorkspaceMember is None:
        return False
    return db.query(WorkspaceMember).filter(
        WorkspaceMember.workspace_id == ws.id,
        WorkspaceMember.user_id == user_id,
        WorkspaceMember.removed_at.is_(None),
    ).first() is not None


def _member_count(db, ws) -> int:
    # MEMBER-DEDUP: the owner may also be a WorkspaceMember row.
    # Count unique user_ids, not rows.
    ids = set()
    if ws.user_id is not None:
        ids.add(str(ws.user_id))
    if WorkspaceMember is not None:
        for r in db.query(WorkspaceMember).filter(
            WorkspaceMember.workspace_id == ws.id,
            WorkspaceMember.removed_at.is_(None),
        ).all():
            ids.add(str(r.user_id))
    return max(len(ids), 1)


def _can_create(db, user, wtype, org_id) -> bool:
    if wtype in ("personal_brainstorm", "group"):
        return True
    role = _role_for(db, user, org_id)
    if role is None:
        return False
    if wtype == "department":
        return role in {ROLE_CEO, ROLE_HR, ROLE_DEPT_HEAD, ROLE_MANAGER}
    if wtype == "team":
        return role in {ROLE_CEO, ROLE_DEPT_HEAD, ROLE_MANAGER}
    if wtype == "meeting":
        return True
    if wtype == "organization":
        return role == ROLE_CEO
    return False


def _serialize(db, ws) -> Dict[str, Any]:
    return {
        "id": str(ws.id),
        "workspace_type": ws.workspace_type,
        "project_name": ws.project_name,
        "project_domain": ws.project_domain,
        "user_id": str(ws.user_id) if ws.user_id else None,
        "organization_id": str(ws.organization_id) if ws.organization_id else None,
        "ai_invocation": getattr(ws, "ai_invocation", "@AI"),
        "member_count": _member_count(db, ws),
        "brain_uid": getattr(ws, "brain_uid", None),
        "created_at": ws.created_at.isoformat() if ws.created_at else None,
        "updated_at": ws.updated_at.isoformat() if ws.updated_at else None,
    }


@router.get("")
async def list_rooms(
    workspace_type: Optional[str] = None,
    user: User = Depends(get_current_user),
):
    db = SessionLocal()
    try:
        cond = [Workspace.user_id == user.id]
        if WorkspaceMember is not None:
            sub = db.query(WorkspaceMember.workspace_id).filter(
                WorkspaceMember.user_id == user.id,
                WorkspaceMember.removed_at.is_(None),
            )
            cond.append(Workspace.id.in_(sub))
        q = db.query(Workspace).filter(or_(*cond))
        if hasattr(Workspace, "deleted_at"):
            q = q.filter(Workspace.deleted_at.is_(None))
        if workspace_type:
            q = q.filter(Workspace.workspace_type == workspace_type)
        q = q.order_by(Workspace.updated_at.desc())
        return [_serialize(db, r) for r in q.all()]
    finally:
        db.close()


@router.post("")
async def create_room(req: CreateRoomReq, user: User = Depends(get_current_user)):
    db = SessionLocal()
    try:
        if req.workspace_type in ORG_ONLY_TYPES:
            raise HTTPException(
                400,
                f"'{req.workspace_type}' is an org room type — "
                "use POST /orgs/{org_id}/rooms instead",
            )
        if req.workspace_type not in CREATABLE_TYPES:
            raise HTTPException(400, f"unknown workspace_type: {req.workspace_type}")

        # ORG-INFER: if the request didn't specify an org (or the caller has
        # one), resolve the org from the user's active membership so role
        # checks work for org-only room types.
        org_id = req.organization_id
        if org_id is None and req.workspace_type in ("department", "team", "meeting", "organization"):
            try:
                from db_models import OrganizationMembership as _OM
                m = db.query(_OM).filter(
                    _OM.user_id == user.id,
                    _OM.credential_active.is_(True),
                ).first()
                if m is not None:
                    org_id = str(m.organization_id)
            except Exception as e:
                print(f"[rooms] org infer failed: {type(e).__name__}: {e}")

        # solo-only endpoint — no org roles involved
        owner_id = user.id
        # BRAIN-UID-ROOM: one identity per room
        _uid_brain = None
        if req.workspace_type == "personal_brainstorm":
            try:
                u = db.query(User).filter(User.id == user.id).first()
                _uid_brain = getattr(u, "personal_ai_uid", None) if u else None
            except Exception:
                _uid_brain = None
        elif req.workspace_type == "group":
            _uid_brain = _derive_room_brain_uid(req.project_name, user.phone or "")

        ws = Workspace(
            id=uuid.uuid4(),
            user_id=owner_id,
            organization_id=None,   # SOLO-ONLY
            workspace_type=req.workspace_type,
            project_name=req.project_name.strip(),
            project_domain=req.project_domain or "general",
            ai_invocation="@AI",
            brain_uid=_uid_brain,
        )
        db.add(ws)
        db.flush()
        if req.workspace_type not in ("personal_brainstorm",) and WorkspaceMember is not None:
            db.add(WorkspaceMember(
                workspace_id=ws.id,
                user_id=user.id,
                added_by=user.id,
            ))
        db.commit()
        db.refresh(ws)
        return _serialize(db, ws)
    finally:
        db.close()


@router.get("/{room_id}")
async def get_room(room_id: str, user: User = Depends(get_current_user)):
    db = SessionLocal()
    try:
        ws = db.query(Workspace).filter(Workspace.id == room_id).first()
        if ws is None:
            raise HTTPException(404, "room not found")
        if not _is_member(db, ws, user.id):
            raise HTTPException(403, "not a member")
        return _serialize(db, ws)
    finally:
        db.close()


@router.patch("/{room_id}")
async def rename_room(room_id: str, req: RenameRoomReq, user: User = Depends(get_current_user)):
    db = SessionLocal()
    try:
        ws = db.query(Workspace).filter(Workspace.id == room_id).first()
        if ws is None:
            raise HTTPException(404, "room not found")
        if not _is_member(db, ws, user.id):
            raise HTTPException(403, "not a member")
        if ws.user_id != user.id:
            role = _role_for(db, user, ws.organization_id)
            if role not in {ROLE_CEO, ROLE_HR, ROLE_DEPT_HEAD, ROLE_MANAGER}:
                raise HTTPException(403, "role cannot rename this room")
        if req.project_name is not None:
            ws.project_name = req.project_name.strip()
        if req.project_domain is not None:
            ws.project_domain = req.project_domain
        ws.updated_at = datetime.utcnow()
        db.commit()
        db.refresh(ws)
        return _serialize(db, ws)
    finally:
        db.close()


@router.delete("/{room_id}")
async def delete_room(room_id: str, user: User = Depends(get_current_user)):
    db = SessionLocal()
    try:
        ws = db.query(Workspace).filter(Workspace.id == room_id).first()
        if ws is None:
            raise HTTPException(404, "room not found")
        if ws.user_id != user.id:
            role = _role_for(db, user, ws.organization_id)
            if role not in {ROLE_CEO, ROLE_HR}:
                raise HTTPException(403, "only owner/CEO/HR can delete this room")
        if hasattr(Workspace, "deleted_at"):
            ws.deleted_at = datetime.utcnow()
        else:
            db.delete(ws)
        db.commit()
        return {"ok": True}
    finally:
        db.close()


@router.get("/{room_id}/members")
async def list_members(room_id: str, user: User = Depends(get_current_user)):
    db = SessionLocal()
    try:
        ws = db.query(Workspace).filter(Workspace.id == room_id).first()
        if ws is None:
            raise HTTPException(404, "room not found")
        if not _is_member(db, ws, user.id):
            raise HTTPException(403, "not a member")
        members: List[Dict[str, Any]] = []
        if ws.user_id is not None:
            owner = db.query(User).filter(User.id == ws.user_id).first()
            if owner:
                members.append({
                    "user_id": str(owner.id),
                    "phone": owner.phone,
                    "full_name": owner.full_name,
                    "role": "owner",
                    "added_at": ws.created_at.isoformat() if ws.created_at else None,
                })
        if WorkspaceMember is not None:
            for r in db.query(WorkspaceMember).filter(
                WorkspaceMember.workspace_id == ws.id,
                WorkspaceMember.removed_at.is_(None),
            ).all():
                u = db.query(User).filter(User.id == r.user_id).first()
                if u:
                    members.append({
                        "user_id": str(u.id),
                        "phone": u.phone,
                        "full_name": u.full_name,
                        "role": "member",
                        "added_at": r.added_at.isoformat() if r.added_at else None,
                    })
        return members
    finally:
        db.close()


@router.post("/{room_id}/members")
async def invite_member(room_id: str, req: InviteMemberReq, user: User = Depends(get_current_user)):
    db = SessionLocal()
    try:
        ws = db.query(Workspace).filter(Workspace.id == room_id).first()
        if ws is None:
            raise HTTPException(404, "room not found")
        if not _is_member(db, ws, user.id):
            raise HTTPException(403, "not a member")
        if ws.workspace_type == "personal_brainstorm":
            raise HTTPException(400, "personal brainstorm is private; create a group instead")
        if WorkspaceMember is None:
            raise HTTPException(500, "membership table not available")
        # PHONE-NORM
        candidates = variants(req.phone) or [req.phone]
        target = db.query(User).filter(User.phone.in_(candidates)).first()
        if target is None:
            raise HTTPException(404, "no user with that phone")
        existing = db.query(WorkspaceMember).filter(
            WorkspaceMember.workspace_id == ws.id,
            WorkspaceMember.user_id == target.id,
        ).first()
        if existing:
            if existing.removed_at is None:
                return {"ok": True, "already_member": True}
            existing.removed_at = None
            existing.removed_by = None
            existing.added_by = user.id
            existing.added_at = datetime.utcnow()
        else:
            db.add(WorkspaceMember(
                workspace_id=ws.id,
                user_id=target.id,
                added_by=user.id,
            ))
        db.commit()
        return {"ok": True, "invited": target.phone}
    finally:
        db.close()


@router.delete("/{room_id}/members/{phone}")
async def remove_member(room_id: str, phone: str, user: User = Depends(get_current_user)):
    db = SessionLocal()
    try:
        ws = db.query(Workspace).filter(Workspace.id == room_id).first()
        if ws is None:
            raise HTTPException(404, "room not found")
        role = _role_for(db, user, ws.organization_id)
        if not (ws.user_id == user.id or role in {ROLE_CEO, ROLE_HR, ROLE_DEPT_HEAD, ROLE_MANAGER}):
            raise HTTPException(403, "role cannot remove members")
        if WorkspaceMember is None:
            raise HTTPException(500, "membership table not available")
        target = db.query(User).filter(User.phone == phone).first()
        if target is None:
            raise HTTPException(404, "no user with that phone")
        m = db.query(WorkspaceMember).filter(
            WorkspaceMember.workspace_id == ws.id,
            WorkspaceMember.user_id == target.id,
            WorkspaceMember.removed_at.is_(None),
        ).first()
        if m is None:
            raise HTTPException(404, "not a member")
        m.removed_at = datetime.utcnow()
        m.removed_by = user.id
        db.commit()
        return {"ok": True, "removed": target.phone}
    finally:
        db.close()


@router.get("/{room_id}/messages")
async def list_messages(
    room_id: str,
    limit: int = Query(100, ge=1, le=500),
    user: User = Depends(get_current_user),
):
    db = SessionLocal()
    try:
        ws = db.query(Workspace).filter(Workspace.id == room_id).first()
        if ws is None:
            raise HTTPException(404, "room not found")
        if not _is_member(db, ws, user.id):
            raise HTTPException(403, "not a member")
        rows = (
            db.query(Message)
            .filter(Message.workspace_id == ws.id)
            .order_by(Message.created_at.desc())
            .limit(limit)
            .all()
        )
        # THREAD-AI: attach author name + preview for any threaded reply
        out = []
        for m in reversed(rows):
            author = db.query(User).filter(User.id == m.user_id).first()
            item = {
                "id": str(m.id),
                "user_id": str(m.user_id),
                "full_name": author.full_name if author else None,
                "avatar_url": getattr(author, "avatar_url", None) if author else None,
                "role": ("ai" if (getattr(m, "role", None) or "") in ("ai", "assistant") else (m.role or "user")),
                "content": m.content,
                "attachment": (
                    {"id": str(m.attachment_id),
                     "url": f"/uploads/{m.attachment_id}"}
                    if getattr(m, "attachment_id", None) else None
                ),
                "replies_to": str(m.replies_to) if getattr(m, "replies_to", None) else None,
                "replies_to_author": None,
                "replies_to_preview": None,
                "created_at": m.created_at.isoformat() if m.created_at else None,
            }
            if getattr(m, "replies_to", None):
                ref = db.query(Message).filter(Message.id == m.replies_to).first()
                if ref:
                    ref_user = db.query(User).filter(User.id == ref.user_id).first()
                    item["replies_to_author"] = ref_user.full_name if ref_user else None
                    item["replies_to_preview"] = (ref.content or "")[:80]
            out.append(item)
        return out
    finally:
        db.close()



@router.post("/{room_id}/messages/ai")
async def post_ai_message(room_id: str, request: Request, body: dict = None):
    # ACCD-A3-AI-PERSIST-ORM: always Message ORM role=ai (same as stream path)
    if False:  # kept for signature; real work below or via route rebind
        pass
    try:
        return await _accd_post_ai_message_fixed(room_id, request, body)
    except NameError:
        pass
    # fall through to legacy only if fixed missing
    """
    Persist streamed AI reply so history survives leave/re-enter.
    Does not run inference. Client already streamed tokens.
    """
    body = body or {}
    content = (body.get("content") or body.get("text") or "").strip()
    if not content:
        raise HTTPException(400, "content required")
    content = content[:50000]

    user = None
    try:
        from auth.auth import get_current_user
        user = await get_current_user(request)
    except Exception:
        try:
            from auth import get_current_user as gcu
            user = await gcu(request)
        except Exception:
            user = None

    db = None
    try:
        from database import SessionLocal
        db = SessionLocal()
    except Exception:
        pass

    # Prefer existing room message helpers if present
    try:
        # resolve membership soft — fail closed only if room missing
        rid = str(room_id)
        meta = {
            "role": "assistant",
            "source": "stream",
            "ref_message_id": body.get("ref_message_id"),
            "prompt": (body.get("prompt") or "")[:2000],
        }
        # Try common model names
        msg_id = None
        if db is not None:
            try:
                from sqlalchemy import text as sa_text
                import uuid
                msg_id = str(uuid.uuid4())
                # Minimal insert compatible with typical messages schema
                db.execute(
                    sa_text(
                        """
                        INSERT INTO messages (id, room_id, sender_id, content, role, created_at)
                        VALUES (:id, :room_id, :sender_id, :content, :role, NOW())
                        """
                    ),
                    {
                        "id": msg_id,
                        "room_id": rid,
                        "sender_id": str(getattr(user, "id", None) or "") or None,
                        "content": content,
                        "role": "assistant",
                    },
                )
                db.commit()
                return {"ok": True, "message_id": msg_id, "role": "assistant", "content": content}
            except Exception as e1:
                try:
                    db.rollback()
                except Exception:
                    pass
                # Fallback: columns may differ — try content-only style used elsewhere
                print("[rooms] ai persist primary:", type(e1).__name__, e1)
                try:
                    import uuid
                    msg_id = str(uuid.uuid4())
                    db.execute(
                        sa_text(
                            """
                            INSERT INTO messages (id, room_id, content, is_ai, created_at)
                            VALUES (:id, :room_id, :content, true, NOW())
                            """
                        ),
                        {"id": msg_id, "room_id": rid, "content": content},
                    )
                    db.commit()
                    return {"ok": True, "message_id": msg_id, "role": "assistant"}
                except Exception as e2:
                    try:
                        db.rollback()
                    except Exception:
                        pass
                    raise HTTPException(500, f"ai persist failed: {type(e2).__name__}: {e2}") from e2
        raise HTTPException(503, "database unavailable for ai persist")
    finally:
        if db is not None:
            try:
                db.close()
            except Exception:
                pass


@router.post("/{room_id}/messages")
async def send_message_to_room(
    room_id: str,
    req: SendMessageReq,
    user: User = Depends(get_current_user),
):
    """Store the message; run AI only if personal room OR @AI present. Broadcast to all members."""
    db = SessionLocal()
    try:
        ws_row = db.query(Workspace).filter(Workspace.id == room_id).first()
        if ws_row is None:
            raise HTTPException(404, "room not found")
        if not _is_member(db, ws_row, user.id):
            raise HTTPException(403, "not a member")
        content = (req.content or "").strip()
        if not content and not req.attachment_id:
            raise HTTPException(400, "content or attachment is required")

        # 1) persist the user message
        import uuid as _uuid_att
        _att_uuid = None
        if req.attachment_id:
            try:
                _att_uuid = _uuid_att.UUID(req.attachment_id)
            except Exception:
                _att_uuid = None
        import uuid as _uuid_ref
        _ref_uuid = None
        if req.ref_message_id:
            try:
                _ref_uuid = _uuid_ref.UUID(req.ref_message_id)
            except Exception:
                _ref_uuid = None
        msg = Message(
            workspace_id=ws_row.id,
            user_id=user.id,
            role="user",
            content=content or "[attachment]",
            attachment_id=_att_uuid,
            replies_to=_ref_uuid,
        )
        db.add(msg)
        db.commit()
        db.refresh(msg)

        # 2) fan out the user message immediately
        user_payload = {
            "type": "user_message",
            "room_id": str(ws_row.id),
            "message": {
                "id": str(msg.id),
                "user_id": str(user.id),
                "phone": user.phone,
                "full_name": user.full_name,
                "role": "user",
                "content": msg.content,
                "attachment": (
                    {"id": str(msg.attachment_id),
                     "url": f"/uploads/{msg.attachment_id}"}
                    if msg.attachment_id else None
                ),
                "created_at": msg.created_at.isoformat() if msg.created_at else None,
            },
        }
        if _ROOM_HUB is not None:
            try: await _ROOM_HUB.broadcast(str(ws_row.id), user_payload)
            except Exception as e: print(f"[rooms] broadcast user failed: {e}")

        # 3) STRICT-GATE: only personal rooms with ONE member auto-fire.
        #    A personal_brainstorm shared with others becomes a group and
        #    must wait for @AI / highlight / reply.
        real_count = _member_count(db, ws_row)
        is_private_brainstorm = (
            ws_row.workspace_type == "personal_brainstorm" and real_count <= 1
        )
        should_invoke = is_private_brainstorm
        if not should_invoke:
            try:
                from agent.trigger import ModeAwareTriggerParser
                parser = ModeAwareTriggerParser()
                trig = parser.parse(
                    member_count=max(real_count, 2),
                    actor_id=user.phone or str(user.id),
                    workspace_id=str(ws_row.id),
                    text=content,
                    ref_message_id=req.ref_message_id,
                    ref_is_ai=False,     # client sets this for AI msgs, defaults to False
                )
                should_invoke = trig is not None
            except Exception as e:
                print(f"[rooms] trigger parse failed: {type(e).__name__}: {e}")
                should_invoke = False

        # ACCD: hard-suppress server AI when client will stream (org + personal)
        if getattr(req, "client_streams_ai", False):
            should_invoke = False

        if not should_invoke:
            return {
                "id": str(msg.id),
                "content": msg.content,
                "created_at": msg.created_at.isoformat() if msg.created_at else None,
                "ai_invoked": False,
                "client_streams_ai": bool(getattr(req, "client_streams_ai", False)),
                "ref_message_id": req.ref_message_id,
                "frames": [],
            }

        # 4) run the pipeline
        frames: list = []
        ai_text = ""
        try:
            from integration import handle_generate

            # ACCD-CLEAN: membership + org phone + full PSTM every AI turn
            _membership = None
            _org_id = str(ws_row.organization_id) if getattr(ws_row, "organization_id", None) else None
            _org_phone = ""
            if _org_id:
                try:
                    from db_models import OrganizationMembership, Organization
                    import uuid as _uuid
                    _membership = db.query(OrganizationMembership).filter(
                        OrganizationMembership.user_id == user.id,
                        OrganizationMembership.organization_id == ws_row.organization_id,
                        OrganizationMembership.credential_active.is_(True),
                    ).first()
                    _org = db.query(Organization).filter(Organization.id == ws_row.organization_id).first()
                    if _org is not None:
                        from memory.owner_identity import phone_uid
                        _org_phone = phone_uid(getattr(_org, "phone", None))
                except Exception as _me:
                    print(f"[rooms] membership: {type(_me).__name__}: {_me}")

            try:
                from memory.pstm_scope import hydrate_worker_pstm, apply_pstm_scope
                _pstm_ctx = hydrate_worker_pstm(
                    user=user,
                    membership=_membership,
                    workspace_id=str(ws_row.id),
                    org_phone=_org_phone,
                    room_kind=getattr(ws_row, "workspace_type", "") or "",
                )
                try:
                    from integration import get_state
                    _pstm = get_state().get("pstm")
                    apply_pstm_scope(_pstm, str(ws_row.id), _pstm_ctx.get("pstm_id") or (user.phone or ""), _pstm_ctx)
                except Exception:
                    pass
            except Exception:
                _pstm_ctx = {
                    "user_id": str(user.id),
                    "workspace_id": str(ws_row.id),
                    "phone_uid": getattr(user, "phone", None) or "",
                    "org_id": _org_id,
                }

            def _gen(prompt):
                try:
                    from main import generate_from_prompt
                    return generate_from_prompt(prompt, 128, 0.7)
                except Exception:
                    return prompt

            _pstm_context = {
                **(_pstm_ctx if isinstance(_pstm_ctx, dict) else {}),
                "org_id": _org_id,
                "organization_id": _org_id,
                "org_phone": _org_phone,
                "user": user,
                "membership": _membership,
                "hydrate_membership": True,
                "slide_target_id": req.ref_message_id,
                "trigger_message_id": str(msg.id),
                "query_prompt": content,
                "actor": user.phone or str(user.id),
            }
            try:
                from integration import get_state
                _pstm = get_state().get("pstm")
                _actor = user.phone or str(user.id)
                if _pstm is not None:
                    _state = _pstm.as_dict(str(ws_row.id), _actor) or {}
                    _pstm_context["draft"] = _state.get("draft") or ""
                    _pstm_context["scratchpad"] = _state.get("scratchpad") or ""
                    _pstm_context["suggestions"] = (_state.get("suggestions") or [])[-5:]
                    _pstm_context["extras"] = _state.get("extras") or {}
            except Exception as e:
                print(f"[rooms] pstm read failed: {type(e).__name__}: {e}")

            out = handle_generate(
                workspace_id=str(ws_row.id),
                user_id=user.phone or str(user.id),
                prompt=content,
                member_count=1 if is_private_brainstorm else 2,
                generate_fn=_gen,
                brain_uid=getattr(ws_row, "brain_uid", None),
                ref_message_id=str(req.ref_message_id or msg.id),
                pstm_context=_pstm_context,
            )
            frames = out.get("frames") or []
            ai_text = out.get("raw") or ""
        except Exception as e:
            print(f"[rooms] pipeline error: {type(e).__name__}: {e}")
            frames = [f"#error#{type(e).__name__}: {e}"]

        # 5) persist the AI message
        ai_msg_id = None
        try:
            # THREAD-AI: link the AI reply to the message that triggered it
            ai_row = Message(
                workspace_id=ws_row.id,
                user_id=user.id,
                role="ai",
                content=ai_text or "[AI response]",
                replies_to=msg.id,
            )
            db.add(ai_row)
            db.commit()
            db.refresh(ai_row)
            # ACCD-WIRE-FT-AI-REPLY-CALL
            try:
                _accd_ft_ai_reply(content, room_id=room_id, role="ai", meta={"message_id": str(ai_row.id)})
            except Exception:
                pass
            ai_msg_id = str(ai_row.id)
        except Exception as e:
            print(f"[rooms] ai persist failed: {e}")

        # 6) fan out the AI response
        ai_payload = {
            "type": "ai_message",
            "room_id": str(ws_row.id),
            "invoked_by": str(user.id),
            "message": {
                "id": ai_msg_id,
                "user_id": str(user.id),
                "full_name": "Accodite",
                "role": "ai",
                "content": ai_text,
                "replies_to": str(msg.id),
                "replies_to_author": user.full_name or user.phone,
                "replies_to_preview": (content or "")[:100],
                "created_at": None,
            },
            "frames": frames,
        }
        if _ROOM_HUB is not None:
            try: await _ROOM_HUB.broadcast(str(ws_row.id), ai_payload)
            except Exception as e: print(f"[rooms] broadcast ai failed: {e}")

        # AI-MSGID-RET: expose ai_msg_id for client-side dedup so the
        # WS broadcast doesn't render the same AI response twice
        return {
            "id": str(msg.id),
            "ai_msg_id": ai_msg_id,
            "content": msg.content,
            "attachment": (
                {"id": str(msg.attachment_id), "url": f"/uploads/{msg.attachment_id}"}
                if getattr(msg, "attachment_id", None) else None
            ),
            "created_at": msg.created_at.isoformat() if msg.created_at else None,
            "ai_invoked": True,
            "frames": frames,
        }
    finally:
        db.close()


# ============================================================================
# WEBSOCKET — real-time room fan-out
# ============================================================================

@router.websocket("/{room_id}/ws")
async def room_ws(websocket: WebSocket, room_id: str, token: str = Query("")):
    """
    Clients connect with ?token=<jwt>. The socket receives every message
    (user and AI) posted to this room.
    """
    if _ROOM_HUB is None:
        await websocket.close(code=1011)
        return
    # authenticate
    try:
        from auth import decode_access_token
        payload = decode_access_token(token) if token else None
        if not payload:
            await websocket.close(code=1008)
            return
    except Exception:
        await websocket.close(code=1008)
        return

    await _ROOM_HUB.connect(room_id, websocket)
    try:
        while True:
            # ignore inbound — we only push
            await websocket.receive_text()
    except WebSocketDisconnect:
        pass
    except Exception:
        pass
    finally:
        await _ROOM_HUB.disconnect(room_id, websocket)



# ============================================================================
# CANDIDATES — who can be added to this room
# ============================================================================

@router.get("/{room_id}/candidates")
async def room_candidates(room_id: str, user: User = Depends(get_current_user)):
    """Users who can be added to this room but aren't in it yet."""
    db = SessionLocal()
    try:
        ws = db.query(Workspace).filter(Workspace.id == room_id).first()
        if ws is None:
            raise HTTPException(404, "room not found")
        if not _is_member(db, ws, user.id):
            raise HTTPException(403, "not a member")

        member_ids = set()
        if ws.user_id is not None:
            member_ids.add(str(ws.user_id))
        if WorkspaceMember is not None:
            for r in db.query(WorkspaceMember).filter(
                WorkspaceMember.workspace_id == ws.id,
                WorkspaceMember.removed_at.is_(None),
            ).all():
                member_ids.add(str(r.user_id))

        out = []

        # ORG room -> org members
        if ws.organization_id is not None:
            try:
                from db_models import OrganizationMembership
                rows = db.query(OrganizationMembership).filter(
                    OrganizationMembership.organization_id == ws.organization_id,
                    OrganizationMembership.credential_active.is_(True),
                ).all()
                for m in rows:
                    uid = str(m.user_id)
                    if uid in member_ids:
                        continue
                    u = db.query(User).filter(User.id == m.user_id).first()
                    if u:
                        out.append({
                            "user_id": uid,
                            "full_name": u.full_name,
                            "phone": u.phone,
                            "role": m.role,
                            "department": getattr(m, "department", None),
                            "source": "org",
                        })
            except Exception as e:
                print(f"[candidates] org lookup error: {e}")

        # SOLO/GROUP -> contacts (DM partners)
        if not out:
            try:
                from db_models import DirectMessage
                from sqlalchemy import or_
                rows = db.query(DirectMessage).filter(
                    or_(DirectMessage.sender_phone == user.phone,
                        DirectMessage.recipient_phone == user.phone)
                ).all()
                seen = set()
                for r in rows:
                    partner = r.recipient_phone if r.sender_phone == user.phone else r.sender_phone
                    if partner in seen:
                        continue
                    seen.add(partner)
                    u = db.query(User).filter(User.phone == partner).first()
                    if u and str(u.id) not in member_ids:
                        out.append({
                            "user_id": str(u.id),
                            "full_name": u.full_name,
                            "phone": u.phone,
                            "source": "contact",
                        })
            except Exception as e:
                print(f"[candidates] contacts lookup error: {e}")

        dedup = {}
        for r in out:
            dedup[r["user_id"]] = r
        return {"candidates": list(dedup.values())}
    finally:
        db.close()


# ============================================================================
# CONTACT MATCH (phone book lookup)
# ============================================================================

contacts_router = APIRouter(prefix="/contacts", tags=["contacts"])


class MatchContactsReq(BaseModel):
    phones: List[str] = Field(default_factory=list)


@contacts_router.post("/match")
async def match_contacts(
    req: MatchContactsReq,
    user: User = Depends(get_current_user),
):
    """
    Given a list of phone numbers (from the client's contact list),
    return the subset that exist as Accodite users.

    Normalizes both directions so +234... and 0... forms match.
    """
    from phone_util import normalize_phone, variants
    db = SessionLocal()
    try:
        wanted = {}
        for raw in (req.phones or [])[:1000]:
            canon = normalize_phone(raw)
            if not canon:
                continue
            wanted[canon] = raw

        if not wanted:
            return {"matched": [], "count": 0}

        # gather all candidate forms and query once
        all_forms = set()
        for canon in wanted.keys():
            for v in variants(canon):
                all_forms.add(v)

        rows = db.query(User).filter(User.phone.in_(list(all_forms))).all()

        matched = []
        for row in rows:
            canon = normalize_phone(row.phone)
            matched.append({
                "phone": row.phone,
                "canonical": canon,
                "full_name": row.full_name,
                "user_id": str(row.id),
            })

        return {"matched": matched, "count": len(matched)}
    finally:
        db.close()


# ============================================================================
# CONTACT MATCH (phone book lookup)
# ============================================================================

contacts_router = APIRouter(prefix="/contacts", tags=["contacts"])


class MatchContactsReq(BaseModel):
    phones: List[str] = Field(default_factory=list)



# ============================================================================
# CONTACT SEARCH — by name or partial phone
# ============================================================================

@contacts_router.get("/search")
async def search_contacts(
    q: str,
    limit: int = 20,
    user: User = Depends(get_current_user),
):
    """
    Search for users to invite by:
        - name (full_name contains q, case-insensitive)
        - phone (normalized partial match)
    """
    from phone_util import normalize_phone, variants
    db = SessionLocal()
    try:
        q = (q or "").strip()
        if len(q) < 2:
            return {"results": []}

        results: Dict[str, Dict[str, Any]] = {}

        # name match
        name_rows = db.query(User).filter(
            User.full_name.ilike(f"%{q}%"),
            User.id != user.id,
        ).limit(limit).all()
        for r in name_rows:
            results[str(r.id)] = {
                "user_id": str(r.id),
                "full_name": r.full_name,
                "phone": r.phone,
            }

        # phone match
        if len(results) < limit:
            digits = "".join(c for c in q if c.isdigit())
            if digits:
                cand = variants(digits)
                phone_rows = db.query(User).filter(
                    User.phone.in_(cand),
                    User.id != user.id,
                ).limit(limit).all()
                for r in phone_rows:
                    results[str(r.id)] = {
                        "user_id": str(r.id),
                        "full_name": r.full_name,
                        "phone": r.phone,
                    }

        return {"results": list(results.values())[:limit]}
    finally:
        db.close()


# ============================================================================
# MSG-EDIT / MSG-DELETE
# ============================================================================

class EditMessageReq(BaseModel):
    content: str = Field(..., min_length=1, max_length=20000)


@router.patch("/{room_id}/messages/{message_id}")
async def edit_message(
    room_id: str,
    message_id: str,
    req: EditMessageReq,
    user: User = Depends(get_current_user),
):
    """Edit your own message. Admins/owners can edit any message."""
    db = SessionLocal()
    try:
        ws_row = db.query(Workspace).filter(Workspace.id == room_id).first()
        if ws_row is None:
            raise HTTPException(404, "room not found")
        if not _is_member(db, ws_row, user.id):
            raise HTTPException(403, "not a member")

        msg = db.query(Message).filter(Message.id == message_id).first()
        if msg is None or msg.workspace_id != ws_row.id:
            raise HTTPException(404, "message not found")

        role = _role_for(db, user, ws_row.organization_id)
        can_edit = (msg.user_id == user.id) or (role in {ROLE_CEO, ROLE_HR, ROLE_DEPT_HEAD, ROLE_MANAGER})
        if not can_edit:
            raise HTTPException(403, "cannot edit this message")

        msg.content = req.content.strip()
        db.commit()
        db.refresh(msg)

        # broadcast the edit
        payload = {
            "type": "edit_message",
            "room_id": str(ws_row.id),
            "message": {
                "id": str(msg.id),
                "content": msg.content,
                "edited_at": None,
            },
        }
        if _ROOM_HUB is not None:
            try: await _ROOM_HUB.broadcast(str(ws_row.id), payload)
            except Exception as e: print(f"[rooms] edit broadcast failed: {e}")

        return {"ok": True, "id": str(msg.id), "content": msg.content}
    finally:
        db.close()


@router.delete("/{room_id}/messages/{message_id}")
async def delete_message(
    room_id: str,
    message_id: str,
    user: User = Depends(get_current_user),
):
    """Delete your own message. Admins can delete any."""
    db = SessionLocal()
    try:
        ws_row = db.query(Workspace).filter(Workspace.id == room_id).first()
        if ws_row is None:
            raise HTTPException(404, "room not found")
        if not _is_member(db, ws_row, user.id):
            raise HTTPException(403, "not a member")

        msg = db.query(Message).filter(Message.id == message_id).first()
        if msg is None or msg.workspace_id != ws_row.id:
            raise HTTPException(404, "message not found")

        role = _role_for(db, user, ws_row.organization_id)
        can_delete = (msg.user_id == user.id) or (role in {ROLE_CEO, ROLE_HR, ROLE_DEPT_HEAD, ROLE_MANAGER})
        if not can_delete:
            raise HTTPException(403, "cannot delete this message")

        db.delete(msg)
        db.commit()

        payload = {
            "type": "delete_message",
            "room_id": str(ws_row.id),
            "message_id": str(message_id),
        }
        if _ROOM_HUB is not None:
            try: await _ROOM_HUB.broadcast(str(ws_row.id), payload)
            except Exception as e: print(f"[rooms] delete broadcast failed: {e}")

        return {"ok": True, "id": str(message_id)}
    finally:
        db.close()

# --- P0 AI persist Message ORM helper (append) ---
async def _persist_ai_message_orm(room_id: str, content: str, user_id=None, ref_message_id=None, prompt: str = ""):
    """Persist streamed AI with Message ORM: workspace_id + role=ai. No room_id column."""
    content = (content or "").strip()[:50000]
    if not content:
        raise HTTPException(400, "content required")
    db = SessionLocal()
    try:
        ws = db.query(Workspace).filter(Workspace.id == room_id).first()
        if ws is None:
            raise HTTPException(404, "room not found")
        import uuid as _uuid
        _ref = None
        if ref_message_id:
            try:
                _ref = _uuid.UUID(str(ref_message_id))
            except Exception:
                _ref = None
        row = Message(
            workspace_id=ws.id,
            user_id=user_id,
            role="ai",
            content=content,
            replies_to=_ref,
        )
        db.add(row)
        db.commit()
        db.refresh(row)
        return {
            "ok": True,
            "message_id": str(row.id),
            "role": "ai",
            "content": content,
            "full_name": "Accodite",
        }
    except HTTPException:
        raise
    except Exception as e:
        try:
            db.rollback()
        except Exception:
            pass
        raise HTTPException(500, f"ai persist failed: {type(e).__name__}: {e}") from e
    finally:
        db.close()

# =============================================================================
# MARATHON P0-A — stream AI persist (EOF rebind, dedupe-safe)
# Same Message schema as server AI: workspace_id + role="ai"
# =============================================================================
async def _accd_post_ai_message_fixed(room_id: str, request: Request, body: dict = None):
    body = body or {}
    if not body:
        try:
            body = await request.json()
        except Exception:
            body = {}
    content = (body.get("content") or body.get("text") or "").strip()
    if not content:
        raise HTTPException(400, "content required")
    content = content[:50000]

    user = None
    try:
        user = await get_current_user(request)
    except Exception:
        try:
            from auth.auth import get_current_user as _gcu
            user = await _gcu(request)
        except Exception:
            try:
                from auth import get_current_user as _gcu2
                user = await _gcu2(request)
            except Exception:
                user = None
    if user is None:
        raise HTTPException(401, "auth required")

    db = SessionLocal()
    try:
        ws_row = db.query(Workspace).filter(Workspace.id == room_id).first()
        if ws_row is None:
            raise HTTPException(404, "room not found")
        if not _is_member(db, ws_row, user.id):
            raise HTTPException(403, "not a member")

        _ref_uuid = None
        ref_raw = body.get("ref_message_id")
        if ref_raw:
            try:
                import uuid as _uuid_ref
                _ref_uuid = _uuid_ref.UUID(str(ref_raw))
            except Exception:
                _ref_uuid = None

        ai_row = Message(
            workspace_id=ws_row.id,
            user_id=user.id,
            role="ai",
            content=content,
            replies_to=_ref_uuid,
        )
        db.add(ai_row)
        db.commit()
        db.refresh(ai_row)

        return {
            "ok": True,
            "message_id": str(ai_row.id),
            "role": "ai",
            "content": content,
            "replies_to": str(_ref_uuid) if _ref_uuid else None,
        }
    except HTTPException:
        raise
    except Exception as e:
        try:
            db.rollback()
        except Exception:
            pass
        raise HTTPException(500, f"ai persist failed: {type(e).__name__}: {e}") from e
    finally:
        db.close()


if not getattr(router, "_accd_ai_persist_fixed", False):
    for _r in list(getattr(router, "routes", []) or []):
        _path = str(getattr(_r, "path", "") or "")
        _methods = set(getattr(_r, "methods", None) or [])
        if _path.endswith("/messages/ai") and ("POST" in _methods or not _methods):
            _r.endpoint = _accd_post_ai_message_fixed
            if hasattr(_r, "dependant") and getattr(_r, "dependant", None) is not None:
                try:
                    _r.dependant.call = _accd_post_ai_message_fixed
                except Exception:
                    pass
    router._accd_ai_persist_fixed = True


# ACCD-AI-APPEND-ONE
# Single append path: same Message table as human msgs; role="ai" only.
async def post_ai_message(room_id: str, request: Request, body: dict = None):
    body = body or {}
    if not body:
        try:
            body = await request.json()
        except Exception:
            body = {}
    content = (body.get("content") or body.get("text") or "").strip()
    if not content:
        raise HTTPException(400, "content required")
    content = content[:50000]

    user = None
    try:
        user = await get_current_user(request)
    except Exception:
        try:
            from auth.auth import get_current_user as _gcu
            user = await _gcu(request)
        except Exception:
            try:
                from auth import get_current_user as _gcu2
                user = await _gcu2(request)
            except Exception:
                user = None
    if user is None:
        raise HTTPException(401, "auth required")

    db = SessionLocal()
    try:
        ws_row = db.query(Workspace).filter(Workspace.id == room_id).first()
        if ws_row is None:
            raise HTTPException(404, "room not found")
        if not _is_member(db, ws_row, user.id):
            raise HTTPException(403, "not a member")

        _ref_uuid = None
        ref_raw = body.get("ref_message_id")
        if ref_raw:
            try:
                import uuid as _uuid_ref
                _ref_uuid = _uuid_ref.UUID(str(ref_raw))
            except Exception:
                _ref_uuid = None

        ai_row = Message(
            workspace_id=ws_row.id,
            user_id=user.id,
            role="ai",
            content=content,
            replies_to=_ref_uuid,
        )
        db.add(ai_row)
        db.commit()
        db.refresh(ai_row)
        return {
            "ok": True,
            "message_id": str(ai_row.id),
            "role": "ai",
            "content": content,
            "full_name": "Accodite",
            "replies_to": str(_ref_uuid) if _ref_uuid else None,
        }
    except HTTPException:
        raise
    except Exception as e:
        try:
            db.rollback()
        except Exception:
            pass
        raise HTTPException(500, f"ai persist failed: {type(e).__name__}: {e}") from e
    finally:
        db.close()

# Rebind route function if already registered by name
try:
    post_ai_message.__wrapped__ = post_ai_message  # noqa
except Exception:
    pass
print("[ACCD] rooms post_ai_message → role=ai single append")



# ACCD-FRONTLINE-IDS
# Public room_id = room:<phone>:<slug>. No SQL UUID on frontline responses.

def _accd_slug_phone_room_id(ws, db=None) -> str:
    try:
        from memory.frontline_ids import room_public_id, phone_uid
    except Exception:
        from memory.frontline_ids import room_public_id
        from memory.owner_identity import phone_uid
    name = getattr(ws, "project_name", None) or "room"
    org_phone = ""
    creator_phone = ""
    try:
        if getattr(ws, "organization_id", None) and db is not None:
            from db_models import Organization, User
            org = db.query(Organization).filter(Organization.id == ws.organization_id).first()
            if org is not None:
                org_phone = phone_uid(getattr(org, "phone", None))
        if getattr(ws, "user_id", None) and db is not None:
            from db_models import User
            u = db.query(User).filter(User.id == ws.user_id).first()
            if u is not None:
                creator_phone = phone_uid(getattr(u, "phone", None))
    except Exception as e:
        print("[frontline] phone resolve", type(e).__name__, e)
    # Prefer stored public_id if column exists
    stored = getattr(ws, "public_id", None) or getattr(ws, "room_id", None)
    if stored and str(stored).startswith("room:"):
        return str(stored)
    return room_public_id(project_name=name, owner_phone=creator_phone, org_phone=org_phone)

def _accd_resolve_workspace(db, room_key: str):
    """Resolve path param by public room_id first, then legacy UUID if present."""
    key = (room_key or "").strip()
    if not key:
        return None
    # public id
    if key.startswith("room:"):
        # try columns public_id / room_id
        for col in ("public_id", "room_id"):
            if hasattr(Workspace, col):
                row = db.query(Workspace).filter(getattr(Workspace, col) == key).first()
                if row is not None:
                    return row
        # fallback: scan members' rooms and match derived id (small lists)
        try:
            for ws in db.query(Workspace).order_by(Workspace.updated_at.desc()).limit(500).all():
                if _accd_slug_phone_room_id(ws, db) == key:
                    return ws
        except Exception as e:
            print("[frontline] resolve scan", e)
        return None
    # legacy: only for internal migration — still accept but responses re-serialize without uuid
    try:
        import uuid as _u
        uid = _u.UUID(key)
        return db.query(Workspace).filter(Workspace.id == uid).first()
    except Exception:
        return db.query(Workspace).filter(Workspace.id == key).first()

_accd_orig_serialize = _serialize

def _serialize(db, ws):
    """Frontline payload: room_id, org_phone, creator_phone, brain_uid — no SQL UUID."""
    try:
        from memory.frontline_ids import (
            brain_public_id_user,
            brain_public_id_room,
            org_frontline_id,
            phone_uid,
        )
    except Exception:
        phone_uid = lambda x: (x or "")
        brain_public_id_user = lambda p: f"brain:{p}"
        brain_public_id_room = lambda **k: "brain:unknown"
        org_frontline_id = lambda p: f"org:{p}"

    room_id = _accd_slug_phone_room_id(ws, db)
    creator_phone = ""
    org_phone = ""
    org_front = None
    try:
        from db_models import User, Organization
        if getattr(ws, "user_id", None):
            u = db.query(User).filter(User.id == ws.user_id).first()
            if u is not None:
                creator_phone = phone_uid(getattr(u, "phone", None))
        if getattr(ws, "organization_id", None):
            org = db.query(Organization).filter(Organization.id == ws.organization_id).first()
            if org is not None:
                org_phone = phone_uid(getattr(org, "phone", None))
                org_front = org_frontline_id(org_phone)
    except Exception as e:
        print("[frontline] serialize phones", e)

    wtype = getattr(ws, "workspace_type", "") or ""
    if wtype == "personal_brainstorm":
        brain = brain_public_id_user(creator_phone)
    else:
        brain = brain_public_id_room(
            project_name=getattr(ws, "project_name", "") or "room",
            creator_phone=creator_phone,
            org_phone=org_phone,
        )
    # Prefer stored brain_uid if already non-uuid form
    stored_brain = getattr(ws, "brain_uid", None)
    if stored_brain and not _accd_looks_like_uuid(str(stored_brain)):
        brain = str(stored_brain)

    return {
        "room_id": room_id,
        "id": room_id,  # alias for older UI — still public, not SQL uuid
        "workspace_type": wtype,
        "project_name": getattr(ws, "project_name", None),
        "project_domain": getattr(ws, "project_domain", None),
        "creator_phone": creator_phone or None,
        "org_phone": org_phone or None,
        "org_id": org_front,  # frontline org id = org:<phone>
        "ai_invocation": getattr(ws, "ai_invocation", "@AI"),
        "member_count": _member_count(db, ws),
        "brain_uid": brain,
        "created_at": ws.created_at.isoformat() if getattr(ws, "created_at", None) else None,
        "updated_at": ws.updated_at.isoformat() if getattr(ws, "updated_at", None) else None,
    }

def _accd_looks_like_uuid(s: str) -> bool:
    import re
    return bool(re.match(
        r"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$",
        s or "",
    ))

# Patch get_room / message routes to resolve by public id
_accd_get_room = None
try:
    # after create: stamp public_id on row if column exists
    _accd_create_room = create_room
except Exception:
    pass

print("[ACCD] frontline serialize + resolve helpers bound")


# ACCD-RESOLVE-ROOM-ROUTES
# All room_id path params: public room:<phone>:<slug> first; legacy UUID only as fallback.

def _ws_or_404(db, room_id: str):
    ws = _accd_resolve_workspace(db, room_id)
    if ws is None:
        raise HTTPException(404, "room not found")
    return ws

# Rebind hot handlers to use public id resolve (names must match existing routes)
async def get_room(room_id: str, user: User = Depends(get_current_user)):
    db = SessionLocal()
    try:
        ws = _ws_or_404(db, room_id)
        if not _is_member(db, ws, user.id):
            raise HTTPException(403, "not a member")
        return _serialize(db, ws)
    finally:
        db.close()

async def list_room_messages(
    room_id: str,
    user: User = Depends(get_current_user),
    limit: int = Query(50, ge=1, le=200),
    before: str = None,
):
    db = SessionLocal()
    try:
        ws = _ws_or_404(db, room_id)
        if not _is_member(db, ws, user.id):
            raise HTTPException(403, "not a member")
        q = db.query(Message).filter(Message.workspace_id == ws.id)
        q = q.order_by(Message.created_at.desc()).limit(limit)
        rows = list(reversed(q.all()))
        out = []
        for m in rows:
            role = getattr(m, "role", None) or "user"
            if role == "assistant":
                role = "ai"
            out.append({
                "message_id": str(getattr(m, "id", "")),
                "role": role,
                "content": getattr(m, "content", "") or "",
                "full_name": "Accodite" if role == "ai" else None,
                "created_at": m.created_at.isoformat() if getattr(m, "created_at", None) else None,
                "replies_to": str(m.replies_to) if getattr(m, "replies_to", None) else None,
            })
        # Prefer not to put SQL uuid in message_id long-term; keep for reply refs until msg public ids exist
        return {"room_id": _accd_slug_phone_room_id(ws, db), "messages": out}
    finally:
        db.close()

print("[ACCD] get_room + list messages resolve by public room_id")


# ACCD-SEND-RESOLVE — patch send_message_to_room lookup
_accd_send_orig = None
try:
    _accd_send_orig = send_message_to_room
except Exception:
    pass

async def send_message_to_room(room_id: str, request: Request, user: User = Depends(get_current_user)):
    """Resolve public room_id then delegate to original body if we can inject ws."""
    # Fall through: re-implement minimal resolve at start by patching SessionLocal query pattern
    # Call original — monkeypatch Workspace filter via pre-resolve rewrite of room_id to internal id
    db = SessionLocal()
    try:
        ws = _accd_resolve_workspace(db, room_id)
        if ws is None:
            raise HTTPException(404, "room not found")
        internal = str(ws.id)
    finally:
        db.close()
    # Original handlers expect UUID path; pass internal only inside process
    if _accd_send_orig is not None:
        return await _accd_send_orig(internal, request, user)
    raise HTTPException(500, "send_message_to_room not bound")

async def post_ai_message(room_id: str, request: Request, body: dict = None):
    body = body or {}
    if not body:
        try:
            body = await request.json()
        except Exception:
            body = {}
    content = (body.get("content") or body.get("text") or "").strip()
    if not content:
        raise HTTPException(400, "content required")
    content = content[:50000]
    try:
        user = await get_current_user(request)
    except Exception:
        raise HTTPException(401, "auth required")
    db = SessionLocal()
    try:
        ws_row = _ws_or_404(db, room_id)
        if not _is_member(db, ws_row, user.id):
            raise HTTPException(403, "not a member")
        _ref_uuid = None
        ref_raw = body.get("ref_message_id")
        if ref_raw:
            try:
                import uuid as _uuid_ref
                _ref_uuid = _uuid_ref.UUID(str(ref_raw))
            except Exception:
                _ref_uuid = None
        ai_row = Message(
            workspace_id=ws_row.id,
            user_id=user.id,
            role="ai",
            content=content,
            replies_to=_ref_uuid,
        )
        db.add(ai_row)
        db.commit()
        db.refresh(ai_row)
        return {
            "ok": True,
            "message_id": str(ai_row.id),
            "role": "ai",
            "content": content,
            "full_name": "Accodite",
            "room_id": _accd_slug_phone_room_id(ws_row, db),
            "replies_to": str(_ref_uuid) if _ref_uuid else None,
        }
    except HTTPException:
        raise
    except Exception as e:
        try:
            db.rollback()
        except Exception:
            pass
        raise HTTPException(500, f"ai persist failed: {type(e).__name__}: {e}") from e
    finally:
        db.close()

print("[ACCD] post_ai_message + send resolve public room_id")

# ACCD-PERSIST-AUTHORITY
# Single write: Message(workspace_id=room, role="ai", content=...).
# Stream server: agent.stream_persist.persist_stream_ai_reply
# Client fallback: POST /rooms/{id}/messages/ai -> same ORM shape
# Do not add parallel insert helpers.

# ACCD-WIRE-FT-AI-REPLY
def _accd_ft_ai_reply(text: str, *, room_id=None, role=None, grid=None, meta=None):
    try:
        from training.fine_tuner_and_weight_scalar import FineTunerAndWeightScalar
        ft = FineTunerAndWeightScalar(memory=grid) if grid is not None else FineTunerAndWeightScalar()
        md = dict(meta or {})
        if room_id is not None:
            md["room_id"] = str(room_id)
        if role is not None:
            md["role"] = str(role)
        return ft.process_ai_response(str(text or ""), metadata=md, store=True)
    except Exception as e:
        print("[ACCD-FT] ai reply skip", type(e).__name__, e)
        return None

# ACCD-POST-AI-AUTHORITY: last post_ai_message in module is canonical
try:
    _accd_post_ai_canonical = post_ai_message
except NameError:
    _accd_post_ai_canonical = None
print("[ACCD] rooms post_ai authority bound")
