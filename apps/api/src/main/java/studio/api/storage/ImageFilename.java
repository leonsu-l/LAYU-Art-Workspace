package studio.api.storage;

import java.util.regex.Pattern;

public final class ImageFilename {
    private static final String UUID = "[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}";
    private static final Pattern NAME = Pattern.compile(UUID + "_" + UUID + "\\.(?:png|jpg|gif|webp|thumb\\.webp)");
    private ImageFilename() {}
    public static boolean valid(String filename) {
        return filename != null && NAME.matcher(filename).matches();
    }
}
