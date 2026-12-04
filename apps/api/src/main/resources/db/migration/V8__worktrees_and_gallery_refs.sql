CREATE TABLE worktrees (
    id VARCHAR(36) PRIMARY KEY,
    owner_id VARCHAR(64) NOT NULL,
    retention_state VARCHAR(16) NOT NULL CHECK (retention_state IN ('pending','finite','permanent')),
    expires_at BIGINT,
    retention_days INTEGER CHECK (retention_days BETWEEN 1 AND 3650),
    created_at VARCHAR(40) NOT NULL,
    updated_at VARCHAR(40) NOT NULL,
    UNIQUE (id, owner_id),
    CHECK ((retention_state = 'finite' AND expires_at IS NOT NULL) OR
           (retention_state <> 'finite' AND expires_at IS NULL AND retention_days IS NULL))
);
CREATE INDEX worktrees_expiry ON worktrees(retention_state, expires_at);

CREATE TABLE worktree_nodes (
    node_id VARCHAR(36) PRIMARY KEY,
    tree_id VARCHAR(36) NOT NULL,
    owner_id VARCHAR(64) NOT NULL,
    live_task_id VARCHAR(36) UNIQUE REFERENCES tasks(id) ON DELETE SET NULL,
    parent_node_id VARCHAR(36),
    parent_image_id VARCHAR(36),
    created_seq BIGINT NOT NULL,
    created_at VARCHAR(40) NOT NULL,
    CHECK (live_task_id IS NULL OR live_task_id = node_id),
    FOREIGN KEY (tree_id, owner_id) REFERENCES worktrees(id, owner_id),
    UNIQUE (tree_id, node_id),
    FOREIGN KEY (tree_id, parent_node_id) REFERENCES worktree_nodes(tree_id, node_id),
    UNIQUE (tree_id, created_seq)
);
CREATE INDEX worktree_nodes_parent ON worktree_nodes(parent_node_id);

-- Source IDs are historical edges. Removing a source never removes or blocks its children.
CREATE TABLE task_extra_gallery_refs (
    child_task_id VARCHAR(36) NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    ordinal INTEGER NOT NULL CHECK (ordinal >= 0),
    source_tree_id VARCHAR(36) NOT NULL,
    source_task_id VARCHAR(36) NOT NULL,
    source_image_id VARCHAR(36) NOT NULL,
    PRIMARY KEY (child_task_id, ordinal)
);
CREATE TABLE worktree_holds (
    child_task_id VARCHAR(36) NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    tree_id VARCHAR(36) NOT NULL REFERENCES worktrees(id) ON DELETE CASCADE,
    PRIMARY KEY (child_task_id, tree_id)
);
CREATE INDEX worktree_holds_tree ON worktree_holds(tree_id);

-- All originals in a V5–V7 task were published with one policy. Recover that policy
-- from the stored image metadata, never from the provider timestamp or today's settings.
INSERT INTO worktrees(id, owner_id, retention_state, expires_at, retention_days, created_at, updated_at)
SELECT t.id, t.owner_id,
       CASE WHEN t.status <> 'succeeded' THEN 'pending'
            WHEN t.expires_at IS NULL THEN 'permanent' ELSE 'finite' END,
       CASE WHEN t.status = 'succeeded' THEN t.expires_at END,
       CASE WHEN t.status = 'succeeded' AND t.expires_at IS NOT NULL THEN
           (SELECT CAST(REGEXP_SUBSTR(i.image_json, '"retentionDays"\s*:\s*([0-9]+)', 1, 1, '', 1) AS INTEGER)
              FROM images i WHERE i.task_id=t.id ORDER BY i.id LIMIT 1) END,
       t.created_at, t.updated_at
FROM tasks t;

INSERT INTO worktree_nodes(node_id, tree_id, owner_id, live_task_id, created_seq, created_at)
SELECT id, id, owner_id, id, sequence_no, created_at FROM tasks;
INSERT INTO worktree_holds(child_task_id, tree_id)
SELECT id, id FROM tasks WHERE status IN ('queued','running');

DROP INDEX tasks_expiry;
ALTER TABLE tasks DROP COLUMN expires_at;
