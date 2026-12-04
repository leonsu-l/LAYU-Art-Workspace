package studio.api.storage;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.file.Files;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.Executors;
import java.util.concurrent.Semaphore;
import java.util.concurrent.TimeUnit;

@Component
public class ThumbnailEncoder {
    static final int MAX_BYTES = 4 * 1024 * 1024;
    private static final long MAX_PIXELS = 100_000_000L;
    private static final int LONG_EDGE = 1280;
    private final List<String> command;
    private final Duration timeout;
    private final Semaphore slots = new Semaphore(2, true);

    @org.springframework.beans.factory.annotation.Autowired
    public ThumbnailEncoder(@Value("${studio.thumbnail.cwebp-path:cwebp}") String executable) {
        this(List.of(executable), Duration.ofSeconds(15));
    }

    ThumbnailEncoder(List<String> command, Duration timeout) {
        this.command = List.copyOf(command);
        this.timeout = timeout;
    }

    byte[] encode(byte[] original, ImageHeader header) throws Exception {
        if (header.animated()) return null;
        int w = header.rawWidth(), h = header.rawHeight();
        if ((long) w * h > MAX_PIXELS) throw new IOException("Pixel limit");
        List<String> args = new ArrayList<>(command);
        args.addAll(List.of("-quiet", "-q", "82", "-metadata", "none"));
        int longest = Math.max(w, h);
        if (longest > LONG_EDGE) {
            w = Math.max(1, (int) Math.round((double) w * LONG_EDGE / longest));
            h = Math.max(1, (int) Math.round((double) h * LONG_EDGE / longest));
            args.addAll(List.of("-resize", Integer.toString(w), Integer.toString(h)));
        }
        slots.acquire();
        try {
            var input = Files.createTempFile("studio-thumb-", ".img");
            try {
                Files.write(input, original);
                args.addAll(List.of(input.toString(), "-o", "-"));
                byte[] encoded = run(args);
                if (encoded.length >= original.length) return null;
                var dimensions = ImageHeader.inspect("image/webp", encoded);
                if (dimensions.rawWidth() != w || dimensions.rawHeight() != h || dimensions.animated())
                    throw new IOException("Invalid encoder output");
                if (header.orientation() != 1) encoded = oriented(encoded, w, h, header.orientation());
                if (encoded.length > MAX_BYTES) throw new IOException("Output limit");
                return encoded.length < original.length ? encoded : null;
            } finally { Files.deleteIfExists(input); }
        } finally { slots.release(); }
    }

    private byte[] run(List<String> args) throws Exception {
        Process process = new ProcessBuilder(args).redirectError(ProcessBuilder.Redirect.DISCARD).start();
        try (var reader = Executors.newVirtualThreadPerTaskExecutor()) {
            try {
                var output = reader.submit(() -> {
                    try (var stream = process.getInputStream()) {
                        return stream.readNBytes(MAX_BYTES + 1);
                    }
                });
                process.getOutputStream().close();
                long deadline = System.nanoTime() + timeout.toNanos();
                byte[] bytes = output.get(timeout.toNanos(), TimeUnit.NANOSECONDS);
                if (bytes.length > MAX_BYTES || !process.waitFor(Math.max(0, deadline - System.nanoTime()), TimeUnit.NANOSECONDS)
                        || process.exitValue() != 0 || bytes.length == 0) throw new IOException("Encoder failed");
                return bytes;
            } finally {
                process.destroyForcibly();
                process.waitFor();
            }
        }
    }

    /** Attach only the display orientation, dropping potentially private source EXIF. */
    private static byte[] oriented(byte[] webp, int width, int height, int orientation) {
        boolean extended = ByteBuffer.wrap(webp).getInt(12) == 0x56503858;
        int length = webp.length + (extended ? 0 : 18) + 34;
        ByteBuffer out = ByteBuffer.allocate(length).order(ByteOrder.LITTLE_ENDIAN);
        out.put(webp, 0, 12).putInt(4, length - 8);
        if (!extended) {
            out.putInt(0x58385056).putInt(10).putInt(8);
            put24(out, width - 1);
            put24(out, height - 1);
        }
        out.put(webp, 12, webp.length - 12);
        if (extended) out.put(20, (byte) (out.get(20) | 8));
        out.putInt(0x46495845).putInt(26);
        out.putShort((short) 0x4949).putShort((short) 42).putInt(8).putShort((short) 1)
                .putShort((short) 274).putShort((short) 3).putInt(1).putShort((short) orientation)
                .putShort((short) 0).putInt(0);
        return out.array();
    }

    private static void put24(ByteBuffer b, int value) {
        b.putShort((short) value).put((byte) (value >>> 16));
    }
}
