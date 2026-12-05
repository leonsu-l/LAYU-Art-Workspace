import type {
  GenerationTask,
  ReferenceImage,
  ReferenceImageInput,
  WorktreeResponse,
} from '@nanobanana/shared/types/generation'
import { createAppError } from '@nanobanana/shared/utils/errors'
import {
  detectReferenceMime,
  formatReferenceLimit,
  getReferenceImageLimitError,
  parseReferenceImages,
  referenceImageBytes,
} from '@nanobanana/shared/utils/referenceImages'
import type { ReferenceImageLimits } from '@nanobanana/shared/utils/referenceImages'
import { userStorageKey } from '../services/sessionScope.ts'
import { resolveOriginalImageSrc, resolvePreviewImageSrc } from './imageMedia.ts'
import { isWorktreeInFlightHold } from './worktree.ts'

export * from '@nanobanana/shared/utils/referenceImages'

export const AUTO_USE_PREVIOUS_STORAGE_KEY = 'nanobanana.auto-use-previous'

export interface UploadDraftReferenceImage {
  kind: 'upload'
  key: string
  name: string
  mimeType: ReferenceImage['mimeType']
  base64Data: string
  bytes: number
}

export interface GalleryDraftReferenceImage {
  kind: 'gallery'
  key: string
  galleryImageId: string
  taskId: string
  treeId: string
  name: string
  mimeType: string
  bytes: number
  previewUrl: string
  originalUrl: string
  width: number | null
  height: number | null
  frameIndex?: number
  isAutoPrevious?: boolean
}

export type DraftReferenceImage = UploadDraftReferenceImage | GalleryDraftReferenceImage

export type DraftReferenceRole = 'primary-parent' | 'extra-gallery' | 'local-upload'

export interface AnnotatedDraftReference {
  item: DraftReferenceImage
  role: DraftReferenceRole
}

interface StorageLike {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

function invalid(message: string): never {
  throw createAppError('VALIDATION', message, false, 400)
}

export function isSupportedGalleryReferenceMime(mimeType: string | null | undefined): boolean {
  if (!mimeType) return false
  const normalized = mimeType.trim().toLowerCase()
  return normalized === 'image/png' || normalized === 'image/jpeg' || normalized === 'image/webp'
}

export function draftReferenceImageBytes(image: DraftReferenceImage): number {
  if (image.kind === 'upload') {
    return image.bytes > 0 ? image.bytes : referenceImageBytes(image)
  }
  return Number.isFinite(image.bytes) && image.bytes > 0 ? image.bytes : 0
}

export function getDraftReferenceLimitError(
  drafts: readonly DraftReferenceImage[],
  limits: ReferenceImageLimits,
): string | null {
  if (drafts.length === 0) return null
  for (const item of drafts) {
    if (item.kind === 'gallery' && !isSupportedGalleryReferenceMime(item.mimeType)) {
      return 'GIF 或非 PNG/JPEG/WebP 图片暂不支持作为参考图，请先移除。'
    }
  }
  const sizes = drafts.map((item) => draftReferenceImageBytes(item))
  return getReferenceImageLimitError(sizes, limits)
}

export function createUploadDraftReference(
  image: ReferenceImage,
  key = `upload:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`,
): UploadDraftReferenceImage {
  return {
    kind: 'upload',
    key,
    name: image.name,
    mimeType: image.mimeType,
    base64Data: image.base64Data,
    bytes: Math.max(1, Math.round(referenceImageBytes(image))),
  }
}

export function createGalleryDraftReference(params: {
  galleryImageId: string
  taskId: string
  treeId: string
  name: string
  mimeType: string
  bytes: number
  previewUrl: string
  originalUrl: string
  width?: number | null
  height?: number | null
  frameIndex?: number
  isAutoPrevious?: boolean
  key?: string
}): GalleryDraftReferenceImage {
  return {
    kind: 'gallery',
    key: params.key ?? `gallery:${params.galleryImageId}`,
    galleryImageId: params.galleryImageId,
    taskId: params.taskId,
    treeId: params.treeId,
    name: params.name,
    mimeType: params.mimeType,
    bytes: params.bytes,
    previewUrl: params.previewUrl,
    originalUrl: params.originalUrl,
    width: params.width ?? null,
    height: params.height ?? null,
    frameIndex: params.frameIndex,
    isAutoPrevious: params.isAutoPrevious,
  }
}

export function annotateDraftReferences(
  drafts: readonly DraftReferenceImage[],
): AnnotatedDraftReference[] {
  let seenGallery = false
  return drafts.map((item) => {
    if (item.kind === 'gallery') {
      if (!seenGallery) {
        seenGallery = true
        return { item, role: 'primary-parent' }
      }
      return { item, role: 'extra-gallery' }
    }
    return { item, role: 'local-upload' }
  })
}

export function serializeReferenceInputsUnchecked(
  drafts: readonly DraftReferenceImage[],
): ReferenceImageInput[] {
  return drafts.map((item): ReferenceImageInput => {
    if (item.kind === 'gallery') {
      return { galleryImageId: item.galleryImageId.trim() }
    }
    return {
      name: item.name.trim(),
      mimeType: item.mimeType,
      base64Data: item.base64Data,
    }
  })
}

export function serializeReferenceInputs(
  drafts: readonly DraftReferenceImage[],
  limits: ReferenceImageLimits,
): ReferenceImageInput[] {
  if (drafts.length === 0) return []
  const limitError = getDraftReferenceLimitError(drafts, limits)
  if (limitError) invalid(limitError)

  let totalBytes = 0
  return drafts.map((item, index): ReferenceImageInput => {
    if (item.kind === 'gallery') {
      const id = item.galleryImageId.trim()
      if (!id) invalid(`参考图 ${index + 1} 缺少图库图片 ID。`)
      if (!isSupportedGalleryReferenceMime(item.mimeType)) {
        invalid(`参考图 ${index + 1}（${item.mimeType}）不支持作为参考图。`)
      }
      const bytes = draftReferenceImageBytes(item)
      if (!Number.isFinite(bytes) || bytes <= 0 || bytes > limits.maxImageBytes) {
        invalid(`参考图 ${index + 1} 大小异常或超过单张 ${formatReferenceLimit(limits.maxImageBytes)} 限制。`)
      }
      totalBytes += bytes
      if (totalBytes > limits.maxTotalBytes) {
        invalid(`参考图总大小不能超过 ${formatReferenceLimit(limits.maxTotalBytes)}。`)
      }
      return { galleryImageId: id }
    }

    const [validated] = parseReferenceImages(
      [{ name: item.name, mimeType: item.mimeType, base64Data: item.base64Data }],
      limits,
    )
    const bytes = referenceImageBytes(validated)
    totalBytes += bytes
    if (totalBytes > limits.maxTotalBytes) {
      invalid(`参考图总大小不能超过 ${formatReferenceLimit(limits.maxTotalBytes)}。`)
    }
    return validated
  })
}

export function readAutoUsePreviousPreference(storage?: StorageLike): boolean {
  try {
    const store = storage ?? (typeof localStorage !== 'undefined' ? localStorage : undefined)
    if (!store) return false
    return store.getItem(userStorageKey(AUTO_USE_PREVIOUS_STORAGE_KEY)) === 'true'
  } catch {
    return false
  }
}

export function writeAutoUsePreviousPreference(enabled: boolean, storage?: StorageLike): void {
  try {
    const store = storage ?? (typeof localStorage !== 'undefined' ? localStorage : undefined)
    if (!store) return
    store.setItem(userStorageKey(AUTO_USE_PREVIOUS_STORAGE_KEY), enabled ? 'true' : 'false')
  } catch {
    // Ignore storage failures so preference toggle stays non-blocking.
  }
}

export function clearAutoUsePreviousPreference(storage?: StorageLike): void {
  try {
    const store = storage ?? (typeof localStorage !== 'undefined' ? localStorage : undefined)
    if (!store) return
    store.removeItem(userStorageKey(AUTO_USE_PREVIOUS_STORAGE_KEY))
  } catch {
    // Ignore storage cleanup failures.
  }
}

export interface AutoPreviousCandidate {
  anchorKey: string
  draft: GalleryDraftReferenceImage
}

export function buildAutoPreviousReference(params: {
  task: GenerationTask | null
  frameIndex: number
  worktree: WorktreeResponse | null
  nowMs?: number
}): AutoPreviousCandidate | null {
  const { task, frameIndex, worktree, nowMs = Date.now() } = params
  if (!task || task.status !== 'succeeded' || !task.treeId) return null
  const images = task.result?.images ?? []
  if (images.length === 0) return null

  const activeTreeMatches = worktree && worktree.treeId === task.treeId ? worktree : null
  if (activeTreeMatches && isWorktreeInFlightHold(activeTreeMatches, nowMs)) {
    return null
  }
  if (activeTreeMatches?.retentionState === 'finite' && activeTreeMatches.expiresAt) {
    const treeExpiry = Date.parse(activeTreeMatches.expiresAt)
    if (Number.isFinite(treeExpiry) && treeExpiry <= nowMs) {
      return null
    }
  }

  const clampedIndex = Math.max(0, Math.min(frameIndex, images.length - 1))
  const image = images[clampedIndex]
  if (!image || !image.id) return null
  if (!isSupportedGalleryReferenceMime(image.mimeType)) return null

  if (image.expiresAt) {
    const imgExpiry = Date.parse(image.expiresAt)
    if (Number.isFinite(imgExpiry) && imgExpiry <= nowMs) {
      return null
    }
  }

  const originalUrl = resolveOriginalImageSrc(image)
  const previewUrl = resolvePreviewImageSrc(image) ?? originalUrl
  if (!originalUrl || !previewUrl) return null

  const frameTag = `FRAME ${String(clampedIndex + 1).padStart(2, '0')}`
  const anchorKey = `${task.id}:${image.id}`
  const snippet = task.prompt.trim().slice(0, 24) || task.model || '上一次生成图片'

  return {
    anchorKey,
    draft: createGalleryDraftReference({
      key: `auto:${anchorKey}`,
      galleryImageId: image.id,
      taskId: task.id,
      treeId: task.treeId,
      name: `${frameTag} · ${snippet}`,
      mimeType: image.mimeType,
      bytes: typeof image.bytes === 'number' && image.bytes > 0 ? image.bytes : 1,
      previewUrl,
      originalUrl,
      width: image.width ?? null,
      height: image.height ?? null,
      frameIndex: clampedIndex,
      isAutoPrevious: true,
    }),
  }
}

export function composeOrderedDraftReferences(params: {
  manualRefs: readonly DraftReferenceImage[]
  autoUsePrevious: boolean
  autoCandidate: AutoPreviousCandidate | null
  autoRemovedAnchorKey: string | null
  autoInsertIndex: number
}): {
  orderedRefs: DraftReferenceImage[]
  wasAutoManuallyRemoved: boolean
  isAutoAttached: boolean
  effectiveAutoIndex: number
} {
  const { manualRefs, autoUsePrevious, autoCandidate, autoRemovedAnchorKey, autoInsertIndex } = params
  const wasAutoManuallyRemoved =
    autoUsePrevious &&
    autoCandidate !== null &&
    autoRemovedAnchorKey === autoCandidate.anchorKey

  const alreadyManual =
    autoCandidate !== null &&
    manualRefs.some(
      (ref) => ref.kind === 'gallery' && ref.galleryImageId === autoCandidate.draft.galleryImageId,
    )

  const isAutoAttached =
    autoUsePrevious &&
    autoCandidate !== null &&
    !wasAutoManuallyRemoved &&
    !alreadyManual

  if (!isAutoAttached || !autoCandidate) {
    return {
      orderedRefs: [...manualRefs],
      wasAutoManuallyRemoved,
      isAutoAttached: false,
      effectiveAutoIndex: -1,
    }
  }

  const effectiveAutoIndex = Math.max(0, Math.min(autoInsertIndex, manualRefs.length))
  return {
    orderedRefs: [
      ...manualRefs.slice(0, effectiveAutoIndex),
      autoCandidate.draft,
      ...manualRefs.slice(effectiveAutoIndex),
    ],
    wasAutoManuallyRemoved: false,
    isAutoAttached: true,
    effectiveAutoIndex,
  }
}

export function reorderDraftReferences(params: {
  manualRefs: readonly DraftReferenceImage[]
  isAutoAttached: boolean
  effectiveAutoIndex: number
  index: number
  delta: -1 | 1
}): { manualRefs: DraftReferenceImage[]; autoInsertIndex: number } {
  const { manualRefs, isAutoAttached, effectiveAutoIndex, index, delta } = params
  const totalLength = manualRefs.length + (isAutoAttached ? 1 : 0)
  const targetIndex = index + delta
  if (targetIndex < 0 || targetIndex >= totalLength) {
    return {
      manualRefs: [...manualRefs],
      autoInsertIndex: Math.max(0, effectiveAutoIndex),
    }
  }

  if (isAutoAttached) {
    if (index === effectiveAutoIndex) {
      return { manualRefs: [...manualRefs], autoInsertIndex: targetIndex }
    }
    if (targetIndex === effectiveAutoIndex) {
      return { manualRefs: [...manualRefs], autoInsertIndex: index }
    }
    const mIdxA = index > effectiveAutoIndex ? index - 1 : index
    const mIdxB = targetIndex > effectiveAutoIndex ? targetIndex - 1 : targetIndex
    const next = [...manualRefs]
    const [moved] = next.splice(mIdxA, 1)
    next.splice(mIdxB, 0, moved)
    return { manualRefs: next, autoInsertIndex: effectiveAutoIndex }
  }

  const next = [...manualRefs]
  const [moved] = next.splice(index, 1)
  next.splice(targetIndex, 0, moved)
  return { manualRefs: next, autoInsertIndex: Math.max(0, effectiveAutoIndex) }
}

export function getDroppedReferenceFiles(transfer: Pick<DataTransfer, 'files' | 'items'>): File[] {
  const items = Array.from(transfer.items)
  if (items.some((item) => item.kind === 'file' && item.webkitGetAsEntry?.()?.isDirectory)) {
    invalid('不支持上传文件夹，请拖入具体的图片文件。')
  }
  const files = Array.from(transfer.files)
  if (!files.length) invalid('请拖入本地图片文件，不支持网页链接或文件夹。')
  return files
}

export async function readReferenceImage(file: File, limits: ReferenceImageLimits): Promise<ReferenceImage> {
  const error = getReferenceImageLimitError([file.size], limits)
  if (error) invalid(`${file.name}：${error}`)
  const mimeType = detectReferenceMime(new Uint8Array(await file.slice(0, 12).arrayBuffer()))
  if (!mimeType || (file.type && file.type !== mimeType)) invalid(`${file.name} 不是有效的 PNG、JPEG 或 WebP 图片。`)
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(createAppError('VALIDATION', `无法读取 ${file.name}。`, false))
    reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('无法读取图片。'))
    reader.readAsDataURL(file)
  })
  const image: ReferenceImage = { name: file.name.slice(0, 255), mimeType, base64Data: dataUrl.slice(dataUrl.indexOf(',') + 1) }
  const preview = new Image()
  preview.src = `data:${mimeType};base64,${image.base64Data}`
  try { await preview.decode() } catch { invalid(`${file.name} 无法解码，请重新导出图片。`) }
  return image
}

export async function readUploadDraftReference(
  file: File,
  limits: ReferenceImageLimits,
): Promise<UploadDraftReferenceImage> {
  const image = await readReferenceImage(file, limits)
  return createUploadDraftReference(image)
}
