package studio.api.storage;

import org.springframework.dao.DataAccessException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.transaction.TransactionException;
import org.springframework.stereotype.Service;
import studio.api.common.ApiException;
import studio.api.common.DatabaseTransactions;
import studio.api.common.Json;
import studio.api.ops.OpsIssues;
import studio.api.provider.ProviderResult;
import studio.api.task.Worktrees;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

/** Routes private objects by their recorded location, never by the current write setting. */
@Service
public class GalleryFiles {
    private final JdbcTemplate db;
    private final DatabaseTransactions transactions;
    private final Json json;
    private final StorageSettings settings;
    private final ImageStorage local;
    private final R2Client r2;
    private final OpsIssues issues;

    private final ThumbnailEncoder encoder;

    public GalleryFiles(JdbcTemplate db, DatabaseTransactions transactions, Json json, StorageSettings settings,
                        ImageStorage local, R2Client r2, OpsIssues issues) {
        this(db, transactions, json, settings, local, r2, issues, new ThumbnailEncoder("cwebp"));
    }

    @org.springframework.beans.factory.annotation.Autowired
    public GalleryFiles(JdbcTemplate db, DatabaseTransactions transactions, Json json, StorageSettings settings,
                        ImageStorage local, R2Client r2, OpsIssues issues, ThumbnailEncoder encoder) {
        this.encoder = encoder;
        this.db = db; this.transactions = transactions; this.json = json; this.settings = settings;
        this.local = local; this.r2 = r2; this.issues = issues;
    }

    public StorageSettings.Policy policy() { return settings.policy(); }
    public record Context(String taskId, String ownerId, String channelId) {}
    public record Content(String mimeType, byte[] bytes) {}
    public record Fallback(String bucketId, String errorCode) {}
    public record Saved(List<ImageRecord> images, Map<String,String> remoteBuckets, List<Fallback> fallbacks,
                        long savedAt, Integer retentionDays) {}

    public Saved save(ProviderResult result, String prompt, Context task, StorageSettings.Policy beforeBilling) {
        StorageSettings.Policy policy;
        boolean online = true;
        try {
            // Select at save time, not at submission. Pin the bucket until the receipt is committed.
            policy = transactions.locked(() -> {
                var p = settings.policy();
                db.update("UPDATE tasks SET write_bucket_id=? WHERE id=?", p.bucketId(), task.taskId());
                return p;
            });
        } catch (DataAccessException | TransactionException unavailable) {
            policy = settings.lastKnown(beforeBilling);
            online = false; // cannot safely issue a PUT without a durable intent and bucket reference
        }
        var writer = new BatchWriter(task, policy.bucketId(), online);
        List<ImageRecord> images;
        try {
            images = local.writeResult(result, prompt, task.taskId(), writer::write);
        } catch (RuntimeException failure) {
            reportFallbacks(task, writer.fallbacks);
            throw failure;
        }
        long savedAt = System.currentTimeMillis();
        return new Saved(images, Map.copyOf(writer.remoteBuckets), List.copyOf(writer.fallbacks), savedAt, policy.retentionDays());
    }

    private final class BatchWriter {
        final Context task;
        final String bucketId;
        boolean online;
        final Map<String,String> remoteBuckets = new HashMap<>();
        final List<Fallback> fallbacks = new ArrayList<>();
        BatchWriter(Context task, String bucketId, boolean online) { this.task = task; this.bucketId = bucketId; this.online = online; }

        void write(ImageRecord image, byte[] bytes) {
            String url = image.url();
            if (bucketId != null) {
                if (stage(url, bucketId)) {
                    try {
                        r2.put(settings.bucket(bucketId), local.filename(url), image.mimeType(), bytes);
                        remoteBuckets.put(url, bucketId);
                        return;
                    } catch (RuntimeException failure) {
                        // The PUT may have reached R2. Keep its intent even if the local fallback succeeds.
                        fallbacks.add(new Fallback(bucketId, code(failure)));
                    }
                } else fallbacks.add(new Fallback(bucketId, "STORAGE"));
            }
            try {
                if (!stage(url, null)) local.markLocal(url);
                local.writeLocal(url, bytes);
            } catch (RuntimeException failure) {
                report(OpsIssues.Kind.IMAGE_WRITE_FAILED, task, bucketId, code(failure));
                throw new ApiException("STORAGE", "图片保存失败。", 500, false);
            }
        }
        boolean stage(String url, String location) {
            if (!online) return false;
            try {
                db.update("INSERT INTO file_deletions(url,bucket_id,task_id,owner_id,channel_id,staged) VALUES(?,?,?,?,?,TRUE)",
                        url, location, task.taskId(), task.ownerId(), task.channelId());
                return true;
            } catch (DataAccessException unavailable) {
                online = false;
                return false;
            }
        }
    }

    public record Thumbnail(ImageRecord image, Long bytes, boolean failed) {}

    public Thumbnail thumbnail(ImageRecord image, Context task, String bucketId) {
        ImageRecord inspected = image;
        try {
            var bucket = bucketId == null ? null : settings.bucket(bucketId);
            byte[] source = bucket == null ? local.read(image.url()) : r2.read(bucket, local.filename(image.url()));
            var header = ImageHeader.inspect(image.mimeType(), source);
            inspected = image.withThumbnail(null, header.width(), header.height());
            byte[] output = encoder.encode(source, header);
            if (output == null) return new Thumbnail(inspected, null, false);
            String url = image.url().substring(0, image.url().lastIndexOf('.')) + ".thumb.webp";
            var writer = new BatchWriter(task, bucketId, true);
            boolean staged = writer.stage(url, bucketId);
            if (bucket == null) {
                if (!staged) local.markLocal(url);
                local.writeLocal(url, output);
            } else {
                if (!staged) return new Thumbnail(inspected, null, true);
                r2.put(bucket, local.filename(url), "image/webp", output);
            }
            return new Thumbnail(image.withThumbnail(url, header.width(), header.height()), (long) output.length, false);
        } catch (Exception failure) {
            if (failure instanceof InterruptedException) Thread.currentThread().interrupt();
            return new Thumbnail(inspected, null, true);
        }
    }

    public void reportFallbacks(Context task, List<Fallback> fallbacks) {
        if (fallbacks != null) for (var f : fallbacks) report(OpsIssues.Kind.R2_FALLBACK, task, f.bucketId(), f.errorCode());
    }

    /** Called inside the task-completion transaction. Only the receipt's actual location becomes live. */
    public void publish(ImageRecord image, Context task, String bucketId, Long thumbnailBytes) {
        db.update("INSERT INTO images(id,task_id,owner_id,url,bytes,image_json,bucket_id,width,height,thumbnail_url,thumbnail_bytes) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
                image.id(), task.taskId(), task.ownerId(), image.url(), image.bytes(), json.write(image), bucketId,
                image.width(), image.height(), image.thumbnailUrl(), thumbnailBytes);
        release(task, image.url(), bucketId);
        if (image.thumbnailUrl() != null) release(task, image.thumbnailUrl(), bucketId);
    }

    private void release(Context task, String url, String bucketId) {
        String sql = "DELETE FROM file_deletions WHERE staged=TRUE AND task_id=? AND url=? AND ";
        if (bucketId == null) db.update(sql + "bucket_id IS NULL", task.taskId(), url);
        else db.update(sql + "bucket_id=?", task.taskId(), url, bucketId);
    }

    /** Release any unpublished attempts (including an uncertain PUT on an otherwise successful task).
     * Recheck uncertain remote keys after the first delete, in case the PUT was still in flight. */
    public void abandon(String taskId) {
        long verifyAfter = System.currentTimeMillis() + java.time.Duration.ofDays(1).toMillis();
        db.update("UPDATE file_deletions SET staged=FALSE, verify_after=CASE WHEN bucket_id IS NULL THEN NULL ELSE CAST(? AS BIGINT) END WHERE task_id=? AND staged=TRUE",
                verifyAfter, taskId);
    }

    public Content read(String owner, String url) {
        var rows = db.query("SELECT i.image_json,i.bucket_id,i.task_id,t.channel_id FROM images i JOIN tasks t ON t.id=i.task_id " +
                        Worktrees.IMAGE_TREE + "WHERE i.owner_id=? AND (i.url=? OR i.thumbnail_url=?) AND " + Worktrees.VISIBLE,
                (rs, n) -> new Located(json.read(rs.getString(1), ImageRecord.class), rs.getString(2), new Context(rs.getString(3), owner, rs.getString(4))),
                owner, url, url, System.currentTimeMillis());
        if (rows.isEmpty()) throw ApiException.notFound(); // No existence oracle and no alerts for expired/foreign/random URLs.
        var file = rows.getFirst();
        try {
            byte[] bytes = file.bucketId == null ? local.read(url) : r2.read(settings.bucket(file.bucketId), local.filename(url));
            return new Content(url.endsWith(".thumb.webp") ? "image/webp" : file.image.mimeType(), bytes);
        } catch (RuntimeException failure) {
            report(OpsIssues.Kind.IMAGE_READ_FAILED, file.task, file.bucketId, code(failure));
            if (failure instanceof ApiException api && api.status() == 404) throw ApiException.notFound();
            throw new ApiException("STORAGE", "图片暂时无法读取。", 503, true);
        }
    }
    private record Located(ImageRecord image, String bucketId, Context task) {}

    public record Source(String id, String treeId, Context task, String url, String mimeType, long bytes, String bucketId) {}

    /** A hold permits viewing an expired tree, never taking out another hold on it. */
    public Map<String, Source> referenceSources(String owner, Set<String> ids) {
        if (ids.isEmpty()) return Map.of();
        var result = new HashMap<String, Source>();
        new NamedParameterJdbcTemplate(db).query("SELECT i.id,n.tree_id,i.task_id,t.channel_id,i.url,i.image_json,i.bytes,i.bucket_id " +
                        "FROM images i JOIN tasks t ON t.id=i.task_id " + Worktrees.IMAGE_TREE +
                        "WHERE i.id IN (:ids) AND i.owner_id=:owner AND w.owner_id=:owner AND (w.expires_at IS NULL OR w.expires_at>:now)",
                Map.of("ids", ids, "owner", owner, "now", System.currentTimeMillis()), rs -> {
                    String id = rs.getString(1);
                    var task = new Context(rs.getString(3), owner, rs.getString(4));
                    result.put(id, new Source(id, rs.getString(2), task, rs.getString(5),
                            json.read(rs.getString(6), ImageRecord.class).mimeType(), rs.getLong(7), rs.getString(8)));
                });
        if (result.size() != ids.size()) throw ApiException.notFound();
        return result;
    }

    /** Read exactly the recorded original location, outside both submission transactions. */
    public byte[] readReference(Source source, int maxBytes) {
        byte[] bytes;
        try {
            int length = (int) Math.min(source.bytes, maxBytes) + 1;
            bytes = source.bucketId == null ? local.readPrefix(source.url, length)
                    : r2.readPrefix(settings.bucket(source.bucketId), local.filename(source.url), length);
        } catch (RuntimeException unavailable) {
            report(OpsIssues.Kind.IMAGE_READ_FAILED, source.task, source.bucketId, code(unavailable));
            throw new ApiException("STORAGE", "参考图暂时无法读取，请稍后重试。", 503, true);
        }
        if (bytes.length > maxBytes) throw ApiException.validation("参考图超过体积上限。");
        if (bytes.length != source.bytes || !source.mimeType.equals(ImageStorage.mimeType(bytes)))
            throw ApiException.validation("图库原图大小或格式与记录不符。");
        try {
            ImageHeader.validateReference(source.mimeType, bytes);
        } catch (RuntimeException corrupt) { throw ApiException.validation("图库原图数据损坏。"); }
        return bytes;
    }

    /** Drain outside runtime_lock. Keyset paging attempts each eligible object once per pass,
     * so one inaccessible old bucket cannot starve newer objects or block logical deletion. */
    public void clean(boolean localOnly, String taskId) {
        if (localOnly && taskId == null) reconcileLocalMarkers();
        long after = 0, now = System.currentTimeMillis();
        String sql = "SELECT id,url,bucket_id,task_id,owner_id,channel_id,verify_after FROM file_deletions WHERE staged=FALSE AND id>? AND not_before<=?" +
                (localOnly ? " AND bucket_id IS NULL" : " AND bucket_id IS NOT NULL") + (taskId == null ? "" : " AND task_id=?") + " ORDER BY id LIMIT 100";
        while (true) {
            var batch = db.query(sql, (rs, n) -> new Deletion(rs.getLong(1), rs.getString(2), rs.getString(3),
                    new Context(rs.getString(4), rs.getString(5), rs.getString(6)), (Long) rs.getObject(7)), taskId == null ? new Object[]{after, now} : new Object[]{after, now, taskId});
            for (Deletion item : batch) {
                after = item.id;
                try {
                    if (item.bucketId == null) local.remove(item.url);
                    else r2.delete(settings.bucket(item.bucketId), local.filename(item.url));
                } catch (RuntimeException failure) {
                    report(OpsIssues.Kind.IMAGE_DELETE_FAILED, item.task, item.bucketId, code(failure));
                    continue; // retain the intent and bucket reference until physical deletion succeeds
                }
                if (item.verifyAfter != null && item.verifyAfter > now)
                    db.update("UPDATE file_deletions SET not_before=?,verify_after=NULL WHERE id=?", item.verifyAfter, item.id);
                else db.update("DELETE FROM file_deletions WHERE id=?", item.id);
            }
            if (batch.size() < 100) return;
        }
    }
    private record Deletion(long id, String url, String bucketId, Context task, Long verifyAfter) {}

    private void reconcileLocalMarkers() {
        for (String url : local.markedLocal()) {
            String taskId = local.filename(url).substring(0, 36);
            // A running task may still be writing a receipt. A terminal task cannot go back to running.
            if (db.queryForObject("SELECT COUNT(*) FROM tasks WHERE id=? AND status IN ('queued','running')", Integer.class, taskId) != 0) continue;
            boolean published = db.queryForObject("SELECT COUNT(*) FROM images WHERE (url=? OR thumbnail_url=?) AND bucket_id IS NULL", Integer.class, url, url) != 0;
            try {
                if (!published) local.remove(url);
                local.unmarkLocal(url);
            } catch (RuntimeException failure) {
                report(OpsIssues.Kind.IMAGE_DELETE_FAILED, new Context(taskId, null, null), null, code(failure));
            }
        }
    }

    private void report(OpsIssues.Kind kind, Context c, String bucket, String code) {
        issues.record(kind, c.taskId(), c.ownerId(), c.channelId(), bucket, code);
    }
    private static String code(RuntimeException e) { return e instanceof ApiException a ? a.code() : "STORAGE"; }
}
