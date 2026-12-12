-- 0002_vector_seats_and_scope.sql
CREATE TABLE IF NOT EXISTS grid_vector_seats (
    id SERIAL PRIMARY KEY,
    owner_key VARCHAR(160) NOT NULL,
    grid_ns VARCHAR(48) NOT NULL,
    doc_uid TEXT NOT NULL,
    object_name VARCHAR(255) NOT NULL,
    workspace_id VARCHAR(128) DEFAULT '',
    start_row INTEGER NOT NULL DEFAULT 1,
    start_col INTEGER NOT NULL DEFAULT 0,
    vector_seat INTEGER,
    qkv_sig JSONB DEFAULT '[]'::jsonb,
    metadata JSONB DEFAULT '{}'::jsonb,
    updated_at TIMESTAMP WITHOUT TIME ZONE DEFAULT NOW(),
    CONSTRAINT uq_grid_vector_seat_owner_ns_uid UNIQUE (owner_key, grid_ns, doc_uid)
);
CREATE INDEX IF NOT EXISTS idx_gvs_owner_ns ON grid_vector_seats (owner_key, grid_ns);
CREATE INDEX IF NOT EXISTS idx_gvs_row_col ON grid_vector_seats (start_row, start_col);
CREATE INDEX IF NOT EXISTS idx_gvs_workspace ON grid_vector_seats (workspace_id);
ALTER TABLE workspaces ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMP WITHOUT TIME ZONE;
CREATE INDEX IF NOT EXISTS idx_ws_org_type ON workspaces (organization_id, workspace_type);
CREATE INDEX IF NOT EXISTS idx_om_user_org_active ON organization_memberships (user_id, organization_id, credential_active);
