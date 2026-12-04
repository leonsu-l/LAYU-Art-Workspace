package studio.api.task;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.flywaydb.core.Flyway;
import org.h2.jdbcx.JdbcDataSource;
import org.junit.jupiter.api.Test;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import studio.api.common.Json;

import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;

class WorktreeMigrationTest {
    @Test void upgradesAllV7StatusesAndPreservesFinitePolicyFrameIdentityQueueAndTombstones() {
        var source = new JdbcDataSource();
        source.setURL("jdbc:h2:mem:" + UUID.randomUUID() + ";MODE=PostgreSQL;DB_CLOSE_DELAY=-1");
        var db = new JdbcTemplate(source);
        var json = new Json(new ObjectMapper());
        try {
            Flyway.configure().dataSource(source).target("7").load().migrate();
            long deadline = Instant.now().plus(Duration.ofDays(2)).toEpochMilli();
            for (String root : List.of("permanent", "finite", "queued", "running", "failed")) {
                String status = List.of("permanent", "finite").contains(root) ? "succeeded" : root;
                var task = json.object().put("id", root).put("status", status);
                if (root.equals("finite")) {
                    var frames = task.putObject("result").putArray("images");
                    for (var id : List.of("z", "a")) frames.addObject().put("url", "/api/images/" + id).put("expiresAt", "stale");
                }
                db.update("INSERT INTO tasks(id,owner_id,status,request_hash,task_json,snapshot,created_at,updated_at,expires_at) " +
                        "VALUES(?,'legacy',?,'original-hash',?,'original-cipher','created','updated',?)", root, status, json.write(task),
                        root.equals("finite") ? deadline : null);
            }
            for (var id : List.of("a", "z")) {
                var image = json.object().put("id", id).put("url", "/api/images/" + id)
                        .put("prompt", "literal \"retentionDays\":100 in the prompt").put("retentionDays", 9);
                db.update("INSERT INTO images(id,task_id,owner_id,url,bytes,image_json) VALUES(?,'finite','legacy',?,32,?)",
                        id, image.get("url").textValue(), json.write(image));
            }
            db.update("INSERT INTO deleted_tasks VALUES('removed','legacy')");
            Flyway.configure().dataSource(source).load().migrate();
            assertEquals(5, db.queryForObject("SELECT COUNT(*) FROM tasks t JOIN worktree_nodes n ON n.node_id=t.id " +
                    "JOIN worktrees w ON n.tree_id=w.id WHERE n.node_id=n.tree_id AND n.live_task_id=t.id AND n.parent_node_id IS NULL " +
                    "AND n.created_seq=t.sequence_no AND w.owner_id=t.owner_id AND t.snapshot='original-cipher' AND t.request_hash='original-hash'", Integer.class));
            var expected = Map.of("permanent", "permanent", "finite", "finite", "queued", "pending", "running", "pending", "failed", "pending");
            expected.forEach((id, state) -> assertEquals(state, db.queryForObject("SELECT retention_state FROM worktrees WHERE id=?", String.class, id)));
            assertEquals(deadline, db.queryForObject("SELECT expires_at FROM worktrees WHERE id='finite'", Long.class));
            assertEquals(9, db.queryForObject("SELECT retention_days FROM worktrees WHERE id='finite'", Integer.class));
            assertEquals(0, db.queryForObject("SELECT COUNT(*) FROM worktrees WHERE id<>'finite' AND (retention_days IS NOT NULL OR expires_at IS NOT NULL)", Integer.class));
            assertEquals(List.of("queued", "running"), db.queryForList("SELECT tree_id FROM worktree_holds WHERE child_task_id=tree_id ORDER BY tree_id", String.class));
            var views = new TaskViews(db, new TransactionTemplate(new DataSourceTransactionManager(source)), json);
            var task = views.get("legacy", "finite");
            assertEquals("z", task.at("/result/images/0/id").textValue());
            assertEquals("a", task.at("/result/images/1/id").textValue());
            assertEquals(Instant.ofEpochMilli(deadline).toString(), task.at("/result/images/0/expiresAt").textValue());
            assertEquals(0, views.get("legacy", "failed").get("treeNodeCount").intValue());
            assertEquals(410, assertThrows(studio.api.common.ApiException.class, () -> views.get("legacy", "removed")).status());
            assertThrows(DataIntegrityViolationException.class, () -> db.update("UPDATE worktree_nodes SET parent_node_id='permanent' WHERE node_id='finite'"));
        } finally { db.execute("SHUTDOWN"); }
    }
}
