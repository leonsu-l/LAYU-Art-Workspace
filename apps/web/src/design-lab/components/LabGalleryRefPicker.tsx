import { useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import type { ProviderType } from '@nanobanana/shared/types/generation'
import { Icon } from '../../components/Icon'
import { RippleButton } from '../../studio/Ripple'
import { PROVIDER_REF_LIMITS, type MockGalleryItem } from '../mockData'
import { formatBytes } from '../utils/retentionFormat'
import { Phase2Icon } from './LabPhase2Icons'
import styles from './LabPhase2.module.css'

interface LabGalleryRefPickerProps {
  open: boolean
  isMobile: boolean
  overlayId: string
  provider: ProviderType
  items: MockGalleryItem[]
  existingGalleryIds: Set<string>
  existingCount: number
  existingBytes: number
  onClose: () => void
  onConfirm: (selected: MockGalleryItem[]) => void
}

export function LabGalleryRefPicker({
  open,
  isMobile,
  overlayId,
  provider,
  items,
  existingGalleryIds,
  existingCount,
  existingBytes,
  onClose,
  onConfirm,
}: LabGalleryRefPickerProps) {
  const [query, setQuery] = useState('')
  const [selectedIds, setSelectedIds] = useState<string[]>([])

  const limits = PROVIDER_REF_LIMITS[provider]

  useEffect(() => {
    if (!open) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        onClose()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, onClose])

  const filteredItems = useMemo(() => {
    const trimmed = query.trim().toLowerCase()
    if (!trimmed) return items
    return items.filter(
      (item) =>
        item.prompt.toLowerCase().includes(trimmed) ||
        item.model.toLowerCase().includes(trimmed) ||
        item.key.toLowerCase().includes(trimmed),
    )
  }, [items, query])

  const selectedItems = useMemo(() => {
    const byKey = new Map(items.map((item) => [item.key, item]))
    return selectedIds
      .map((id) => byKey.get(id))
      .filter((item): item is MockGalleryItem => Boolean(item))
  }, [items, selectedIds])

  const selectedBytes = selectedItems.reduce((sum, item) => sum + item.bytes, 0)
  const combinedCount = existingCount + selectedItems.length
  const combinedBytes = existingBytes + selectedBytes
  const countRatio = Math.min(1, combinedCount / limits.maxCount)
  const byteRatio = Math.min(1, combinedBytes / limits.maxTotalBytes)
  const maxRatio = Math.max(countRatio, byteRatio)
  const isOverBudget = combinedCount > limits.maxCount || combinedBytes > limits.maxTotalBytes

  function handleToggle(item: MockGalleryItem) {
    if (item.mimeType === 'image/gif') return
    if (existingGalleryIds.has(item.key)) return

    setSelectedIds((prev) => {
      if (prev.includes(item.key)) {
        return prev.filter((id) => id !== item.key)
      }
      const nextCount = existingCount + prev.length + 1
      const nextBytes = existingBytes + selectedBytes + item.bytes
      if (nextCount > limits.maxCount || nextBytes > limits.maxTotalBytes) {
        return prev
      }
      return [...prev, item.key]
    })
  }

  function handleClose() {
    setQuery('')
    setSelectedIds([])
    onClose()
  }

  function handleConfirm() {
    if (!selectedItems.length || isOverBudget) return
    const result = [...selectedItems]
    setQuery('')
    setSelectedIds([])
    onConfirm(result)
  }

  if (!open || typeof document === 'undefined') return null

  const overlayRoot = document.getElementById(overlayId) ?? document.body

  return createPortal(
    <div
      className={`${styles.sheetScrim} ${isMobile ? styles.sheetScrimMobile : ''}`}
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
              支持多选混排 · 按顺序首张站内图将作为主分支父节点（{limits.label}上限 {limits.maxCount} 张 / {formatBytes(limits.maxTotalBytes)}）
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
            <Phase2Icon name="search" size={15} className={styles.pickerSearchIcon} />
            <input
              type="search"
              className={styles.pickerSearchInput}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="按提示词或模型筛选图库作品…"
              aria-label="筛选图库参考图"
            />
          </div>

          <div className={styles.pickerBudgetWrap}>
            <div className={styles.pickerBudgetText}>
              <span>
                数量 {combinedCount} / {limits.maxCount} 张
              </span>
              <span>
                体积 {formatBytes(combinedBytes)} / {formatBytes(limits.maxTotalBytes)}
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
          {filteredItems.length === 0 ? (
            <p className={styles.pickerFooterSummary} style={{ textAlign: 'center', padding: '28px 0' }}>
              没有找到匹配的图库作品，请更换关键词。
            </p>
          ) : (
            <div className={styles.pickerGrid}>
              {filteredItems.map((item) => {
                const isGif = item.mimeType === 'image/gif'
                const alreadyAdded = existingGalleryIds.has(item.key)
                const orderIdx = selectedIds.indexOf(item.key)
                const isSelected = orderIdx >= 0
                const wouldExceed =
                  !isSelected &&
                  (combinedCount + 1 > limits.maxCount ||
                    combinedBytes + item.bytes > limits.maxTotalBytes ||
                    item.bytes > limits.maxSingleBytes)
                const disabled = isGif || alreadyAdded || wouldExceed
                const previewSrc = item.thumbnailUrl ?? item.url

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
                        : alreadyAdded
                          ? '该作品已在参考图列表中'
                          : wouldExceed
                            ? `超出当前协议参考图配额（上限 ${limits.maxCount} 张 / ${formatBytes(limits.maxTotalBytes)}）`
                            : item.prompt
                    }
                    onClick={() => handleToggle(item)}
                  >
                    <div className={styles.pickerCardMedia}>
                      <img src={previewSrc} alt={item.prompt} loading="eager" decoding="async" />
                      {isSelected ? (
                        <span className={styles.pickerOrderBadge} aria-label={`已选第 ${orderIdx + 1} 张`}>
                          {orderIdx + 1}
                        </span>
                      ) : null}
                      {isGif ? (
                        <div className={styles.pickerGifDisabledMask}>
                          <span className={styles.pickerGifDisabledPill}>GIF 暂不支持作参考图</span>
                        </div>
                      ) : alreadyAdded ? (
                        <div className={styles.pickerGifDisabledMask}>
                          <span className={styles.pickerGifDisabledPill}>已在参考列表中</span>
                        </div>
                      ) : null}
                    </div>
                    <div className={styles.pickerCardInfo}>
                      <span className={styles.pickerCardPrompt}>{item.prompt}</span>
                      <span className={styles.pickerCardMeta}>
                        {item.width && item.height ? `${item.width}×${item.height}` : '存量原图'} ·{' '}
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
              : `可再添加最多 ${Math.max(0, limits.maxCount - existingCount)} 张图库作品`}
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
