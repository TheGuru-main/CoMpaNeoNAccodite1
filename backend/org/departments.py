"""Accodite Department Rooms."""
import uuid
from org.room_types import DEPARTMENT

def create_department_room(*, session, organization_id, department_name, created_by):
    from db_models import AIBrain, Workspace
    try:
        from db.models_org import WorkspaceMember
    except ImportError:
        try:
            from models_org import WorkspaceMember
        except ImportError:
            WorkspaceMember = None

    existing = (
        session.query(Workspace)
        .filter_by(
            organization_id=organization_id,
            workspace_type=DEPARTMENT,
            project_name=department_name,
        )
        .first()
    )
    if existing:
        return existing

    room = Workspace(
        id=uuid.uuid4(),
        user_id=created_by,
        organization_id=organization_id,
        workspace_type=DEPARTMENT,
        project_name=department_name,
        project_domain="general",
        ai_invocation="@AI",
    )
    session.add(room)
    session.flush()
    try:
        session.add(AIBrain(
            id=uuid.uuid4(),
            ai_uid="ws-%s-brain" % room.id,
            scope_type="team_workspace",
            organization_id=organization_id,
            workspace_id=room.id,
            memorygrid_uid="mg-ws-%s-brain" % room.id,
            is_active=True,
        ))
    except Exception as e:
        print("[ACCD-DEPT] AIBrain", type(e).__name__, e)
    if WorkspaceMember is not None and created_by is not None:
        try:
            session.add(WorkspaceMember(
                workspace_id=room.id,
                user_id=created_by,
                added_by=created_by,
            ))
        except Exception as e:
            print("[ACCD-DEPT] member", type(e).__name__, e)
    session.flush()
    return room
