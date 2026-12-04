package studio.api.task;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import org.flywaydb.core.Flyway;
import org.h2.jdbcx.JdbcDataSource;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.dao.DataAccessResourceFailureException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.transaction.support.TransactionTemplate;
import studio.api.auth.UserDisabledEvent;
import studio.api.auth.UserPrincipal;
import studio.api.channel.ChannelDisabledEvent;
import studio.api.channel.ChannelService;
import studio.api.channel.ModelCatalog;
import studio.api.common.ApiException;
import studio.api.common.DatabaseTransactions;
import studio.api.common.Json;
import studio.api.common.SecretBox;
import studio.api.ops.OpsIssues;
import studio.api.provider.GeneratedImage;
import studio.api.provider.ImageProvider;
import studio.api.provider.ProviderResult;
import studio.api.quota.QuotaService;
import studio.api.storage.GalleryFiles;
import studio.api.storage.ImageStorage;
import studio.api.storage.R2Bucket;
import studio.api.storage.R2Client;
import studio.api.storage.StorageSettings;
import studio.api.storage.ThumbnailEncoderTest;

import java.nio.ByteBuffer;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;
import java.time.Duration;
import java.time.Instant;
import java.util.Base64;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.zip.CRC32;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class WorktreeTest {
    private static final UserPrincipal ALICE = new UserPrincipal(uuid(), "alice", "ADMIN", false);
    private static final UserPrincipal BOB = new UserPrincipal(uuid(), "bob", "USER", false);
    private static final String MODEL = "image-model";
    @TempDir Path data;
    private final Json json = new Json(new ObjectMapper());
    private final R2Client r2 = mock(R2Client.class);
    private final ImageProvider provider = mock(ImageProvider.class);
    private JdbcTemplate db;
    private TransactionTemplate tx;
    private SecretBox secrets;
    private QuotaService quotas;
    private StorageSettings storage;
    private OpsIssues issues;
    private ChannelService channels;
    private ImageStorage local;
    private GalleryFiles files;
    private TaskStore store;
    private String channel;
    private byte[] png, jpeg, webp;

    @BeforeEach void setup() throws Exception {
        var source = new JdbcDataSource();
        source.setURL("jdbc:h2:mem:" + uuid() + ";MODE=PostgreSQL;DB_CLOSE_DELAY=-1");
        Flyway.configure().dataSource(source).load().migrate();
        db = new JdbcTemplate(source);
        var manager = new DataSourceTransactionManager(source);
        tx = new TransactionTemplate(manager);
        var transactions = new DatabaseTransactions(db, tx);
        secrets = new SecretBox(data.toString(), "");
        quotas = new QuotaService(db, transactions, json);
        storage = new StorageSettings(db, transactions, secrets);
        issues = new OpsIssues(db, manager);
        local = new ImageStorage(data);
        files = spy(new GalleryFiles(db, transactions, json, storage, local, r2, issues, ThumbnailEncoderTest.encoder("ok")));
        channels = new ChannelService(db, transactions, json, secrets, new ModelCatalog(json), new RequestParser(json), event -> {
            if (event instanceof ChannelDisabledEvent disabled) store.disabled(disabled);
        });
        for (var user : List.of(ALICE, BOB))
            db.update("INSERT INTO app_users(id,username,password_hash,role,daily_limit,created_at) VALUES(?,?,'unused',?,-1,'now')",
                    user.id(), user.username(), user.role());
        channel = channels.create(ALICE, channelConfig("openai-compatible")).get("id").textValue();
        png = ThumbnailEncoderTest.sample("animated.png");
        jpeg = ThumbnailEncoderTest.sample("oriented.jpeg");
        webp = ThumbnailEncoderTest.sample("animated.webp");
        when(provider.generate(any())).thenAnswer(invocation -> {
            GenerationRequest request = invocation.getArgument(0);
            if (request.prompt().equals("fail")) throw new ApiException("NETWORK", "test failure", 502, true);
            var batch = request.params().path("n").asInt() == 2
                    ? List.of(output("jpeg", jpeg), output("webp", webp)) : List.of(output("png", png));
            return new ProviderResult(request.provider(), request.model(), null, batch, "2020-01-01T00:00:00Z");
        });
        store = start(db);
    }

    private TaskStore start(JdbcTemplate writer) throws Exception {
        var tasks = new TaskStore(writer, tx, json, secrets, provider, files, issues, data.toString(), true);
        tasks.configureTeamServices(quotas, channels);
        tasks.initialize();
        return tasks;
    }

    @AfterEach void close() throws Exception {
        if (store != null) store.shutdown();
        if (db != null) db.execute("SHUTDOWN");
    }

    private ObjectNode channelConfig(String provider) {
        var config = json.object().put("name", "shared").put("provider", provider).put("scope", "shared")
                .put("baseUrl", "https://test.invalid").put("apiKey", "private-test-key").put("enabled", true);
        config.putArray("enabledModels").add(MODEL);
        return config;
    }

    private static String uuid() { return UUID.randomUUID().toString(); }
    private static GeneratedImage output(String type, byte[] bytes) {
        return new GeneratedImage("image/" + type, Base64.getEncoder().encodeToString(bytes), null);
    }
    private ObjectNode input(String prompt, JsonNode... references) {
        var body = json.object().put("id", uuid()).put("model", MODEL).put("prompt", prompt).put("channelId", channel);
        body.putObject("params");
        if (references.length > 0) {
            var array = body.putArray("referenceImages");
            for (var ref : references) array.add(ref);
        }
        return body;
    }
    private ObjectNode submit(ObjectNode input) { return store.submit(ALICE, input); }
    private ObjectNode saved(ObjectNode body) throws Exception {
        var accepted = submit(body);
        String id = accepted.get("id").textValue();
        awaitTerminal(id, "succeeded");
        return store.get(ALICE.id(), id);
    }
    private void awaitTerminal(String id, String status) throws Exception {
        long end = System.nanoTime() + TimeUnit.SECONDS.toNanos(10);
        String actual;
        do {
            store.pump();
            actual = db.queryForObject("SELECT status FROM tasks WHERE id=?", String.class, id);
            if (List.of("succeeded", "failed").contains(actual)) break;
            Thread.sleep(10);
        } while (System.nanoTime() < end);
        assertEquals(status, actual);
    }
    private ObjectNode ref(String imageId) { return json.object().put("galleryImageId", imageId); }
    private ObjectNode ref(JsonNode task, int frame) { return ref(task.at("/result/images/" + frame + "/id").textValue()); }
    private ObjectNode upload() {
        return json.object().put("name", "local.png").put("mimeType", "image/png").put("base64Data", Base64.getEncoder().encodeToString(png));
    }
    private ObjectNode twoFrames(String prompt) {
        var body = input(prompt);
        body.withObject("/params").put("n", 2);
        return body;
    }
    private ObjectNode preview(String tree) { return store.worktree(ALICE.id(), tree, null, null); }
    private String id(JsonNode task) { return task.get("id").textValue(); }
    private GenerationRequest snapshot(String id) {
        String cipher = db.queryForObject("SELECT snapshot FROM tasks WHERE id=?", String.class, id);
        assertFalse(cipher.contains("private-test-key"));
        return json.read(secrets.decrypt(cipher), GenerationRequest.class);
    }
    private int used() { return quotas.current(ALICE.id()).get("used").intValue(); }
    private int holds(String id) { return db.queryForObject("SELECT COUNT(*) FROM worktree_holds WHERE child_task_id=?", Integer.class, id); }
    private void expire(String tree) {
        db.update("UPDATE worktrees SET retention_state='finite',expires_at=0,retention_days=1 WHERE id=?", tree);
    }
    private void policy(Integer days) {
        storage.updatePolicy(json.object().putNull("activeBucketId").put("retentionDays", days));
    }
    private static ApiException rejects(int status, Runnable action) {
        var ex = assertThrows(ApiException.class, action::run);
        assertEquals(status, ex.status(), ex::getMessage);
        return ex;
    }

    @Test void orderedMixedSnapshotLinksTheSelectedFrameAndRecordsEverySecondaryOrdinal() throws Exception {
        var a = saved(twoFrames("root with two frames"));
        var b = saved(input("other tree"));
        var body = input("child", upload(), ref(a, 1), upload(), ref(b, 0), ref(a, 0), ref(b, 0));
        var child = submit(body);
        var refs = snapshot(id(child)).referenceImages();
        assertEquals(List.of("image/png", "image/webp", "image/png", "image/png", "image/jpeg", "image/png"),
                refs.stream().map(GenerationRequest.ReferenceImage::mimeType).toList());
        assertArrayEquals(webp, Base64.getDecoder().decode(refs.get(1).base64Data()));
        assertArrayEquals(jpeg, Base64.getDecoder().decode(refs.get(4).base64Data()));
        assertEquals("local.png", refs.get(0).name());
        assertEquals(id(a), child.get("treeId").textValue());
        assertEquals(id(a), child.get("parentTaskId").textValue());
        assertEquals(ref(a, 1).get("galleryImageId"), child.get("parentImageId"));
        assertEquals(2, child.get("treeNodeCount").intValue());
        assertEquals(6, child.get("referenceImageCount").intValue());
        assertEquals(List.of(3, 4, 5), db.queryForList("SELECT ordinal FROM task_extra_gallery_refs WHERE child_task_id=? ORDER BY ordinal",
                Integer.class, id(child)));
        assertEquals(List.of(id(b), id(a), id(b)), db.queryForList("SELECT source_tree_id FROM task_extra_gallery_refs WHERE child_task_id=? ORDER BY ordinal",
                String.class, id(child)));
        assertEquals(2, holds(id(child)));

        var sibling = submit(input("branch from earlier frame", ref(a, 0)));
        assertEquals(3, sibling.get("treeNodeCount").intValue());
        assertEquals(1, store.get(ALICE.id(), id(b)).get("treeNodeCount").intValue());
        assertTrue(store.list(ALICE.id()).stream().filter(t -> id(a).equals(t.get("treeId").textValue()))
                .allMatch(t -> t.get("treeNodeCount").intValue() == 3));
        var p1 = store.worktree(ALICE.id(), id(a), null, "1");
        assertEquals(id(a), p1.at("/nodes/0/nodeId").textValue());
        assertEquals(id(a), p1.get("rootTaskId").textValue());
        var p2 = store.worktree(ALICE.id(), id(a), p1.get("nextCursor").textValue(), "2");
        assertEquals(id(child), p2.at("/nodes/0/nodeId").textValue());
        assertEquals("queued", p2.at("/nodes/0/status").textValue());
        assertEquals(List.of(b.at("/result/images/0/id").textValue(), a.at("/result/images/0/id").textValue(), b.at("/result/images/0/id").textValue()),
                json.mapper().convertValue(p2.at("/nodes/0/extraReferenceImageIds"), List.class));
        assertEquals(id(a), p2.at("/nodes/1/parentNodeId").textValue());
        assertEquals(id(sibling), p2.at("/nodes/1/nodeId").textValue());
        assertTrue(p2.get("nextCursor").isNull());
        rejects(404, () -> store.worktree(BOB.id(), id(a), null, "2"));
        rejects(404, () -> preview(uuid()));
        rejects(400, () -> store.worktree(ALICE.id(), id(a), "bad", "1"));
        rejects(400, () -> store.worktree(ALICE.id(), id(a), null, "201"));
    }

    @Test void replaysOriginalIntentAfterBothSourcesAreDeletedAndChannelChanges() throws Exception {
        var a = saved(input("parent"));
        var b = saved(input("secondary"));
        var body = input("child", ref(a, 0), upload(), ref(b, 0));
        var submitted = submit(body);
        int used = used();
        store.deleteImages(ALICE.id(), List.of(a.at("/result/images/0/id").textValue(), b.at("/result/images/0/id").textValue()));
        rejects(404, () -> preview(id(b)));
        assertEquals(1, holds(id(submitted)));
        var same = body.deepCopy();
        ((ObjectNode) same.at("/referenceImages/0")).put("galleryImageId", ref(a, 0).get("galleryImageId").textValue().toUpperCase(Locale.ROOT));
        assertEquals(id(submitted), id(submit(same)));
        awaitTerminal(id(submitted), "succeeded");
        channels.update(ALICE, channel, channelConfig("gemini-compatible").put("enabled", false));
        assertEquals("succeeded", submit(body).get("status").textValue());
        var different = input("child", ref(b, 0), upload(), ref(a, 0)).put("id", id(submitted));
        rejects(409, () -> submit(different));
        rejects(404, () -> store.submit(BOB, body));
        assertEquals(used, used());
        assertEquals(b.at("/result/images/0/id"), preview(id(a)).at("/nodes/1/extraReferenceImageIds/0"));
        expire(id(a));
        rejects(410, () -> submit(body));
        store.maintainImages();
        rejects(410, () -> submit(different));
        rejects(404, () -> store.submit(BOB, different));
    }

    @Test void preservesLegacyUploadHashesAndOmittedVersusEmptyReferences() throws Exception {
        var body = input("upload only", upload());
        submit(body);
        var sorted = json.mapper().writer(com.fasterxml.jackson.databind.SerializationFeature.ORDER_MAP_ENTRIES_BY_KEYS);
        byte[] canonical = sorted.writeValueAsBytes(json.mapper().convertValue(body, Map.class));
        String legacyHash = java.util.HexFormat.of().formatHex(java.security.MessageDigest.getInstance("SHA-256").digest(canonical));
        assertEquals(legacyHash, db.queryForObject("SELECT request_hash FROM tasks WHERE id=?", String.class, id(body)));
        assertEquals(id(body), id(submit(body.deepCopy())));
        var omitted = input("no sources");
        var task = submit(omitted);
        assertEquals(id(task), task.get("treeId").textValue());
        assertEquals("pending", preview(id(task)).get("retentionState").textValue());
        assertTrue(task.get("parentTaskId").isNull());
        var empty = omitted.deepCopy();
        empty.putArray("referenceImages");
        rejects(409, () -> submit(empty));
    }

    @Test void rejectsInvalidShapesForeignDeletedExpiredGifAndDamagedOriginalsBeforeCharging() throws Exception {
        var a = saved(input("parent"));
        String image = a.at("/result/images/0/id").textValue();
        for (var bad : List.of(ref("invalid"), ref(image).putNull("name"), ref(image).put("base64Data", ""),
                ref(image).put("mimeType", "image/png"), json.object().put("name", "incomplete"))) {
            rejects(400, () -> submit(input("bad", bad)));
        }
        rejects(404, () -> store.submit(BOB, input("foreign image", ref(image))));
        rejects(404, () -> submit(input("missing", ref(uuid()))));
        String url = a.at("/result/images/0/url").textValue();
        for (byte[] corrupt : List.of(new byte[png.length], java.util.Arrays.copyOf(ThumbnailEncoderTest.sample("animated.gif"), png.length))) {
            local.writeLocal(url, corrupt);
            rejects(400, () -> submit(input("corrupt", ref(image))));
        }
        byte[] brokenHeader = png.clone();
        brokenHeader[12] = 0;
        local.writeLocal(url, brokenHeader);
        rejects(400, () -> submit(input("bad PNG header", ref(image))));
        byte[] brokenChecksum = png.clone();
        brokenChecksum[brokenChecksum.length - 1] ^= 1;
        local.writeLocal(url, brokenChecksum);
        rejects(400, () -> submit(input("damaged PNG chunk", ref(image))));
        var metadata = json.object(db.queryForObject("SELECT image_json FROM images WHERE id=?", String.class, image));
        db.update("UPDATE images SET image_json=? WHERE id=?", json.write(metadata.put("mimeType", "image/gif")), image);
        clearInvocations(files);
        rejects(400, () -> submit(input("GIF", ref(image))));
        verify(files, never()).readReference(any(), anyInt());
        expire(id(a));
        rejects(404, () -> submit(input("expired", ref(image))));
        store.deleteTask(ALICE.id(), id(a));
        rejects(404, () -> submit(input("deleted", ref(image))));
        assertEquals(1, used());
        assertEquals(0, db.queryForObject("SELECT COUNT(*) FROM worktree_holds", Integer.class));
    }

    @ParameterizedTest @ValueSource(strings = {"openai-compatible", "gemini-compatible"})
    void enforcesCombinedCountRecordedAndActualByteBudgets(String protocol) throws Exception {
        channels.update(ALICE, channel, channelConfig(protocol));
        int mib = 1024 * 1024;
        boolean openai = protocol.startsWith("openai");
        int count = openai ? 16 : 14, single = (openai ? 20 : 12) * mib, total = (openai ? 32 : 12) * mib;
        var a = saved(input("source"));
        String image = a.at("/result/images/0/id").textValue();
        var body = input("at count limit");
        var items = body.putArray("referenceImages");
        for (int i = 0; i < count; i++) items.add(i % 2 == 0 ? upload() : ref(image));
        assertEquals(count, submit(body).get("referenceImageCount").intValue());
        items.add(ref(image));
        body.put("id", uuid());
        clearInvocations(files);
        rejects(400, () -> submit(body));
        db.update("UPDATE images SET bytes=? WHERE id=?", single + 1, image);
        rejects(400, () -> submit(input("too large", ref(image))));
        db.update("UPDATE images SET bytes=? WHERE id=?", total / 2, image);
        rejects(400, () -> submit(input("mixed total", ref(image), upload(), ref(image))));
        verify(files, never()).readReference(any(), anyInt());
        // The file grew after publication. Even with a small recorded size the real read is bounded.
        db.update("UPDATE images SET bytes=? WHERE id=?", png.length, image);
        Path file = Path.of(a.at("/result/images/0/url").textValue()).getFileName();
        try (var fileChannel = Files.newByteChannel(data.resolve("images").resolve(file), StandardOpenOption.WRITE)) {
            fileChannel.position(single).write(ByteBuffer.wrap(new byte[]{1}));
        }
        rejects(400, () -> submit(input("larger actual bytes", ref(image))));
        assertEquals(2, used());
    }

    @ParameterizedTest @ValueSource(strings = {"openai-compatible", "gemini-compatible"})
    void acceptsTheExactDecodedBudgetWithBothStorageAndUploadBytes(String protocol) throws Exception {
        int mib = 1024 * 1024;
        boolean openai = protocol.equals("openai-compatible");
        channels.update(ALICE, channel, channelConfig(protocol));
        byte[] original = openai ? pngOfSize(12 * mib) : png;
        doReturn(new ProviderResult(protocol, MODEL, null, List.of(output("png", original)), Instant.now().toString()))
                .when(provider).generate(any());
        var a = saved(input("gallery source"));
        int uploadBytes = (openai ? 32 : 12) * mib - original.length;
        var file = upload().put("base64Data", Base64.getEncoder().encodeToString(pngOfSize(uploadBytes)));
        var body = input("exact budget", file, ref(a, 0));
        var accepted = submit(body);
        assertEquals(2, accepted.get("referenceImageCount").intValue());
        assertTrue(db.queryForObject("SELECT LENGTH(snapshot) FROM tasks WHERE id=?", Long.class, id(accepted)) > uploadBytes);
        // One extra decoded byte cannot be admitted even if the client can express it in the same number of Base64 characters.
        file.put("base64Data", Base64.getEncoder().encodeToString(pngOfSize(uploadBytes + 1)));
        rejects(400, () -> submit(body.put("id", uuid())));
        assertEquals(2, used());
    }

    /** Pad an actual PNG with one private ancillary chunk, keeping its pixels and chunk CRCs valid. */
    private byte[] pngOfSize(int length) {
        var buffer = ByteBuffer.allocate(length);
        int beforeIend = png.length - 12, payload = length - png.length - 12;
        buffer.put(png, 0, beforeIend).putInt(payload).putInt(0x70614464); // paDd
        buffer.position(buffer.position() + payload);
        var crc = new CRC32();
        crc.update(buffer.array(), beforeIend + 4, payload + 4);
        buffer.putInt((int) crc.getValue()).put(png, beforeIend, 12);
        return buffer.array();
    }

    @Test void registeredButUnreadableOriginalIsRetryableAndKeepsQuotaAvailable() throws Exception {
        var a = saved(input("local"));
        var body = input("child", ref(a, 0));
        String url = a.at("/result/images/0/url").textValue();
        local.remove(url);
        assertTrue(rejects(503, () -> submit(body)).retryable());
        assertEquals(1, used());
        assertEquals(0, holds(id(body)));
        rejects(404, () -> store.get(ALICE.id(), id(body)));
        local.writeLocal(url, png);
        assertEquals("queued", submit(body).get("status").textValue());
        assertEquals(2, used());
    }

    @Test void blockedR2ReadAllowsConcurrentAcceptanceAndReplayAfterSourceDeletion() throws Exception {
        var bucket = storage.create(json.object().put("accountId", "0123456789abcdef0123456789abcdef")
                .put("bucketName", "recorded-bucket").put("accessKeyId", "access").put("secretAccessKey", "secret"));
        storage.updatePolicy(json.object().put("activeBucketId", bucket.id()).put("retentionDays", 7));
        when(r2.read(any(), anyString())).thenReturn(png);
        var a = saved(input("remote original"));
        policy(30); // New writes are local. All reference GETs must still use the old bucket.
        doThrow(new ApiException("NETWORK", "R2 unavailable", 502, true)).when(r2).readPrefix(any(), anyString(), anyInt());
        assertTrue(rejects(503, () -> submit(input("R2 outage", ref(a, 0)))).retryable());
        assertEquals(1, used());
        var body = input("racing request", ref(a, 0));
        var entered = new CountDownLatch(1);
        var release = new CountDownLatch(1);
        var calls = new AtomicInteger();
        doAnswer(call -> {
            assertFalse(TransactionSynchronizationManager.isActualTransactionActive());
            assertEquals(bucket.id(), call.<R2Bucket>getArgument(0).id());
            assertEquals(a.at("/result/images/0/url").textValue().substring("/api/images/".length()), call.getArgument(1));
            if (calls.getAndIncrement() == 0) {
                entered.countDown();
                assertTrue(release.await(8, TimeUnit.SECONDS));
                throw new ApiException("STORAGE", "remote read interrupted", 502, true);
            }
            return png;
        }).when(r2).readPrefix(any(), anyString(), anyInt());
        try (var callers = Executors.newVirtualThreadPerTaskExecutor()) {
            var first = callers.submit(() -> submit(body));
            try {
                assertTrue(entered.await(3, TimeUnit.SECONDS));
                var winner = callers.submit(() -> submit(body.deepCopy())).get(3, TimeUnit.SECONDS);
                assertEquals("queued", winner.get("status").textValue());
                assertArrayEquals(png, Base64.getDecoder().decode(snapshot(id(winner)).referenceImages().getFirst().base64Data()));
                store.deleteTask(ALICE.id(), id(a));
            } finally { release.countDown(); }
            assertEquals(id(body), id(first.get(3, TimeUnit.SECONDS)));
        }
        assertEquals(2, calls.get());
        assertEquals(2, used());
        assertEquals(1, holds(id(body)));
        assertEquals(2, preview(id(a)).get("nodes").size());
    }

    @ParameterizedTest @ValueSource(strings = {"delete", "expire", "disable-channel", "disable-user", "quota", "rotate"})
    void revalidatesMutableInputsAfterStorageRead(String change) throws Exception {
        var a = saved(input("source"));
        var body = input("concurrent change", ref(a, 0));
        var reads = new AtomicInteger();
        doAnswer(invocation -> {
            assertFalse(TransactionSynchronizationManager.isActualTransactionActive());
            var bytes = invocation.callRealMethod();
            if (reads.getAndIncrement() == 0) {
                switch (change) {
                    case "delete" -> store.deleteTask(ALICE.id(), id(a));
                    case "expire" -> expire(id(a));
                    case "disable-channel" -> channels.update(ALICE, channel, channelConfig("openai-compatible").put("enabled", false));
                    case "disable-user" -> db.update("UPDATE app_users SET enabled=FALSE WHERE id=?", ALICE.id());
                    case "quota" -> db.update("UPDATE app_users SET daily_limit=1 WHERE id=?", ALICE.id());
                    case "rotate" -> channels.update(ALICE, channel, channelConfig("gemini-compatible").put("apiKey", "rotated-key"));
                    default -> fail(change);
                }
            }
            return bytes;
        }).when(files).readReference(any(), anyInt());
        if (change.equals("rotate")) {
            var accepted = submit(body);
            assertEquals("gemini-compatible", accepted.get("provider").textValue());
            assertEquals("rotated-key", snapshot(id(accepted)).apiKey());
            assertEquals(2, used());
        } else {
            int status = switch (change) {
                case "delete", "expire" -> 404;
                case "disable-channel" -> 409;
                case "disable-user" -> 403;
                default -> 429;
            };
            rejects(status, () -> submit(body));
            assertEquals(1, used());
            assertEquals(0, holds(id(body)));
            rejects(404, () -> store.get(ALICE.id(), id(body)));
        }
    }

    @Test void independentlyExtendsEachTreePreservingLongerAndPermanentCommitmentsAndLegacyFrameOrder() throws Exception {
        policy(30);
        var a = saved(twoFrames("long commitment"));
        policy(1);
        var b = saved(input("short commitment"));
        String longExpiry = a.at("/result/images/0/expiresAt").textValue();
        Instant shortExpiry = Instant.parse(b.at("/result/images/0/expiresAt").textValue());
        // Old result arrays have URLs in provider order and may lack IDs entirely.
        var old = json.object(db.queryForObject("SELECT task_json FROM tasks WHERE id=?", String.class, id(a)));
        for (JsonNode image : old.at("/result/images")) {
            var entry = (ObjectNode) image;
            entry.remove("id");
            entry.put("expiresAt", "stale").put("retentionDays", 999);
        }
        db.update("UPDATE tasks SET task_json=? WHERE id=?", json.write(old), id(a));
        var oldImage = json.object(db.queryForObject("SELECT image_json FROM images WHERE id=?", String.class, a.at("/result/images/0/id").textValue()));
        db.update("UPDATE images SET image_json=? WHERE id=?", json.write(oldImage.put("expiresAt", "stale").put("retentionDays", 999)),
                a.at("/result/images/0/id").textValue());

        policy(7);
        var child = saved(input("refresh two trees", ref(a, 1), ref(b, 0)));
        assertEquals(0, holds(id(child)));
        var treeA = preview(id(a));
        assertEquals(longExpiry, treeA.get("expiresAt").textValue());
        assertEquals(30, treeA.get("retentionDays").intValue());
        assertEquals(longExpiry, child.at("/result/images/0/expiresAt").textValue());
        var treeB = preview(id(b));
        assertEquals(7, treeB.get("retentionDays").intValue());
        assertTrue(Instant.parse(treeB.get("expiresAt").textValue()).isAfter(shortExpiry));
        for (int i = 0; i < 2; i++) {
            String result = "/result/images/" + i;
            var images = List.of(store.get(ALICE.id(), id(a)).at(result),
                    store.list(ALICE.id()).stream().filter(t -> id(t).equals(id(a))).findFirst().orElseThrow().at(result),
                    treeA.at("/nodes/0/images/" + i));
            for (var frame : images) {
                assertEquals(a.at(result + "/id"), frame.get("id"));
                assertEquals(a.at(result + "/url"), frame.get("url"));
                assertEquals(longExpiry, frame.get("expiresAt").textValue());
                assertEquals(30, frame.get("retentionDays").intValue());
            }
        }
        for (var image : store.gallery(ALICE.id())) {
            assertNotNull(image.taskId());
            assertEquals(image.treeId().equals(id(a)) ? longExpiry : treeB.get("expiresAt").textValue(), image.expiresAt());
            assertEquals(image.treeId().equals(id(a)) ? 30 : 7, image.retentionDays());
        }
        policy(null);
        saved(input("permanent policy", ref(child, 0), ref(b, 0)));
        policy(1);
        saved(input("shorter policy again", ref(child, 0), ref(b, 0)));
        for (var root : List.of(a, b)) {
            var tree = preview(id(root));
            assertEquals("permanent", tree.get("retentionState").textValue());
            assertTrue(tree.get("expiresAt").isNull());
            assertTrue(tree.get("retentionDays").isNull());
            assertTrue(store.get(ALICE.id(), id(root)).at("/result/images/0/expiresAt").isNull());
        }
    }

    @Test void queuedAndRunningHoldsKeepBothExpiredTreesReadableUntilSuccessfulRefresh() throws Exception {
        policy(1);
        var a = saved(twoFrames("primary"));
        var b = saved(input("secondary"));
        var body = input("held child", ref(a, 0), ref(b, 0));
        var child = submit(body);
        expire(id(a));
        expire(id(b));
        var entered = new CountDownLatch(1);
        var release = new CountDownLatch(1);
        doAnswer(call -> {
            entered.countDown();
            assertTrue(release.await(8, TimeUnit.SECONDS));
            return new ProviderResult("openai-compatible", MODEL, null, List.of(output("png", png)), Instant.now().toString());
        }).when(provider).generate(argThat(r -> r != null && r.prompt().equals("held child")));
        try {
            for (String status : List.of("queued", "running")) {
                if (status.equals("running")) {
                    store.pump();
                    assertTrue(entered.await(3, TimeUnit.SECONDS));
                }
                store.maintainImages();
                assertEquals(2, holds(id(child)));
                assertEquals(3, store.list(ALICE.id()).size());
                assertEquals(3, store.gallery(ALICE.id()).size());
                assertEquals(Map.of("imageCount", 3L, "totalBytes", (long) jpeg.length + webp.length + png.length), store.stats(ALICE.id()));
                assertEquals(Instant.EPOCH.toString(), store.get(ALICE.id(), id(a)).at("/result/images/0/expiresAt").textValue());
                assertArrayEquals(jpeg, store.readImage(ALICE.id(), a.at("/result/images/0/url").textValue()).bytes());
                assertEquals("image/webp", store.readImage(ALICE.id(), a.at("/result/images/0/thumbnailUrl").textValue()).mimeType());
                assertEquals(status, preview(id(a)).at("/nodes/1/status").textValue());
                assertEquals(1, preview(id(b)).get("nodes").size());
                assertEquals(id(child), id(submit(body)));
                for (var root : List.of(a, b)) rejects(404, () -> submit(input("hold chaining", ref(root, 0))));
            }
            policy(7);
        } finally { release.countDown(); }
        awaitTerminal(id(child), "succeeded");
        assertEquals(0, holds(id(child)));
        for (var root : List.of(a, b)) {
            var header = preview(id(root));
            assertEquals(7, header.get("retentionDays").intValue());
            assertTrue(Instant.parse(header.get("expiresAt").textValue()).isAfter(Instant.now().plus(Duration.ofDays(6))));
        }
        store.maintainImages();
        assertEquals(4L, store.stats(ALICE.id()).get("imageCount"));
        assertEquals(3, used());
    }

    @ParameterizedTest @ValueSource(strings = {"provider-failure", "user-disabled", "channel-disabled", "interrupted-running"})
    void unsuccessfulChildReleasesAllHoldsAndExpiredParentsImmediatelyHide(String termination) throws Exception {
        var a = saved(input("primary"));
        var b = saved(input("secondary"));
        var child = submit(input("fail", ref(a, 0), ref(b, 0)));
        expire(id(a));
        expire(id(b));
        assertEquals(2L, store.stats(ALICE.id()).get("imageCount"));
        switch (termination) {
            case "provider-failure" -> awaitTerminal(id(child), "failed");
            case "user-disabled" -> store.disabled(new UserDisabledEvent(ALICE.id()));
            case "channel-disabled" -> channels.update(ALICE, channel, channelConfig("openai-compatible").put("enabled", false));
            case "interrupted-running" -> {
                db.update("UPDATE tasks SET status='running' WHERE id=?", id(child));
                store.shutdown();
                store = start(db);
            }
            default -> fail(termination);
        }
        assertEquals(0, holds(id(child)));
        assertEquals(2, used());
        assertTrue(store.list(ALICE.id()).isEmpty());
        assertTrue(store.gallery(ALICE.id()).isEmpty());
        assertEquals(0L, store.stats(ALICE.id()).get("imageCount"));
        for (var root : List.of(a, b)) {
            rejects(404, () -> preview(id(root)));
            rejects(404, () -> store.readImage(ALICE.id(), root.at("/result/images/0/url").textValue()));
            rejects(410, () -> store.get(ALICE.id(), id(root)));
        }
        store.maintainImages();
        assertEquals(0, db.queryForObject("SELECT COUNT(*) FROM images", Integer.class));
        assertEquals(0, db.queryForObject("SELECT COUNT(*) FROM worktrees", Integer.class));
        assertEquals(3, db.queryForObject("SELECT COUNT(*) FROM deleted_tasks", Integer.class));
        try (var objects = Files.list(data.resolve("images"))) { assertEquals(0, objects.count()); }
    }

    @Test void oneFailedBranchCannotReleaseAnotherInflightBranchHold() throws Exception {
        policy(1);
        var a = saved(input("shared parent"));
        var failed = submit(input("first branch", ref(a, 0)));
        var survivor = submit(input("second branch", ref(a, 0)));
        expire(id(a));
        store.fail(id(failed), new ApiException("NETWORK", "failed", 502, true));
        assertEquals(0, holds(id(failed)));
        assertEquals(1, holds(id(survivor)));
        store.maintainImages();
        assertArrayEquals(png, store.readImage(ALICE.id(), a.at("/result/images/0/url").textValue()).bytes());
        assertEquals(2, preview(id(a)).get("nodes").size());
        awaitTerminal(id(survivor), "succeeded");
        assertEquals(0, holds(id(survivor)));
        assertEquals(2L, store.stats(ALICE.id()).get("imageCount"));
    }

    @Test void restartPublishesOnceAndRefreshesBothTreesFromTheOriginalSaveReceipt() throws Exception {
        policy(1);
        var a = saved(input("a"));
        var b = saved(input("b"));
        var child = submit(input("recover", ref(a, 0), ref(b, 0)));
        expire(id(a));
        expire(id(b));
        policy(7);
        store.shutdown();
        var writer = spy(db);
        var attempted = new CountDownLatch(1);
        doAnswer(call -> {
            attempted.countDown();
            throw new DataAccessResourceFailureException("simulated outage at hold release");
        }).when(writer).update(eq("DELETE FROM worktree_holds WHERE child_task_id=?"), eq(id(child)));
        store = start(writer);
        store.pump();
        assertTrue(attempted.await(5, TimeUnit.SECONDS));
        store.shutdown();
        var path = data.resolve("completed").resolve(id(child) + ".json");
        var receipt = json.object(Files.readString(path));
        assertEquals(7, receipt.get("retentionDays").intValue());
        long expected = receipt.get("savedAt").longValue() + Duration.ofDays(7).toMillis();
        assertEquals(2, holds(id(child)));
        assertEquals(0, db.queryForObject("SELECT COUNT(*) FROM images WHERE task_id=?", Integer.class, id(child)));
        assertEquals(Instant.EPOCH.toString(), preview(id(a)).get("expiresAt").textValue());
        policy(null);
        store = start(db);
        assertFalse(Files.exists(path));
        assertEquals("succeeded", store.get(ALICE.id(), id(child)).get("status").textValue());
        assertEquals(0, holds(id(child)));
        assertEquals(1, db.queryForObject("SELECT COUNT(*) FROM images WHERE task_id=?", Integer.class, id(child)));
        for (var root : List.of(a, b))
            assertEquals(Instant.ofEpochMilli(expected).toString(), preview(id(root)).get("expiresAt").textValue());
        verify(provider, times(3)).generate(any());
    }

    @Test void v7ReceiptWithOnlyPerImageDeadlinesKeepsItsOriginalFinitePromise() throws Exception {
        var root = submit(input("legacy receipt"));
        store.shutdown();
        String id = id(root);
        String expiry = Instant.ofEpochMilli(System.currentTimeMillis() + Duration.ofDays(3).toMillis()).toString();
        var published = local.writeResult(new ProviderResult("openai-compatible", MODEL, null, List.of(output("png", png)), "2020-01-01T00:00:00Z"),
                "legacy receipt", id, (record, bytes) -> local.writeLocal(record.url(), bytes)).getFirst();
        var receipt = json.object().put("id", id);
        receipt.putObject("result").putArray("images").addObject().put("url", published.url()).put("mimeType", "image/png");
        ObjectNode legacyImage = json.mapper().valueToTree(published);
        receipt.putArray("images").add(legacyImage.put("retentionDays", 5).put("expiresAt", expiry));
        Files.writeString(data.resolve("completed").resolve(id + ".json"), json.write(receipt));
        policy(null);
        store = start(db);
        var tree = preview(id);
        assertEquals("finite", tree.get("retentionState").textValue());
        assertEquals(5, tree.get("retentionDays").intValue());
        assertEquals(expiry, tree.get("expiresAt").textValue());
        assertEquals(published.id(), tree.at("/nodes/0/images/0/id").textValue());
        assertEquals(0, holds(id));
        verify(provider, never()).generate(any());
    }

    @Test void middleGhostHasOnlyIdentityAndIsPrunedWithItsLastLiveDescendant() throws Exception {
        var a = saved(input("root"));
        var bBody = twoFrames("private middle prompt");
        bBody.putArray("referenceImages").add(ref(a, 0));
        var b = saved(bBody);
        var c = saved(input("leaf", ref(b, 1)));
        var f = submit(input("fail", ref(b, 0)));
        awaitTerminal(id(f), "failed");
        assertEquals(3, preview(id(a)).get("nodes").size());
        assertEquals(2, store.deleteImages(ALICE.id(), List.of(b.at("/result/images/0/id").textValue())));
        var graph = preview(id(a));
        var ghost = graph.at("/nodes/1");
        var fields = new HashSet<String>();
        ghost.fieldNames().forEachRemaining(fields::add);
        assertEquals(Set.of("status", "nodeId", "parentNodeId", "parentImageId", "createdAt"), fields);
        assertEquals("deleted", ghost.get("status").textValue());
        assertEquals(id(b), ghost.get("nodeId").textValue());
        assertEquals(id(b), graph.at("/nodes/2/parentNodeId").textValue());
        assertFalse(graph.toString().contains("private middle prompt"));
        assertEquals(3, store.get(ALICE.id(), id(c)).get("treeNodeCount").intValue());
        assertEquals("failed", store.get(ALICE.id(), id(f)).get("status").textValue());
        for (var frame : b.at("/result/images")) {
            rejects(404, () -> store.readImage(ALICE.id(), frame.get("url").textValue()));
            if (frame.hasNonNull("thumbnailUrl")) rejects(404, () -> local.read(frame.get("thumbnailUrl").textValue()));
        }
        store.deleteTask(ALICE.id(), id(c));
        assertEquals(1, preview(id(a)).get("nodes").size());
        assertEquals(1, store.get(ALICE.id(), id(a)).get("treeNodeCount").intValue());
        assertEquals(0, db.queryForObject("SELECT COUNT(*) FROM worktree_nodes WHERE live_task_id IS NULL", Integer.class));
        store.deleteTask(ALICE.id(), id(a));
        rejects(404, () -> preview(id(a)));
        assertEquals(1, store.list(ALICE.id()).size());
        assertEquals(0, store.list(ALICE.id()).getFirst().get("treeNodeCount").intValue());
        for (var removed : List.of(a, b, c)) rejects(410, () -> store.get(ALICE.id(), id(removed)));
        store.deleteTask(ALICE.id(), id(f));
        assertEquals(0, db.queryForObject("SELECT COUNT(*) FROM worktrees", Integer.class));
    }
}
