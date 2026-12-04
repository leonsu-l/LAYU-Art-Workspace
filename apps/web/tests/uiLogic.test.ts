import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  computeMenuPlacement,
  findFirstEnabledIndex,
  findLastEnabledIndex,
  findNextEnabledIndex,
  findSelectedEnabledIndex,
  type SelectOptionItem,
} from '../src/components/ui/selectNavigation.ts'
import {
  formatImageDimensions,
  hasDistinctThumbnail,
  isAnimatedImageMime,
  mimeTypeToExtension,
  resolveAuthoritativeDimensions,
  resolveOriginalImageSrc,
  resolvePreviewImageSrc,
  shouldClampSingleCanvas,
} from '../src/utils/imageMedia.ts'
import { getOutputSizeWarning } from '../src/utils/outputImageSize.ts'
import {
  readStoredThemeMode,
  resolveTheme,
  saveThemeMode,
  THEME_STORAGE_KEY,
} from '../src/utils/theme.ts'

class MemoryStorage {
  private store = new Map<string, string>()
  getItem(key: string): string | null {
    return this.store.get(key) ?? null
  }
  setItem(key: string, value: string): void {
    this.store.set(key, value)
  }
}

test('theme preference defaults to system, persists valid choices, and respects manual overrides', () => {
  const storage = new MemoryStorage()

  assert.equal(readStoredThemeMode(storage), 'system')
  assert.equal(resolveTheme('system', true), 'dark')
  assert.equal(resolveTheme('system', false), 'light')

  saveThemeMode('light', storage)
  assert.equal(readStoredThemeMode(storage), 'light')
  assert.equal(resolveTheme('light', true), 'light')

  saveThemeMode('dark', storage)
  assert.equal(readStoredThemeMode(storage), 'dark')
  assert.equal(resolveTheme('dark', false), 'dark')

  storage.setItem(THEME_STORAGE_KEY, 'invalid-mode')
  assert.equal(readStoredThemeMode(storage), 'system')
})

test('select keyboard navigation skips disabled options and wraps cleanly', () => {
  const options: SelectOptionItem[] = [
    { value: 'a', label: 'A', disabled: true },
    { value: 'b', label: 'B' },
    { value: 'c', label: 'C', disabled: true },
    { value: 'd', label: 'D' },
  ]

  assert.equal(findFirstEnabledIndex(options), 1)
  assert.equal(findLastEnabledIndex(options), 3)
  assert.equal(findSelectedEnabledIndex(options, 'a'), 1)
  assert.equal(findSelectedEnabledIndex(options, 'd'), 3)
  assert.equal(findNextEnabledIndex(options, 1, 1), 3)
  assert.equal(findNextEnabledIndex(options, 3, 1), 1)
  assert.equal(findNextEnabledIndex(options, 1, -1), 3)

  const allDisabled: SelectOptionItem[] = [
    { value: 'x', label: 'X', disabled: true },
    { value: 'y', label: 'Y', disabled: true },
  ]
  assert.equal(findFirstEnabledIndex(allDisabled), -1)
  assert.equal(findNextEnabledIndex(allDisabled, 0, 1), -1)
})

test('select menu placement flips upward near bottom edge and clamps within narrow viewports', () => {
  const flipped = computeMenuPlacement(
    { top: 760, bottom: 806, left: 20, right: 240, width: 220, height: 46 },
    { width: 390, height: 844 },
    260,
  )
  assert.equal(flipped.placement, 'top')
  assert.ok(flipped.top >= 12 && flipped.top < 760)

  const clampedNarrow = computeMenuPlacement(
    { top: 100, bottom: 146, left: 240, right: 440, width: 200, height: 46 },
    { width: 320, height: 640 },
    220,
  )
  assert.equal(clampedNarrow.placement, 'bottom')
  assert.ok(clampedNarrow.left >= 12)
  assert.ok(clampedNarrow.left + clampedNarrow.minWidth <= 320 - 12)
})

test('thumbnail preview resolution, fallback, and animated GIF detection behave consistently', () => {
  const withThumb = {
    url: '/api/images/t1_i1.png',
    thumbnailUrl: '/api/images/t1_i1.thumb.webp',
    mimeType: 'image/png',
  }
  assert.equal(resolvePreviewImageSrc(withThumb), '/api/images/t1_i1.thumb.webp')
  assert.equal(resolveOriginalImageSrc(withThumb), '/api/images/t1_i1.png')
  assert.equal(hasDistinctThumbnail(withThumb.thumbnailUrl, withThumb.url), true)

  const legacyOrGif = {
    url: '/api/images/t2_i1.gif',
    thumbnailUrl: null,
    mimeType: 'image/gif',
  }
  assert.equal(resolvePreviewImageSrc(legacyOrGif), '/api/images/t2_i1.gif')
  assert.equal(resolveOriginalImageSrc(legacyOrGif), '/api/images/t2_i1.gif')
  assert.equal(hasDistinctThumbnail(legacyOrGif.thumbnailUrl, legacyOrGif.url), false)
  assert.equal(isAnimatedImageMime(legacyOrGif.mimeType), true)
  assert.equal(isAnimatedImageMime('image/png'), false)

  assert.equal(hasDistinctThumbnail('/api/images/same.webp', '/api/images/same.webp'), false)
  assert.equal(
    resolveOriginalImageSrc({ base64Data: 'AAAA', mimeType: 'image/webp' }),
    'data:image/webp;base64,AAAA',
  )
  assert.equal(mimeTypeToExtension('image/jpeg'), 'jpg')
  assert.equal(mimeTypeToExtension('image/webp'), 'webp')
  assert.equal(mimeTypeToExtension('image/gif'), 'gif')
  assert.equal(mimeTypeToExtension('image/png'), 'png')
})

test('authoritative original dimensions override decoded thumbnail size for caption and OpenAI size warnings', () => {
  // Backend reports original 1536x1024 while the displayed thumbnail decoded at 1280x853.
  const dims = resolveAuthoritativeDimensions(1536, 1024, { w: 1280, h: 853 })
  assert.deepEqual(dims, { w: 1536, h: 1024 })
  assert.equal(formatImageDimensions(dims?.w, dims?.h), '1536 × 1024')
  assert.equal(getOutputSizeWarning('1536x1024', '4:3', dims!.w, dims!.h), null)

  // Real mismatch in backend original dimensions still warns accurately without downloading original.
  const mismatched = resolveAuthoritativeDimensions(1024, 1024, { w: 1024, h: 1024 })
  const warning = getOutputSizeWarning('1536x1024', '4:3', mismatched!.w, mismatched!.h)
  assert.ok(warning && warning.includes('1536 × 1024') && warning.includes('1024 × 1024'))

  // Legacy images with null metadata fall back to decoded natural dimensions.
  const legacyDims = resolveAuthoritativeDimensions(null, null, { w: 1024, h: 1536 })
  assert.deepEqual(legacyDims, { w: 1024, h: 1536 })
  assert.equal(formatImageDimensions(null, null), null)

  // Single-canvas clamp constrains square/portrait artworks (ratio <= 1.15) and leaves landscape wide.
  assert.equal(shouldClampSingleCanvas(1024, 1024), true)
  assert.equal(shouldClampSingleCanvas(1024, 1536), true)
  assert.equal(shouldClampSingleCanvas(1536, 1024), false)
  assert.equal(shouldClampSingleCanvas(null, null, '1:1'), true)
  assert.equal(shouldClampSingleCanvas(null, null, '3:4'), true)
  assert.equal(shouldClampSingleCanvas(null, null, '16:9'), false)
})
