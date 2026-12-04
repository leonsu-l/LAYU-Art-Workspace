package studio.api.storage;

import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.StandardCharsets;
import java.util.zip.CRC32;

/** Reads bounded container segments without decompressing image data. */
record ImageHeader(int rawWidth, int rawHeight, int orientation, boolean animated) {
    ImageHeader {
        if (rawWidth < 1 || rawHeight < 1) throw invalid();
    }
    int width() { return orientation >= 5 ? rawHeight : rawWidth; }
    int height() { return orientation >= 5 ? rawWidth : rawHeight; }

    static ImageHeader inspect(String mime, byte[] data) {
        return inspect(mime, data, false);
    }

    /** Check the stored reference container without expanding untrusted pixels into memory. */
    static void validateReference(String mime, byte[] data) { inspect(mime, data, true); }

    private static ImageHeader inspect(String mime, byte[] data, boolean verify) {
        ByteBuffer b = ByteBuffer.wrap(data);
        return switch (mime) {
            case "image/gif" -> {
                if (verify) throw invalid();
                b.order(ByteOrder.LITTLE_ENDIAN);
                yield new ImageHeader(u16(b, 6), u16(b, 8), 1, true);
            }
            case "image/png" -> png(b, verify);
            case "image/jpeg" -> jpeg(b, verify);
            case "image/webp" -> webp(b.order(ByteOrder.LITTLE_ENDIAN), verify);
            default -> throw invalid();
        };
    }

    private static ImageHeader png(ByteBuffer b, boolean verify) {
        if (!tag(b, 12, "IHDR") || b.getInt(8) != 13) throw invalid();
        int w = b.getInt(16), h = b.getInt(20), orientation = 1;
        boolean animated = false;
        CRC32 crc = verify ? new CRC32() : null;
        boolean pixels = false, end = false;
        for (int pos = 8; pos < b.limit();) {
            int size = b.getInt(pos);
            if (size < 0 || size > b.limit() - pos - 12) throw invalid();
            if (verify) {
                crc.reset();
                crc.update(b.array(), pos + 4, size + 4);
                if ((int) crc.getValue() != b.getInt(pos + 8 + size)) throw invalid();
                if (tag(b, pos + 4, "IDAT") && size > 0) pixels = true;
                if (tag(b, pos + 4, "IEND")) {
                    if (size != 0 || pos + 12 != b.limit()) throw invalid();
                    end = true;
                }
            }
            if (tag(b, pos + 4, "acTL")) animated = true;
            if (tag(b, pos + 4, "eXIf")) orientation = exif(b.slice(pos + 8, size));
            pos += size + 12;
        }
        if (verify && !(pixels && end)) throw invalid();
        return new ImageHeader(w, h, orientation, animated);
    }

    private static ImageHeader jpeg(ByteBuffer b, boolean verify) {
        int w = 0, h = 0, orientation = 1;
        boolean complete = false;
        for (int pos = 2; pos < b.limit();) {
            if (u8(b, pos++) != 255) throw invalid();
            while (u8(b, pos) == 255) pos++;
            int marker = u8(b, pos++);
            if (marker == 0xda || marker == 0xd9) {
                if (verify && marker == 0xda) {
                    int header = u16(b, pos);
                    if (header < 6 || header > b.limit() - pos) throw invalid();
                    for (int i = pos + header; i < b.limit() - 1; i++) {
                        if (u16(b, i) == 0xffd9) { complete = true; break; }
                    }
                }
                break;
            }
            int size = u16(b, pos);
            if (size < 2 || size > b.limit() - pos) throw invalid();
            ByteBuffer segment = b.slice(pos + 2, size - 2);
            if (marker == 0xe1 && tag(segment, 0, "Exif\0\0")) orientation = exif(segment);
            if (marker >= 0xc0 && marker <= 0xcf && marker != 0xc4 && marker != 0xc8 && marker != 0xcc) {
                if (w != 0) throw invalid();
                h = u16(segment, 1);
                w = u16(segment, 3);
            }
            pos += size;
        }
        if (verify && !complete) throw invalid();
        return new ImageHeader(w, h, orientation, false);
    }

    private static ImageHeader webp(ByteBuffer b, boolean verify) {
        int w = 0, h = 0, canvasW = 0, canvasH = 0, orientation = 1;
        boolean animated = false;
        boolean frame = false;
        if (!tag(b, 0, "RIFF") || !tag(b, 8, "WEBP") || b.getInt(4) != b.limit() - 8) throw invalid();
        for (int pos = 12; pos < b.limit();) {
            int size = b.getInt(pos + 4);
            if (size < 0 || (long) size + (size & 1) > b.limit() - pos - 8) throw invalid();
            ByteBuffer chunk = b.slice(pos + 8, size).order(ByteOrder.LITTLE_ENDIAN);
            if (tag(b, pos, "VP8X")) {
                if (canvasW != 0) throw invalid();
                animated |= (u8(chunk, 0) & 2) != 0;
                canvasW = le24(chunk, 4) + 1;
                canvasH = le24(chunk, 7) + 1;
            } else if (tag(b, pos, "ANIM") || tag(b, pos, "ANMF")) {
                animated = true;
                if (tag(b, pos, "ANMF") && size > 16) frame = true;
            } else if (tag(b, pos, "VP8 ")) {
                if (w != 0) throw invalid();
                if (verify && ((u8(chunk, 0) & 1) != 0 || u8(chunk, 3) != 0x9d || u16(chunk, 4) != 0x2a01)) throw invalid();
                w = u16(chunk, 6) & 0x3fff;
                h = u16(chunk, 8) & 0x3fff;
            } else if (tag(b, pos, "VP8L")) {
                if (w != 0) throw invalid();
                int bits = chunk.getInt(1);
                if (verify && (u8(chunk, 0) != 0x2f || bits >>> 29 != 0)) throw invalid();
                w = (bits & 0x3fff) + 1;
                h = ((bits >>> 14) & 0x3fff) + 1;
            } else if (tag(b, pos, "EXIF")) orientation = exif(chunk);
            pos += 8 + size + (size & 1);
        }
        if (canvasW > 0 && !animated && (canvasW != w || canvasH != h)) throw invalid();
        if (verify && animated && !frame) throw invalid();
        return new ImageHeader(canvasW > 0 ? canvasW : w, canvasH > 0 ? canvasH : h, orientation, animated);
    }

    private static int exif(ByteBuffer b) {
        if (tag(b, 0, "Exif\0\0")) b = b.slice(6, b.limit() - 6);
        if (tag(b, 0, "II")) b.order(ByteOrder.LITTLE_ENDIAN);
        else if (tag(b, 0, "MM")) b.order(ByteOrder.BIG_ENDIAN);
        else throw invalid();
        if (u16(b, 2) != 42) throw invalid();
        int offset = b.getInt(4), count = u16(b, offset);
        for (int i = 0; i < count; i++) {
            int entry = offset + 2 + i * 12;
            if (u16(b, entry) == 274 && u16(b, entry + 2) == 3 && b.getInt(entry + 4) == 1) {
                int value = u16(b, entry + 8);
                if (value >= 1 && value <= 8) return value;
            }
        }
        return 1;
    }

    private static boolean tag(ByteBuffer b, int pos, String tag) {
        return pos >= 0 && pos <= b.limit() - tag.length() &&
                new String(b.array(), b.arrayOffset() + pos, tag.length(), StandardCharsets.ISO_8859_1).equals(tag);
    }
    private static int u8(ByteBuffer b, int pos) { return Byte.toUnsignedInt(b.get(pos)); }
    private static int u16(ByteBuffer b, int pos) { return Short.toUnsignedInt(b.getShort(pos)); }
    private static int le24(ByteBuffer b, int pos) { return u16(b, pos) | (u8(b, pos + 2) << 16); }
    private static IllegalArgumentException invalid() { return new IllegalArgumentException("Invalid image header"); }
}
