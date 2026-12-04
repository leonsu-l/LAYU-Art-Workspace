package studio.api.task;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;
import studio.api.common.ApiException;
import studio.api.common.Json;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/** Assemble each response from one database snapshot. The public view never reads an execution snapshot. */
final class TaskViews {
    private final JdbcTemplate db;
    private final NamedParameterJdbcTemplate queries;
    private final TransactionTemplate reads;
    private final Json json;

    TaskViews(JdbcTemplate db, TransactionTemplate writes, Json json) {
        this.db = db;
        this.json = json;
        queries = new NamedParameterJdbcTemplate(db);
        reads = new TransactionTemplate(writes.getTransactionManager());
        reads.setReadOnly(true);
        reads.setIsolationLevel(TransactionDefinition.ISOLATION_REPEATABLE_READ);
    }

    List<ObjectNode> list(String owner) { return reads.execute(tx -> tasks(owner, null)); }

    ObjectNode get(String owner, String id) {
        return reads.execute(tx -> {
            var rows = tasks(owner, id);
            if (!rows.isEmpty()) return rows.getFirst();
            if (!db.queryForList("SELECT id FROM tasks WHERE id=? AND owner_id=? UNION ALL " +
                    "SELECT id FROM deleted_tasks WHERE id=? AND owner_id=?", String.class, id, owner, id, owner).isEmpty()) throw gone();
            throw ApiException.notFound();
        });
    }

    static ApiException gone() { return new ApiException("VALIDATION", "此任务已删除或到期，不能恢复或重放。", 410, false); }

    private List<ObjectNode> tasks(String owner, String id) {
        String sql = "SELECT t.id,t.task_json,n.tree_id,n.parent_node_id,n.parent_image_id,w.expires_at,w.retention_days " +
                "FROM tasks t JOIN worktree_nodes n ON n.live_task_id=t.id JOIN worktrees w ON w.id=n.tree_id " +
                "WHERE t.owner_id=? AND " + Worktrees.VISIBLE;
        long now = System.currentTimeMillis();
        var legacy = new HashMap<String, List<ObjectNode>>();
        var byTree = new HashMap<String, List<ObjectNode>>();
        var rows = db.query(sql + (id == null ? " ORDER BY t.sequence_no DESC" : " AND t.id=?"), (rs, i) -> {
            var task = json.object(rs.getString("task_json"));
            String tree = rs.getString("tree_id");
            task.put("treeId", tree).put("parentTaskId", rs.getString("parent_node_id"))
                    .put("parentImageId", rs.getString("parent_image_id")).put("treeNodeCount", 0);
            byTree.computeIfAbsent(tree, k -> new ArrayList<>()).add(task);
            projectImages(rs.getString("id"), task.at("/result/images"), expiry(rs), rs.getObject("retention_days", Integer.class), legacy);
            return task;
        }, id == null ? new Object[]{owner, now} : new Object[]{owner, now, id});
        fillLegacyIds(legacy);
        var trees = new ArrayList<>(byTree.keySet());
        // Chunk bulk lookups to stay below JDBC parameter limits even for very large task rolls.
        for (int i = 0; i < trees.size(); i += 512) {
            queries.query("SELECT n.tree_id,COUNT(*) FROM worktree_nodes n LEFT JOIN tasks t ON t.id=n.live_task_id " +
                            "WHERE n.tree_id IN (:ids) AND " + Worktrees.PREVIEW_NODE + " GROUP BY n.tree_id",
                    Map.of("ids", trees.subList(i, Math.min(i + 512, trees.size()))), rs -> {
                        int count = rs.getInt(2);
                        byTree.get(rs.getString(1)).forEach(task -> task.put("treeNodeCount", count));
                    });
        }
        return rows;
    }

    ObjectNode worktree(String owner, String tree, String cursor, String limit) {
        long after = cursor == null ? 0 : number(cursor, Long.MAX_VALUE);
        int size = limit == null ? 100 : (int) number(limit, 200);
        return reads.execute(tx -> page(owner, tree, after, size));
    }

    private ObjectNode page(String owner, String tree, long after, int size) {
        String nodes = " FROM worktree_nodes n LEFT JOIN tasks t ON t.id=n.live_task_id ";
        var headers = db.query("SELECT w.retention_state,w.retention_days,w.expires_at FROM worktrees w WHERE w.id=? AND w.owner_id=? AND " +
                        Worktrees.VISIBLE + " AND EXISTS (SELECT 1" + nodes + "WHERE n.tree_id=w.id AND " + Worktrees.PREVIEW_NODE + ")",
                (rs, i) -> json.object().put("treeId", tree).put("rootTaskId", tree).put("retentionState", rs.getString(1))
                        .put("retentionDays", rs.getObject(2, Integer.class)).put("expiresAt", expiry(rs)),
                tree, owner, System.currentTimeMillis());
        if (headers.isEmpty()) throw ApiException.notFound();
        ObjectNode header = headers.getFirst();
        String expiry = header.get("expiresAt").textValue();
        Integer days = header.get("retentionDays").isNull() ? null : header.get("retentionDays").intValue();
        var rows = db.query("SELECT n.node_id,n.parent_node_id,n.parent_image_id,n.created_at,n.created_seq,t.status,t.task_json" + nodes +
                        "WHERE n.tree_id=? AND n.created_seq>? AND " + Worktrees.PREVIEW_NODE + " ORDER BY n.created_seq LIMIT ?",
                (rs, i) -> new PreviewRow(rs.getLong("created_seq"), rs.getString("node_id"), rs.getString("parent_node_id"),
                        rs.getString("parent_image_id"), rs.getString("created_at"), rs.getString("status"), rs.getString("task_json")),
                tree, after, size + 1);
        var output = header.putArray("nodes");
        var legacy = new HashMap<String, List<ObjectNode>>();
        var live = new HashMap<String, ObjectNode>();
        for (var row : rows.subList(0, Math.min(rows.size(), size))) {
            var node = output.addObject().put("nodeId", row.id).put("parentNodeId", row.parent)
                    .put("parentImageId", row.image).put("createdAt", row.createdAt);
            if (row.status == null) {
                node.put("status", "deleted");
                continue;
            }
            node.put("status", row.status);
            var task = json.object(row.taskJson);
            for (String key : List.of("provider", "model", "prompt", "expectedImageCount", "expectedAspectRatio", "requestedSize"))
                if (task.has(key)) node.set(key, task.get(key));
            node.put("referenceImageCount", task.path("referenceImageCount").asInt(0));
            node.putArray("extraReferenceImageIds");
            live.put(row.id, node);
            JsonNode images = task.at("/result/images");
            if (!images.isArray()) images = json.mapper().createArrayNode();
            node.set("images", images);
            projectImages(row.id, images, expiry, days, legacy);
        }
        fillLegacyIds(legacy);
        if (!live.isEmpty()) {
            queries.query("SELECT child_task_id,source_image_id FROM task_extra_gallery_refs WHERE child_task_id IN (:ids) ORDER BY child_task_id,ordinal",
                    Map.of("ids", live.keySet()), rs -> {
                        live.get(rs.getString(1)).withArray("extraReferenceImageIds").add(rs.getString(2));
                    });
        }
        return header.put("nextCursor", rows.size() > size ? Long.toString(rows.get(size - 1).seq) : null);
    }

    private record PreviewRow(long seq, String id, String parent, String image, String createdAt, String status, String taskJson) {}

    private static void projectImages(String task, JsonNode images, String expiry, Integer days, Map<String, List<ObjectNode>> legacy) {
        for (JsonNode image : images) {
            if (image instanceof ObjectNode entry) {
                entry.put("expiresAt", expiry).put("retentionDays", days);
                if (!entry.hasNonNull("id") && entry.hasNonNull("url"))
                    legacy.computeIfAbsent(task, k -> new ArrayList<>()).add(entry);
            }
        }
    }

    private void fillLegacyIds(Map<String, List<ObjectNode>> legacy) {
        var ids = new ArrayList<>(legacy.keySet());
        for (int i = 0; i < ids.size(); i += 512) {
            queries.query("SELECT task_id,url,id FROM images WHERE task_id IN (:ids)",
                    Map.of("ids", ids.subList(i, Math.min(i + 512, ids.size()))), rs -> {
                        String url = rs.getString(2), id = rs.getString(3);
                        for (var entry : legacy.get(rs.getString(1)))
                            if (url.equals(entry.path("url").textValue())) entry.put("id", id);
                    });
        }
    }

    static String expiry(ResultSet rs) throws SQLException {
        Long millis = rs.getObject("expires_at", Long.class);
        return millis == null ? null : Instant.ofEpochMilli(millis).toString();
    }

    private static long number(String value, long max) {
        try {
            long parsed = Long.parseLong(value);
            if (parsed < 1 || parsed > max) throw new NumberFormatException();
            return parsed;
        } catch (NumberFormatException invalid) { throw ApiException.validation("工作树分页参数无效。"); }
    }
}
