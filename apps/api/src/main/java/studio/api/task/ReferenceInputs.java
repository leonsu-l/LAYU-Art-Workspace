package studio.api.task;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ArrayNode;
import studio.api.common.ApiException;
import studio.api.storage.GalleryFiles;
import studio.api.storage.GalleryFiles.Source;
import studio.api.storage.ImageStorage;

import java.util.ArrayList;
import java.util.Base64;
import java.util.HashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/** Ordered client intent is separate from the resolved provider snapshot. */
record ReferenceInputs(JsonNode normalized, List<GalleryRef> gallery, Set<String> ids) {
    record GalleryRef(int ordinal, String imageId) {}
    private static final int MIB = 1024 * 1024;

    record Budget(int count, int single, int total) {
        static Budget forProvider(String provider) {
            return provider.equals("openai-compatible") ? new Budget(16, 20 * MIB, 32 * MIB) : new Budget(14, 12 * MIB, 12 * MIB);
        }
        int consume(long bytes, int remaining) {
            if (bytes <= 0 || bytes > single || bytes > remaining) throw ApiException.validation("参考图超过体积上限。");
            return remaining - (int) bytes;
        }
    }

    static ReferenceInputs parse(JsonNode input) {
        if (input.isMissingNode() || input.isNull()) return new ReferenceInputs(input, List.of(), Set.of());
        if (!(input instanceof ArrayNode array)) throw ApiException.validation("参考图列表格式无效。");
        if (array.size() > 16) throw ApiException.validation("参考图最多 16 张。");
        var normalized = array.arrayNode();
        var gallery = new ArrayList<GalleryRef>();
        var ids = new LinkedHashSet<String>();
        for (JsonNode item : array) {
            RequestParser.object(item);
            if (item.has("galleryImageId")) {
                if (item.size() != 1) throw ApiException.validation("图库参考图只能包含 galleryImageId。");
                String id = RequestParser.id(item.get("galleryImageId"));
                gallery.add(new GalleryRef(normalized.size(), id));
                ids.add(id);
                normalized.addObject().put("galleryImageId", id);
            } else {
                normalized.add(item); // Keep the exact upload hash used by pre-V8 clients.
            }
        }
        return new ReferenceInputs(normalized, List.copyOf(gallery), Set.copyOf(ids));
    }

    void checkCount(Budget budget) {
        if (normalized.size() > budget.count) throw ApiException.validation("参考图数量无效，当前最多 " + budget.count + " 张。");
    }

    void checkRecorded(Budget budget, Map<String, Source> sources) {
        int remaining = budget.total;
        for (JsonNode item : normalized) {
            long bytes;
            if (item.has("galleryImageId")) {
                Source source = sources.get(item.get("galleryImageId").textValue());
                if (!supported(source.mimeType())) throw ApiException.validation("图库参考图仅支持 PNG/JPEG/WebP。");
                bytes = source.bytes();
            } else {
                String data = encoded(item, budget);
                int padding = data.endsWith("==") ? 2 : data.endsWith("=") ? 1 : 0;
                bytes = data.length() / 4L * 3 - padding;
            }
            remaining = budget.consume(bytes, remaining);
        }
    }

    List<GenerationRequest.ReferenceImage> resolve(Budget budget, Map<String, Source> sources, GalleryFiles files) {
        int remaining = budget.total;
        var result = new ArrayList<GenerationRequest.ReferenceImage>();
        var loaded = new HashMap<String, GenerationRequest.ReferenceImage>();
        for (JsonNode item : normalized) {
            if (item.has("galleryImageId")) {
                Source source = sources.get(item.get("galleryImageId").textValue());
                var image = loaded.get(source.id());
                if (image == null) {
                    byte[] bytes = files.readReference(source, Math.min(remaining, budget.single));
                    image = new GenerationRequest.ReferenceImage(source.url().substring(source.url().lastIndexOf('/') + 1),
                            source.mimeType(), Base64.getEncoder().encodeToString(bytes));
                    loaded.put(source.id(), image);
                }
                remaining = budget.consume(source.bytes(), remaining); // readReference also verified the actual length
                result.add(image);
            } else {
                String name = RequestParser.text(item.path("name"), "参考图名称", 255);
                String mime = RequestParser.text(item.path("mimeType"), "参考图格式", 40);
                String data = encoded(item, budget);
                byte[] bytes;
                try { bytes = Base64.getDecoder().decode(data); }
                catch (IllegalArgumentException invalid) { throw ApiException.validation("参考图 Base64 无效。"); }
                if (!Base64.getEncoder().encodeToString(bytes).equals(data)) throw ApiException.validation("参考图 Base64 编码不规范。");
                remaining = budget.consume(bytes.length, remaining);
                if (!supported(mime) || !mime.equals(ImageStorage.mimeType(bytes))) throw ApiException.validation("参考图内容与 PNG/JPEG/WebP 格式不符。");
                result.add(new GenerationRequest.ReferenceImage(name, mime, data));
            }
        }
        return List.copyOf(result);
    }

    private static String encoded(JsonNode item, Budget budget) {
        return RequestParser.text(item.path("base64Data"), "参考图内容", (budget.single + 2) / 3 * 4);
    }
    private static boolean supported(String mime) {
        return "image/png".equals(mime) || "image/jpeg".equals(mime) || "image/webp".equals(mime);
    }
}
