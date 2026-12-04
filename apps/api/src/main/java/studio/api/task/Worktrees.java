package studio.api.task;

import org.springframework.jdbc.core.JdbcTemplate;
import studio.api.storage.GalleryFiles.Source;

import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;

/** All lineage and retention mutations run in the caller's runtime_lock transaction. */
public final class Worktrees {
    public static final String IMAGE_TREE = " JOIN worktree_nodes n ON n.live_task_id=i.task_id JOIN worktrees w ON w.id=n.tree_id ";
    public static final String VISIBLE = "(w.retention_state IN ('pending','permanent') OR w.expires_at>? OR " +
            "EXISTS (SELECT 1 FROM worktree_holds h WHERE h.tree_id=w.id))";
    static final String PREVIEW_NODE = "(n.live_task_id IS NULL OR t.status<>'failed')";
    private final JdbcTemplate db;

    Worktrees(JdbcTemplate db) { this.db = db; }

    void attach(String id, String owner, String now, List<ReferenceInputs.GalleryRef> refs, Map<String, Source> sources) {
        Source parent = refs.isEmpty() ? null : sources.get(refs.getFirst().imageId());
        String tree = parent == null ? id : parent.treeId();
        if (parent == null) {
            db.update("INSERT INTO worktrees(id,owner_id,retention_state,created_at,updated_at) VALUES(?,?,'pending',?,?)",
                    id, owner, now, now);
        }
        db.update("INSERT INTO worktree_nodes(node_id,tree_id,owner_id,live_task_id,parent_node_id,parent_image_id,created_seq,created_at) " +
                        "SELECT id,?,owner_id,id,?,?,sequence_no,created_at FROM tasks WHERE id=?",
                tree, parent == null ? null : parent.task().taskId(), parent == null ? null : parent.id(), id);
        var held = new LinkedHashSet<String>();
        held.add(tree);
        for (int i = 1; i < refs.size(); i++) {
            var ref = refs.get(i);
            Source source = sources.get(ref.imageId());
            db.update("INSERT INTO task_extra_gallery_refs(child_task_id,ordinal,source_tree_id,source_task_id,source_image_id) VALUES(?,?,?,?,?)",
                    id, ref.ordinal(), source.treeId(), source.task().taskId(), source.id());
            held.add(source.treeId());
        }
        for (String treeId : held)
            db.update("INSERT INTO worktree_holds(child_task_id,tree_id) VALUES(?,?)", id, treeId);
    }

    void finish(String task, Long candidate, Integer policyDays, String now) {
        String held = " WHERE id IN (SELECT tree_id FROM worktree_holds WHERE child_task_id=?)";
        if (candidate == null) {
            db.update("UPDATE worktrees SET retention_state='permanent',expires_at=NULL,retention_days=NULL,updated_at=?" + held, now, task);
        } else {
            db.update("UPDATE worktrees SET retention_state='finite',expires_at=?,retention_days=?,updated_at=?" + held +
                    " AND retention_state<>'permanent' AND (expires_at IS NULL OR expires_at<?)", candidate, policyDays, now, task, candidate);
        }
        release(task);
    }

    void release(String task) { db.update("DELETE FROM worktree_holds WHERE child_task_id=?", task); }

    /** Only the path above the changed leaf can have lost its last preview descendant.
     * Failed tasks keep their TaskRoll entries even if their deleted parent is pruned. */
    void prune(String nodeId) {
        var node = db.queryForObject("SELECT tree_id,parent_node_id,live_task_id FROM worktree_nodes WHERE node_id=?",
                (rs, i) -> new Node(rs.getString(1), rs.getString(2), rs.getString(3)), nodeId);
        String candidate = node.liveTask == null ? nodeId : node.parent;
        while (candidate != null) {
            var leaves = db.query("SELECT g.parent_node_id FROM worktree_nodes g WHERE g.node_id=? AND g.live_task_id IS NULL " +
                            "AND NOT EXISTS (SELECT 1 FROM worktree_nodes n LEFT JOIN tasks t ON t.id=n.live_task_id " +
                            "WHERE n.parent_node_id=g.node_id AND " + PREVIEW_NODE + ")",
                    (rs, i) -> rs.getString(1), candidate);
            if (leaves.isEmpty()) break;
            // Any remaining direct children were failed tasks. A pruned parent has no edge to display.
            db.update("UPDATE worktree_nodes SET parent_node_id=NULL,parent_image_id=NULL WHERE parent_node_id=?", candidate);
            db.update("DELETE FROM worktree_nodes WHERE node_id=?", candidate);
            candidate = leaves.getFirst();
        }
        db.update("DELETE FROM worktrees WHERE id=? AND NOT EXISTS (SELECT 1 FROM worktree_nodes WHERE tree_id=?)",
                node.tree, node.tree);
    }

    private record Node(String tree, String parent, String liveTask) {}
}
