DROP TABLE IF EXISTS share_links, shares, file_chunks, chunks, nodes, users, session CASCADE;

CREATE TABLE users (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    email text NOT NULL UNIQUE,
    password_hash text NOT NULL,
    storage_used bigint NOT NULL DEFAULT 0,
    storage_quota bigint NOT NULL DEFAULT 104857600, -- 100 MB
    created_at timestamptz NOT NULL DEFAULT now()
);

-- files & folders
CREATE TABLE nodes (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    parent_id uuid REFERENCES nodes(id) ON DELETE CASCADE, 
    type text NOT NULL CHECK (type IN ('file', 'folder')),
    name text NOT NULL,
    size bigint NOT NULL DEFAULT 0,
    mime_type text,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE NULLS NOT DISTINCT (owner_id, parent_id, name)
);
CREATE INDEX ON nodes (parent_id);

-- actual file content
-- always unique and <= 1MB
CREATE TABLE chunks (
    hash bytea PRIMARY KEY, -- sha-256 hash of the chunk
    data bytea NOT NULL,
    ref_count int NOT NULL DEFAULT 0
);

-- which chunks make up a file, in order
CREATE TABLE file_chunks (
    node_id uuid NOT NULL REFERENCES nodes(id) ON DELETE CASCADE,
    idx int NOT NULL,
    hash bytea NOT NULL REFERENCES chunks(hash),
    PRIMARY KEY (node_id, idx)
);

-- sharing a node with another user
CREATE TABLE shares (
    node_id uuid NOT NULL REFERENCES nodes(id) ON DELETE CASCADE,
    user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    permission text NOT NULL CHECK (permission IN ('view', 'edit')),
    PRIMARY KEY (node_id, user_id)
);

CREATE TABLE share_links (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    node_id uuid NOT NULL REFERENCES nodes(id) ON DELETE CASCADE,
    token text NOT NULL UNIQUE,
    password_hash text, 
    expires_at timestamptz,
    max_downloads int,
    download_count int NOT NULL DEFAULT 0,
    created_at timestamptz NOT NULL DEFAULT now()
);