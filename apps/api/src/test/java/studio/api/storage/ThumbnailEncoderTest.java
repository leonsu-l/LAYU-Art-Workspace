package studio.api.storage;

import org.junit.jupiter.api.Test;
import java.io.IOException;
import java.nio.file.Path;
import java.time.Duration;
import java.util.Arrays;
import java.util.List;
import java.util.concurrent.TimeoutException;
import static org.junit.jupiter.api.Assertions.*;

public class ThumbnailEncoderTest {
    public static byte[] sample(String name) throws IOException {
        try (var stream = ThumbnailEncoderTest.class.getResourceAsStream("/thumbnails/" + name)) {
            return java.util.Objects.requireNonNull(stream).readAllBytes();
        }
    }

    public static ThumbnailEncoder encoder(String mode) {
        var java = Path.of(System.getProperty("java.home"), "bin", "java").toString();
        String classes = System.getProperty("surefire.test.class.path", System.getProperty("java.class.path"));
        return new ThumbnailEncoder(List.of(java, "-cp", classes, Stub.class.getName(), mode),
                Duration.ofSeconds(mode.equals("timeout") ? 1 : 8));
    }

    /** Portable cwebp stand-in that checks command arguments and emits real WebP bytes. */
    public static class Stub {
        public static void main(String[] args) throws Exception {
            if ("timeout".equals(args[0])) Thread.sleep(30000);
            if ("fail".equals(args[0])) System.exit(3);
            List<String> options = Arrays.asList(args);
            boolean scaled = options.contains("-resize");
            if (!options.get(options.indexOf("-q") + 1).equals("82") || scaled != args[0].equals("scale")) System.exit(2);
            if (scaled && !options.subList(options.indexOf("-resize") + 1, options.indexOf("-resize") + 3)
                    .equals(List.of("1280", "640"))) System.exit(2);
            System.out.write("oversize".equals(args[0]) ? new byte[ThumbnailEncoder.MAX_BYTES + 1]
                    : sample(scaled ? "scaled.webp" : "small.webp"));
        }
    }

    @Test void dimensionsReflectDisplayOrientationAcrossContainers() throws Exception {
        for (String format : List.of("jpeg", "png", "webp")) {
            var h = ImageHeader.inspect("image/" + format, sample("oriented." + format));
            assertEquals(24, h.width());
            assertEquals(48, h.height());
            assertEquals(6, h.orientation());
        }
        byte[] original = sample("oriented.jpeg");
        byte[] thumbnail = encoder("ok").encode(original, ImageHeader.inspect("image/jpeg", original));
        assertEquals(new ImageHeader(48, 24, 6, false), ImageHeader.inspect("image/webp", thumbnail));
    }

    @Test void animationsSkipEvenWhenEncoderMissing() throws Exception {
        for (String format : List.of("gif", "png", "webp")) {
            byte[] original = sample("animated." + format);
            var header = ImageHeader.inspect("image/" + format, original);
            assertEquals(new ImageHeader(48, 24, 1, true), header);
            assertNull(new ThumbnailEncoder("missing-cwebp-test").encode(original, header));
        }
    }

    @Test void resizeAndSizeBoundaries() throws Exception {
        byte[] large = sample("large.png"), small = sample("small.webp");
        assertArrayEquals(sample("scaled.webp"), encoder("scale").encode(large, ImageHeader.inspect("image/png", large)));
        assertNull(encoder("ok").encode(small, ImageHeader.inspect("image/webp", small)));
        assertThrows(IOException.class, () -> encoder("oversize").encode(large, new ImageHeader(48, 24, 1, false)));
        assertThrows(IOException.class, () -> encoder("fail").encode(large, new ImageHeader(20000, 20000, 1, false)));
    }

    @Test void processFailuresAreBounded() throws Exception {
        byte[] bytes = sample("oriented.jpeg");
        var header = ImageHeader.inspect("image/jpeg", bytes);
        assertThrows(IOException.class, () -> encoder("fail").encode(bytes, header));
        assertThrows(IOException.class, () -> new ThumbnailEncoder("missing-cwebp-test").encode(bytes, header));
        assertThrows(TimeoutException.class, () -> encoder("timeout").encode(bytes, header));
    }
}
