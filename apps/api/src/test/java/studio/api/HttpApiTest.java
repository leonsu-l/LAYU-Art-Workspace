package studio.api;

import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.servlet.http.Cookie;
import jakarta.servlet.ServletInputStream;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.mock.web.DelegatingServletInputStream;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import studio.api.auth.AuthService;
import studio.api.storage.ImageRecord;
import java.io.ByteArrayInputStream;
import java.util.Arrays;
import java.util.Base64;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Map;
import java.util.UUID;
import static org.hamcrest.Matchers.*;
import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest(properties = {
        "spring.datasource.url=jdbc:h2:mem:http;MODE=PostgreSQL;DB_CLOSE_DELAY=-1;DATABASE_TO_LOWER=TRUE",
        "spring.datasource.username=sa", "spring.datasource.password=", "studio.worker-enabled=false",
        "BOOTSTRAP_ADMIN_USERNAME=", "BOOTSTRAP_ADMIN_PASSWORD="})
@AutoConfigureMockMvc
class HttpApiTest {
    private static final Path DIRECTORY = temporary();
    @DynamicPropertySource static void properties(DynamicPropertyRegistry registry) { registry.add("studio.data-dir", DIRECTORY::toString); }
    @Autowired MockMvc mvc;
    @Autowired ObjectMapper mapper;
    @Autowired AuthService auth;

    @Test void acceptsChannelBasedRequestsWithoutReturningCredentialsAndKeepsOwnerIsolation() throws Exception {
        Client admin = admin();
        String channelBody = mapper.writeValueAsString(Map.of("scope", "private", "provider", "openai-compatible", "name", "Private", "baseUrl", "http://localhost:9", "apiKey", "never-return-this-key"));
        String channel = mvc.perform(with(admin, post("/api/channels")).content(channelBody)).andExpect(status().isOk())
                .andExpect(content().string(not(containsString("never-return-this-key"))))
                .andReturn().getResponse().getContentAsString();
        String channelId = mapper.readTree(channel).path("channel").path("id").asText();
        String id = UUID.randomUUID().toString();
        String body = mapper.writeValueAsString(Map.of("id", id, "prompt", "test prompt", "channelId", channelId, "model", "brand-new-model", "params", Map.of("n", 1)));
        mvc.perform(with(admin, post("/api/tasks")).content(body)).andExpect(status().isAccepted())
                .andExpect(jsonPath("$.task.status").value("queued")).andExpect(jsonPath("$.task.model").value("brand-new-model"))
                .andExpect(content().string(not(containsString("never-return-this-key"))));
        mvc.perform(with(admin, post("/api/tasks")).content(body)).andExpect(status().isAccepted());
        mvc.perform(with(admin, post("/api/tasks")).content(body.replace("test prompt", "different prompt"))).andExpect(status().isConflict());
        mvc.perform(with(admin, get("/api/tasks/" + id))).andExpect(status().isOk()).andExpect(jsonPath("$.task.referenceImageCount").value(0));
        mvc.perform(with(admin, delete("/api/tasks/" + id))).andExpect(status().isConflict());

        Client other = register(admin);
        mvc.perform(with(other, get("/api/tasks/" + id))).andExpect(status().isNotFound());
        mvc.perform(with(other, get("/api/channels/" + channelId + "/models"))).andExpect(status().isNotFound());
        mvc.perform(with(other, get("/api/admin/users"))).andExpect(status().isForbidden());
        mvc.perform(with(other, post("/api/channels")).content(channelBody.replace("private", "shared"))).andExpect(status().isForbidden());
        mvc.perform(with(other, get("/api/tasks"))).andExpect(jsonPath("$.tasks").isEmpty());
    }

    @Test void validatesInputsCsrfAndAnonymousAccess() throws Exception {
        mvc.perform(get("/api/auth/session")).andExpect(status().isOk()).andExpect(jsonPath("$.user").value(nullValue()));
        mvc.perform(get("/api/tasks")).andExpect(status().isUnauthorized());
        mvc.perform(post("/api/auth/login").contentType("application/json").content("{}"))
                .andExpect(status().isForbidden()).andExpect(jsonPath("$.error.code").value("AUTH"));
        Client client = admin();
        mvc.perform(with(client, post("/api/tasks")).content("{}")).andExpect(status().isBadRequest()).andExpect(jsonPath("$.error.code").value("VALIDATION"));
        mvc.perform(get("/api/health").header("Sec-Fetch-Site", "cross-site")).andExpect(status().isForbidden());
        mvc.perform(get("/api/health")).andExpect(status().isOk()).andExpect(jsonPath("$.ok").value(true));
        mvc.perform(with(client, get("/api/images/unregistered.png"))).andExpect(status().isNotFound());
        mvc.perform(with(client, post("/api/gallery/delete")).content("{\"ids\":[\"invalid\"]}"))
                .andExpect(status().isBadRequest());
    }

    @Test void servesOnlyPublishedLiveObjectsWithPrivateNoStore() throws Exception {
        Client admin = admin(), other = register(admin);
        String owner = auth.session(admin.session.getValue()).id();
        String task = UUID.randomUUID().toString(), image = UUID.randomUUID().toString();
        String base = "/api/images/" + task + "_" + image;
        byte[] original = studio.api.storage.ThumbnailEncoderTest.sample("oriented.jpeg");
        byte[] thumbnail = studio.api.storage.ThumbnailEncoderTest.sample("small.webp");
        var record = publishSource(owner, task, image, original, thumbnail);
        for (String url : java.util.List.of(record.url(), record.thumbnailUrl())) {
            boolean thumb = url.equals(record.thumbnailUrl());
            mvc.perform(with(admin, get(url))).andExpect(status().isOk())
                    .andExpect(header().string("Cache-Control", "private, no-store"))
                    .andExpect(content().contentType(thumb ? "image/webp" : "image/jpeg"))
                    .andExpect(content().bytes(thumb ? thumbnail : original));
            mvc.perform(with(other, get(url))).andExpect(status().isNotFound());
        }
        mvc.perform(with(admin, get(base + ".webp"))).andExpect(status().isNotFound());
        mvc.perform(with(admin, get("/api/gallery"))).andExpect(jsonPath("$.images[0].thumbnailUrl").value(record.thumbnailUrl()))
                .andExpect(jsonPath("$.images[0].width").value(24)).andExpect(jsonPath("$.images[0].height").value(48));
        db.update("UPDATE worktrees SET retention_state='finite',expires_at=0 WHERE id=?", task);
        mvc.perform(with(admin, get(record.thumbnailUrl()))).andExpect(status().isNotFound());
        mvc.perform(with(admin, get(record.url()))).andExpect(status().isNotFound());
    }

    private ImageRecord publishSource(String owner, String task, String image, byte[] original, byte[] thumbnail) throws Exception {
        String base = "/api/images/" + task + "_" + image;
        var record = new ImageRecord(image, "now", "openai-compatible", "model", "prompt", "image/jpeg",
                original.length, base + ".jpg", null, null, base + ".thumb.webp", 24, 48);
        var taskJson = mapper.createObjectNode().put("id", task).put("status", "succeeded").put("provider", record.provider())
                .put("model", record.model()).put("prompt", record.prompt()).put("expectedImageCount", 1).put("expectedAspectRatio", "1:1");
        taskJson.putObject("result").putArray("images").addObject().put("url", record.url()).put("mimeType", "image/jpeg");
        db.update("INSERT INTO tasks(id,owner_id,status,request_hash,task_json,created_at,updated_at) VALUES(?,?,'succeeded','hash',?,'now','now')",
                task, owner, mapper.writeValueAsString(taskJson));
        db.update("INSERT INTO worktrees(id,owner_id,retention_state,created_at,updated_at) VALUES(?,?,'permanent','now','now')", task, owner);
        db.update("INSERT INTO worktree_nodes(node_id,tree_id,owner_id,live_task_id,created_seq,created_at) SELECT id,id,owner_id,id,sequence_no,created_at FROM tasks WHERE id=?", task);
        db.update("INSERT INTO images(id,task_id,owner_id,url,bytes,image_json,width,height,thumbnail_url,thumbnail_bytes) VALUES(?,?,?,?,?,?,24,48,?,?)",
                image, task, owner, record.url(), original.length, mapper.writeValueAsString(record), record.thumbnailUrl(), thumbnail.length);
        local.writeLocal(record.url(), original);
        local.writeLocal(record.thumbnailUrl(), thumbnail);
        return record;
    }

    @Test void postsMixedReferencesAndPagesTheOwnerWorktreeWithLiveProjections() throws Exception {
        Client admin = admin(), user = register(admin);
        String task = UUID.randomUUID().toString(), child = UUID.randomUUID().toString(), image = UUID.randomUUID().toString();
        byte[] jpeg = studio.api.storage.ThumbnailEncoderTest.sample("oriented.jpeg");
        var source = publishSource(auth.session(user.session.getValue()).id(), task, image, jpeg,
                studio.api.storage.ThumbnailEncoderTest.sample("small.webp"));
        String channel = privateChannel(user);
        var body = mapper.createObjectNode().put("id", child).put("prompt", "derive").put("channelId", channel).put("model", "new-model");
        body.putObject("params");
        var refs = body.putArray("referenceImages");
        refs.addObject().put("name", "upload.jpg").put("mimeType", "image/jpeg").put("base64Data", Base64.getEncoder().encodeToString(jpeg));
        refs.addObject().put("galleryImageId", image);
        mvc.perform(with(user, post("/api/tasks")).content(body.toString())).andExpect(status().isAccepted())
                .andExpect(jsonPath("$.task.treeId").value(task)).andExpect(jsonPath("$.task.parentImageId").value(image))
                .andExpect(jsonPath("$.task.parentTaskId").value(task)).andExpect(jsonPath("$.task.treeNodeCount").value(2));
        var first = mvc.perform(with(user, get("/api/worktrees/" + task).param("limit", "1"))).andExpect(status().isOk())
                .andExpect(jsonPath("$.retentionState").value("permanent")).andExpect(jsonPath("$.nodes[0].images[0].id").value(image))
                .andReturn().getResponse();
        mvc.perform(with(user, get("/api/worktrees/" + task).param("cursor", mapper.readTree(first.getContentAsByteArray()).get("nextCursor").textValue())))
                .andExpect(status().isOk()).andExpect(jsonPath("$.nodes[0].nodeId").value(child))
                .andExpect(jsonPath("$.nodes[0].referenceImageCount").value(2)).andExpect(jsonPath("$.nextCursor").value(nullValue()));
        mvc.perform(with(admin, get("/api/worktrees/" + task))).andExpect(status().isNotFound());
        mvc.perform(with(user, get("/api/gallery"))).andExpect(jsonPath("$.images[0].taskId").value(task))
                .andExpect(jsonPath("$.images[0].treeId").value(task));
        mvc.perform(with(user, get("/api/tasks"))).andExpect(jsonPath("$.tasks[1].result.images[0].id").value(image));
        mvc.perform(with(user, delete("/api/gallery/" + source.id()))).andExpect(status().isOk());
        mvc.perform(with(user, post("/api/tasks")).content(body.toString())).andExpect(status().isAccepted());
        mvc.perform(with(user, get("/api/tasks/" + task))).andExpect(status().isGone());
        mvc.perform(with(user, get("/api/worktrees/" + task))).andExpect(jsonPath("$.nodes[0].status").value("deleted"))
                .andExpect(jsonPath("$.nodes[0].prompt").doesNotExist()).andExpect(jsonPath("$.nodes[0].images").doesNotExist());
        body.put("id", UUID.randomUUID().toString());
        mvc.perform(with(user, post("/api/tasks")).content(body.toString())).andExpect(status().isNotFound());
        ((com.fasterxml.jackson.databind.node.ObjectNode) refs.get(1)).put("name", "mixed");
        mvc.perform(with(user, post("/api/tasks")).content(body.toString())).andExpect(status().isBadRequest());
    }

    @ParameterizedTest @ValueSource(booleans = {true, false})
    void rejectsOver44MiBBeforeAcceptingDeclaredOrChunkedBody(boolean chunked) throws Exception {
        Client user = register(admin());
        String id = UUID.randomUUID().toString();
        byte[] prefix = mapper.writeValueAsBytes(Map.of("id", id, "prompt", "padded request", "channelId", privateChannel(user),
                "model", "model", "params", Map.of()));
        int length = 44 * 1024 * 1024 + 1;
        byte[] body = chunked ? Arrays.copyOf(prefix, length) : prefix;
        if (chunked) Arrays.fill(body, prefix.length, length, (byte) ' ');
        var response = mvc.perform(context -> {
            var request = new MockHttpServletRequest(context, "POST", "/api/tasks") {
                final ServletInputStream stream = new DelegatingServletInputStream(new ByteArrayInputStream(body));
                @Override public ServletInputStream getInputStream() { return stream; }
                @Override public long getContentLengthLong() { return chunked ? -1 : length; }
                @Override public int getContentLength() { return chunked ? -1 : length; }
            };
            request.setCookies(user.session, user.csrf);
            request.addHeader("X-XSRF-TOKEN", user.csrf.getValue());
            request.setContentType("application/json");
            return request;
        });
        response.andExpect(status().isPayloadTooLarge()).andExpect(jsonPath("$.error.status").value(413));
        assertEquals(0, db.queryForObject("SELECT COUNT(*) FROM tasks WHERE id=?", Integer.class, id));
    }

    private String privateChannel(Client owner) throws Exception {
        String body = mapper.writeValueAsString(Map.of("scope", "private", "name", "test", "provider", "openai-compatible",
                "baseUrl", "https://example.invalid", "apiKey", "test-key"));
        var response = mvc.perform(with(owner, post("/api/channels")).content(body)).andExpect(status().isOk()).andReturn().getResponse();
        return mapper.readTree(response.getContentAsByteArray()).at("/channel/id").textValue();
    }

    @Autowired org.springframework.jdbc.core.JdbcTemplate db;
    @Autowired studio.api.storage.ImageStorage local;

    @Test void sharedModelsAndSecretsAreControlledByAdministrator() throws Exception {
        Client admin = admin();
        String body = mapper.writeValueAsString(Map.of("scope", "shared", "provider", "gemini-compatible", "name", "Shared", "baseUrl", "http://localhost:9/v1beta", "apiKey", "shared-hidden-key", "enabledModels", java.util.List.of("manual-image-model")));
        String channel = mvc.perform(with(admin, post("/api/channels")).content(body)).andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        String id = mapper.readTree(channel).path("channel").path("id").asText();
        Client user = register(admin);
        mvc.perform(with(user, get("/api/channels"))).andExpect(status().isOk()).andExpect(content().string(not(containsString("shared-hidden-key"))));
        mvc.perform(with(user, get("/api/channels/" + id + "/models"))).andExpect(jsonPath("$.models[0].id").value("manual-image-model"));
        mvc.perform(with(user, post("/api/channels/" + id + "/models/refresh")).content("{}")).andExpect(status().isForbidden());
        mvc.perform(with(user, get("/api/me/quota"))).andExpect(status().isOk()).andExpect(jsonPath("$.configured").value(false));
    }

    @Test void galleryDisclosesOnlyRetentionWhileStorageAndIssueDataAreAdminOnly() throws Exception {
        Client admin = admin(), user = register(admin);
        String bucketBody = """
                {"accountId":"abcdef0123456789abcdef0123456789","bucketName":"http-private-gallery",
                 "accessKeyId":"hidden-access","secretAccessKey":"hidden-secret"}
                """;
        var created = mvc.perform(with(admin, post("/api/admin/storage/buckets")).content(bucketBody)).andExpect(status().isOk())
                .andExpect(content().string(not(containsString("hidden-")))).andReturn().getResponse();
        String id = mapper.readTree(created.getContentAsByteArray()).path("bucket").path("id").asText();
        try {
            mvc.perform(with(admin, put("/api/admin/storage/settings")).content(mapper.writeValueAsString(Map.of("retentionDays", 7, "activeBucketId", id))))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.activeBucketId").value(id));
            mvc.perform(with(user, get("/api/gallery"))).andExpect(status().isOk()).andExpect(jsonPath("$.retentionDays").value(7))
                    .andExpect(jsonPath("$.images").isEmpty()).andExpect(content().string(not(containsString(id))))
                    .andExpect(content().string(not(containsString("ucket"))));
            for (String path : new String[]{"/api/admin/storage/settings", "/api/admin/storage/buckets", "/api/admin/storage/buckets/" + id + "/usage", "/api/admin/issues", "/api/admin/issues/summary"}) {
                mvc.perform(with(user, get(path))).andExpect(status().isForbidden());
            }
            mvc.perform(with(admin, get("/api/admin/storage/buckets/" + id + "/usage"))).andExpect(status().isOk())
                    .andExpect(jsonPath("$.application.totalBytes").value(0)).andExpect(jsonPath("$.cloudflare.status").value("not_configured"))
                    .andExpect(jsonPath("$.cloudflare.payloadBytes").value(nullValue()));
            mvc.perform(with(admin, get("/api/admin/issues/summary"))).andExpect(jsonPath("$.openCount").isNumber());
            mvc.perform(with(admin, delete("/api/admin/storage/buckets/" + id))).andExpect(status().isConflict());
        } finally {
            mvc.perform(with(admin, put("/api/admin/storage/settings")).content("{\"activeBucketId\":null,\"retentionDays\":null}" )).andExpect(status().isOk());
            mvc.perform(with(admin, delete("/api/admin/storage/buckets/" + id))).andExpect(status().isOk());
        }
    }

    private Client admin() throws Exception {
        auth.bootstrap("test.admin", "administrator-test-password");
        Cookie csrf = csrf();
        var response = mvc.perform(post("/api/auth/login").cookie(csrf).header("X-XSRF-TOKEN", csrf.getValue())
                .contentType("application/json").content("{\"username\":\"test.admin\",\"password\":\"administrator-test-password\"}"))
                .andExpect(status().isOk()).andReturn().getResponse();
        Cookie session = response.getCookie("STUDIO_SESSION");
        assertNotNull(session);
        return new Client(session, csrf);
    }
    private Client register(Client admin) throws Exception {
        String response = mvc.perform(with(admin, post("/api/admin/invites")).content("{}")).andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        String invite = mapper.readTree(response).path("invite").path("code").asText();
        Cookie csrf = csrf();
        var registered = mvc.perform(post("/api/auth/register").cookie(csrf).header("X-XSRF-TOKEN", csrf.getValue()).contentType("application/json")
                .content(mapper.writeValueAsString(Map.of("username", "user." + UUID.randomUUID(), "password", "ordinary-user-password", "inviteCode", invite))))
                .andExpect(status().isOk()).andReturn().getResponse();
        return new Client(registered.getCookie("STUDIO_SESSION"), csrf);
    }
    private Cookie csrf() throws Exception {
        Cookie cookie = mvc.perform(get("/api/auth/session")).andExpect(status().isOk()).andReturn().getResponse().getCookie("XSRF-TOKEN");
        assertNotNull(cookie);
        return cookie;
    }
    private MockHttpServletRequestBuilder with(Client c, MockHttpServletRequestBuilder request) {
        return request.cookie(c.session, c.csrf).header("X-XSRF-TOKEN", c.csrf.getValue()).contentType("application/json");
    }
    private record Client(Cookie session, Cookie csrf) {}
    private static Path temporary() {
        try { return Files.createTempDirectory("studio-http-test-"); }
        catch (Exception e) { throw new IllegalStateException(e); }
    }
}
