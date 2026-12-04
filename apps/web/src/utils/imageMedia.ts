export interface MediaSourceLike {
  url?: string
  thumbnailUrl?: string | null
  base64Data?: string
  mimeType?: string
}

export interface PixelDimensions {
  w: number
  h: number
}

export function resolveOriginalImageSrc(image: MediaSourceLike): string | null {
  if (image.base64Data) {
    const mime = image.mimeType || 'image/png'
    return `data:${mime};base64,${image.base64Data}`
  }
  if (image.url) {
    return image.url
  }
  return null
}

export function resolvePreviewImageSrc(image: MediaSourceLike): string | null {
  if (image.thumbnailUrl) {
    return image.thumbnailUrl
  }
  return resolveOriginalImageSrc(image)
}

export function hasDistinctThumbnail(
  thumbnailUrl: string | null | undefined,
  originalUrl: string | null | undefined,
): boolean {
  return Boolean(thumbnailUrl && originalUrl && thumbnailUrl !== originalUrl)
}

export function isAnimatedImageMime(mimeType: string | null | undefined): boolean {
  return mimeType?.toLowerCase() === 'image/gif'
}

export function isValidPositiveDimension(value: number | null | undefined): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
}

/**
 * Prefer authoritative original dimensions from backend metadata over decoded
 * preview dimensions (a downscaled thumbnail must never overwrite original W×H).
 */
export function resolveAuthoritativeDimensions(
  metadataWidth: number | null | undefined,
  metadataHeight: number | null | undefined,
  decoded?: PixelDimensions | null,
): PixelDimensions | null {
  if (isValidPositiveDimension(metadataWidth) && isValidPositiveDimension(metadataHeight)) {
    return { w: metadataWidth, h: metadataHeight }
  }
  if (decoded && isValidPositiveDimension(decoded.w) && isValidPositiveDimension(decoded.h)) {
    return { w: decoded.w, h: decoded.h }
  }
  return null
}

export function formatImageDimensions(
  width: number | null | undefined,
  height: number | null | undefined,
): string | null {
  if (isValidPositiveDimension(width) && isValidPositiveDimension(height)) {
    return `${width} × ${height}`
  }
  return null
}

export function parseAspectRatio(ratio: string | null | undefined): number | null {
  const match = ratio?.match(/^(\d+):(\d+)$/)
  if (!match) return null
  const w = Number(match[1])
  const h = Number(match[2])
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) return null
  return w / h
}

/**
 * Constrain square/portrait single-image canvas cards so caption, OpenAI size
 * warnings, and TaskRoll stay comfortably visible on desktop viewports.
 */
export function shouldClampSingleCanvas(
  width: number | null | undefined,
  height: number | null | undefined,
  fallbackAspectRatio?: string | null,
): boolean {
  if (isValidPositiveDimension(width) && isValidPositiveDimension(height)) {
    return width / height <= 1.15
  }
  const parsedRatio = parseAspectRatio(fallbackAspectRatio)
  return parsedRatio !== null && parsedRatio <= 1.15
}

export function mimeTypeToExtension(mimeType: string | null | undefined): string {
  const normalized = (mimeType || '').toLowerCase()
  if (normalized.includes('jpeg') || normalized.includes('jpg')) return 'jpg'
  if (normalized.includes('webp')) return 'webp'
  if (normalized.includes('gif')) return 'gif'
  return 'png'
}

export function triggerImageDownload(url: string, filename: string): void {
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
}
