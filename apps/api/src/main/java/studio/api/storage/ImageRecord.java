package studio.api.storage;

import com.fasterxml.jackson.annotation.JsonInclude;

/** Public image metadata. Physical locations and credentials never belong in this record. */
public record ImageRecord(
        String id,
        String createdAt,
        String provider,
        String model,
        String prompt,
        String mimeType,
        long bytes,
        String url,
        Integer retentionDays,
        String expiresAt,
        String thumbnailUrl,
        Integer width,
        Integer height,
        @JsonInclude(JsonInclude.Include.NON_NULL) String taskId,
        @JsonInclude(JsonInclude.Include.NON_NULL) String treeId) {
    public ImageRecord(String id, String createdAt, String provider, String model, String prompt, String mimeType,
                       long bytes, String url, Integer retentionDays, String expiresAt, String thumbnailUrl, Integer width, Integer height) {
        this(id, createdAt, provider, model, prompt, mimeType, bytes, url, retentionDays, expiresAt, thumbnailUrl, width, height, null, null);
    }
    public ImageRecord(String id, String createdAt, String provider, String model, String prompt, String mimeType,
                       long bytes, String url, Integer retentionDays, String expiresAt) {
        this(id, createdAt, provider, model, prompt, mimeType, bytes, url, retentionDays, expiresAt, null, null, null);
    }
    ImageRecord withThumbnail(String thumbnail, Integer w, Integer h) {
        return new ImageRecord(id, createdAt, provider, model, prompt, mimeType, bytes, url, retentionDays, expiresAt, thumbnail, w, h);
    }
    public ImageRecord inTree(String task, String tree, Integer days, String expiry) {
        return new ImageRecord(id, createdAt, provider, model, prompt, mimeType, bytes, url, days, expiry, thumbnailUrl, width, height, task, tree);
    }
}
