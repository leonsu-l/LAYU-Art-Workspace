package studio.api.storage;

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
        Integer height) {
    public ImageRecord(String id, String createdAt, String provider, String model, String prompt, String mimeType,
                       long bytes, String url, Integer retentionDays, String expiresAt) {
        this(id, createdAt, provider, model, prompt, mimeType, bytes, url, retentionDays, expiresAt, null, null, null);
    }
    ImageRecord withThumbnail(String thumbnail, Integer w, Integer h) {
        return new ImageRecord(id, createdAt, provider, model, prompt, mimeType, bytes, url, retentionDays, expiresAt, thumbnail, w, h);
    }
    ImageRecord withExpiry(Integer days, String expiry) {
        return new ImageRecord(id, createdAt, provider, model, prompt, mimeType, bytes, url, days, expiry, thumbnailUrl, width, height);
    }
}
