ALTER TABLE images ADD COLUMN width INTEGER;
ALTER TABLE images ADD COLUMN height INTEGER;
ALTER TABLE images ADD COLUMN thumbnail_url VARCHAR(200) UNIQUE;
ALTER TABLE images ADD COLUMN thumbnail_bytes BIGINT;
ALTER TABLE images ADD CONSTRAINT image_dimensions CHECK (
    (width IS NULL AND height IS NULL) OR
    (width IS NOT NULL AND height IS NOT NULL AND width > 0 AND height > 0)
);
ALTER TABLE images ADD CONSTRAINT image_thumbnail_size CHECK (
    (thumbnail_url IS NULL AND thumbnail_bytes IS NULL) OR
    (thumbnail_url IS NOT NULL AND thumbnail_bytes IS NOT NULL AND thumbnail_bytes > 0 AND thumbnail_bytes < bytes)
);
