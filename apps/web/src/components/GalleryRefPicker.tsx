import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { ProviderType } from '@nanobanana/shared/types/generation'
import { loadGallery, type GalleryItem } from '../services/galleryService'
import { getStudioCache } from '../services/sessionScope'
import { RippleButton } from '../studio/Ripple'
import { SkeletonBlock } from '../studio/Skeleton'
import { isAnimatedImageMime, resolvePreviewImageSrc } from '../utils/imageMedia'
import {
  createGalleryDraftReference,
  formatReferenceLimit,
  isSupportedGalleryReferenceMime,
  type GalleryDraftReferenceImage,
  type ReferenceImageLimits,
} from '../utils/referenceImages'
import { formatBytes } from '../utils/retentionFormat'
import { Icon } from './Icon'
import styles from './Worktree.module.css'

type CachedGallery = { images: GalleryItem[]; retentionDays: number | null }

interface GalleryRefPickerProps {
  open: boolean
  overlayId?: string
  provider: ProviderType
  limits: ReferenceImageLimits
  existingGalleryIds: ReadonlySet<string>
  existingCount: number
  existingBytes: number
  onClose: () => void
  onConfirm: (selected: GalleryDraftReferenceImage[]) => void
}

export function GalleryRefPicker({
  open,
  overlayId = 'studio-overlay-root',
  provider,
  limits,
  existingGalleryIds,
  existingCount,
  existingBytes,
  onClose,
  onConfirm,
}: GalleryRefPickerProps) {
  const [cache] = useState(getStudioCache)
  const [items, setItems] = useState<GalleryItem[]>(
    () => cache.get<CachedGallery>('galleryWithPolicy')?.images ?? [],
  )
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [nowMs, setNowMs] = useState(() => Date.now())
  const controllerRef = useRef<AbortController | null>(null)

  const refreshGallery = useCallback(async () => {
    controllerRef.current?.abort()
    const controller = new AbortController()
    controllerRef.current = controller
    setLoading(true)
    setError(null)
    try {
      const cached = cache.get<CachedGallery>('galleryWithPolicy')
      const snapshot = await loadGallery(cached, controller.signal)
      if (controller.signal.aborted) return
      setNowMs(Date.now())
      if (!snapshot.serverError && snapshot.hasRetentionPolicy) {
        cache.set('galleryWithPolicy', {
          images: snapshot.images,
          retentionDays: snapshot.retentionDays,
        })
        setItems(snapshot.images)
      } else if (snapshot.serverError) {
        setError(snapshot.serverError)
        if (snapshot.images.length) setItems(snapshot.images)
      }
    } finally {
      if (controllerRef.current === controller && !controller.signal.aborted) {
        controllerRef.current = null
        setLoading(false)
      }
    }
  }, [cache])

  useEffect(() => {
    if (!open) return
    const cached = cache.get<CachedGallery>('galleryWithPolicy')
    if (cached?.images) {
      setItems(cached.images)
    }
    void refreshGallery()
    return () => {
      controllerRef.current?.abort()
      controllerRef.current = null
    }
  }, [cache, open, refreshGallery])

  const handleClose = useCallback(() => {
    setQuery('')
    setSelectedIds([])
    onClose()
  }, [onClose])

  useEffect(() => {
    if (!open) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        handleClose()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [handleClose, open])

  const filteredItems = useMemo(() => {
    const trimmed = query.trim().toLowerCase()
    if (!trimmed) return items
    return items.filter(
      (item) =>
        item.prompt.toLowerCase().includes(trimmed) ||
        item.model.toLowerCase().includes(trimmed) ||
        item.id.toLowerCase().includes(trimmed),
    )
  }, [items, query])

  const selectedItems = useMemo(() => {
    const byId = new Map(items.map((item) => [item.id, item]))
    return selectedIds
      .map((id) => byId.get(id))
      .filter((item): item is GalleryItem => Boolean(item))
  }, [items, selectedIds])

  const selectedBytes = selectedItems.reduce((sum, item) => sum + item.bytes, 0)
  const combinedCount = existingCount + selectedItems.length
  const combinedBytes = existingBytes + selectedBytes
  const countRatio = Math.min(1, combinedCount / Math.max(1, limits.maxImages))
  const byteRatio = Math.min(1, combinedBytes / Math.max(1, limits.maxTotalBytes))
  const maxRatio = Math.max(countRatio, byteRatio)
  const isOverBudget =
    combinedCount > limits.maxImages || combinedBytes > limits.maxTotalBytes
  const providerLabel = provider === 'openai-compatible' ? 'OpenAI 协议' : 'Gemini 协议'

  function isItemExpired(item: GalleryItem): boolean {
    if (!item.expiresAt) return false
    const parsed = Date.parse(item.expiresAt)
    return Number.isFinite(parsed) && parsed <= nowMs
  }

  function handleToggle(item: GalleryItem) {
    if (!isSupportedGalleryReferenceMime(item.mimeType)) return
    if (existingGalleryIds.has(item.id) || isItemExpired(item)) return

    setSelectedIds((prev) => {
      if (prev.includes(item.id)) {
        return prev.filter((id) => id !== item.id)
      }
      const nextCount = existingCount + prev.length + 1
      const nextBytes = existingBytes + selectedBytes + item.bytes
      if (
        nextCount > limits.maxImages ||
        nextBytes > limits.maxTotalBytes ||
        item.bytes > limits.maxImageBytes
      ) {
        return prev
      }
      return [...prev, item.id]
    })
  }

  function handleConfirm() {
    if (!selectedItems.length || isOverBudget) return
    const drafts = selectedItems.map((item) =>
      createGalleryDraftReference({
        galleryImageId: item.id,
        taskId: item.taskId,
        treeId: item.treeId,
        name: item.prompt.trim().slice(0, 26) || item.model || item.id,
        mimeType: item.mimeType,
        bytes: item.bytes,
        previewUrl: resolvePreviewImageSrc(item) ?? item.url,
        originalUrl: item.url,
        width: item.width ?? null,
        height: item.height ?? null,
      }),
    )
    setQuery('')
    setSelectedIds([])
    onConfirm(drafts)
  }

  if (!open || typeof document === 'undefined') return null

  const overlayRoot = document.getElementById(overlayId) ?? document.body

  return createPortal(
    <div
      className={styles.sheetScrim}
      role="dialog"
      aria-modal="true"
      aria-label="从云端图库添加参考图"
      data-no-swipe="true"
      onClick={(e) => {
        if (e.target === e.currentTarget) handleClose()
      }}
    >
      <div className={styles.pickerDialog}>
        <header className={styles.pickerHeader}>
          <div className={styles.pickerTitleBlock}>
            <h2>从图库添加参考图</h2>
            <span>
              支持多选混排 · 按顺序首张站内图将作为主分支父节点（{providerLabel}上限{' '}
              {limits.maxImages} 张 / {formatReferenceLimit(limits.maxTotalBytes)}）
            </span>
          </div>
          <RippleButton
            type="button"
            className={styles.pickerCloseBtn}
            aria-label="关闭图库选择器"
            onClick={handleClose}
          >
            <Icon name="close" size={16} />
          </RippleButton>
        </header>

        <div className={styles.pickerControls}>
          <div className={styles.pickerSearchWrap}>
            <Icon name="search" size={15} className={styles.pickerSearchIcon} />
            <input
              type="search"
              className={styles.pickerSearchInput}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="按提示词、模型或 ID 筛选图库作品…"
              aria-label="筛选图库参考图"
            />
          </div>

          <div className={styles.pickerBudgetWrap}>
            <div className={styles.pickerBudgetText}>
              <span>
                数量 {combinedCount} / {limits.maxImages} 张
              </span>
              <span>
                体积 {formatBytes(combinedBytes)} / {formatReferenceLimit(limits.maxTotalBytes)}
              </span>
            </div>
            <div className={styles.refBudgetBarTrack}>
              <div
                className={`${styles.refBudgetBarFill} ${
                  isOverBudget
                    ? styles.refBudgetBarOver
                    : maxRatio >= 0.8
                      ? styles.refBudgetBarWarn
                      : ''
                }`}
                style={{ width: `${Math.round(maxRatio * 100)}%` }}
              />
            </div>
          </div>
        </div>

        <div className={styles.pickerGridWrap}>
          {loading && items.length === 0 ? (
            <div className={styles.pickerGrid} role="status" aria-busy="true" aria-label="正在加载图库作品">
              {Array.from({ length: 6 }, (_, i) => (
                <div key={i} className={styles.pickerCard} aria-hidden="true">
                  <SkeletonBlock variant="media" aspectRatio="4 / 3" radius={0} staggerIndex={i} />
                  <div className={styles.pickerCardInfo}>
                    <SkeletonBlock variant="text" width="84%" height={12} staggerIndex={i} />
                    <SkeletonBlock variant="text" width="52%" height={10} staggerIndex={i + 1} />
                  </div>
                </div>
              ))}
            </div>
          ) : error && items.length === 0 ? (
            <div className={styles.pickerEmptyState} role="alert">
              <p>图库加载失败：{error}</p>
              <RippleButton
                type="button"
                className={styles.stageActionPill}
                onClick={() => void refreshGallery()}
              >
                <Icon name="loader" size={13} />
                <span>重新加载</span>
              </RippleButton>
            </div>
          ) : filteredItems.length === 0 ? (
            <div className={styles.pickerEmptyState}>
              <p>
                {items.length === 0
                  ? '图库中还没有作品，先生成一张图片即可在这里选取。'
                  : '没有找到匹配的图库作品，请更换关键词。'}
              </p>
            </div>
          ) : (
            <div className={styles.pickerGrid}>
              {filteredItems.map((item) => {
                const isGif = isAnimatedImageMime(item.mimeType)
                const isUnsupported = !isSupportedGalleryReferenceMime(item.mimeType)
                const isExpired = isItemExpired(item)
                const alreadyAdded = existingGalleryIds.has(item.id)
                const orderIdx = selectedIds.indexOf(item.id)
                const isSelected = orderIdx >= 0
                const wouldExceed =
                  !isSelected &&
                  (combinedCount + 1 > limits.maxImages ||
                    combinedBytes + item.bytes > limits.maxTotalBytes ||
                    item.bytes > limits.maxImageBytes)
                const disabled = isUnsupported || isExpired || alreadyAdded || wouldExceed
                const previewSrc = resolvePreviewImageSrc(item) ?? item.url

                return (
                  <RippleButton
                    key={item.key}
                    type="button"
                    disabled={disabled}
                    aria-pressed={isSelected}
                    className={`${styles.pickerCard} ${isSelected ? styles.pickerCardSelected : ''} ${
                      disabled ? styles.pickerCardDisabled : ''
                    }`}
                    title={
                      isGif
                        ? 'GIF 动图暂不支持作为参考图'
                        : isUnsupported
                          ? '该图片格式暂不支持作为参考图'
                          : isExpired
                            ? '该图片已过期'
                            : alreadyAdded
                              ? '该作品已在参考图列表中'
                              : wouldExceed
                                ? `超出当前协议参考图配额（上限 ${limits.maxImages} 张 / 单张 ${formatReferenceLimit(limits.maxImageBytes)} / 合计 ${formatReferenceLimit(limits.maxTotalBytes)}）`
                                : item.prompt
                    }
                    onClick={() => handleToggle(item)}
                  >
                    <div className={styles.pickerCardMedia}>
                      <img src={previewSrc} alt={item.prompt || item.model} loading="lazy" decoding="async" />
                      {isSelected ? (
                        <span className={styles.pickerOrderBadge} aria-label={`已选第 ${orderIdx + 1} 张`}>
                          {orderIdx + 1}
                        </span>
                      ) : null}
                      {isGif ? (
                        <div className={styles.pickerGifDisabledMask}>
                          <span className={styles.pickerGifDisabledPill}>GIF 暂不支持作参考图</span>
                        </div>
                      ) : isUnsupported ? (
                        <div className={styles.pickerGifDisabledMask}>
                          <span className={styles.pickerGifDisabledPill}>格式暂不支持</span>
                        </div>
                      ) : isExpired ? (
                        <div className={styles.pickerGifDisabledMask}>
                          <span className={styles.pickerGifDisabledPill}>已过期</span>
                        </div>
                      ) : alreadyAdded ? (
                        <div className={styles.pickerGifDisabledMask}>
                          <span className={styles.pickerGifDisabledPill}>已在参考列表中</span>
                        </div>
                      ) : null}
                    </div>
                    <div className={styles.pickerCardInfo}>
                      <span className={styles.pickerCardPrompt}>{item.prompt || item.model}</span>
                      <span className={styles.pickerCardMeta}>
                        {item.width && item.height ? `${item.width}×${item.height}` : '原图'} ·{' '}
                        {formatBytes(item.bytes)}
                      </span>
                    </div>
                  </RippleButton>
                )
              })}
            </div>
          )}
        </div>

        <footer className={styles.pickerFooter}>
          <span className={styles.pickerFooterSummary}>
            {selectedItems.length > 0
              ? `本次新选 ${selectedItems.length} 张（+${formatBytes(selectedBytes)}）· 确认后按序号追加`
              : `可再添加最多 ${Math.max(0, limits.maxImages - existingCount)} 张图库作品`}
          </span>
          <div className={styles.pickerFooterActions}>
            <RippleButton type="button" className={styles.pickerCancelBtn} onClick={handleClose}>
              取消
            </RippleButton>
            <RippleButton
              type="button"
              className={styles.pickerConfirmBtn}
              disabled={selectedItems.length === 0 || isOverBudget}
              onClick={handleConfirm}
            >
              添加所选 ({selectedItems.length})
            </RippleButton>
          </div>
        </footer>
      </div>
    </div>,
    overlayRoot,
  )
}
