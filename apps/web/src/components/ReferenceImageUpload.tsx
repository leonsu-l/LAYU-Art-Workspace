import { lazy, Suspense, useEffect, useId, useMemo, useRef, useState } from 'react'
import type { DragEvent } from 'react'
import type { ProviderType } from '@nanobanana/shared/types/generation'
import { isAppError } from '@nanobanana/shared/utils/errors'
import { RippleButton } from '../studio/Ripple'
import {
  annotateDraftReferences,
  draftReferenceImageBytes,
  formatReferenceLimit,
  getDroppedReferenceFiles,
  getReferenceImageLimitError,
  readUploadDraftReference,
  REFERENCE_IMAGE_ACCEPT,
  type DraftReferenceImage,
  type GalleryDraftReferenceImage,
  type ReferenceImageLimits,
  type UploadDraftReferenceImage,
} from '../utils/referenceImages'
import { formatBytes } from '../utils/retentionFormat'
import { Icon } from './Icon'
import wbStyles from '../studio/Workbench.module.css'
import wtStyles from './Worktree.module.css'

const GalleryRefPicker = lazy(() =>
  import('./GalleryRefPicker').then((mod) => ({ default: mod.GalleryRefPicker })),
)

interface ReferenceImageUploadProps {
  provider: ProviderType
  orderedRefs: DraftReferenceImage[]
  limits: ReferenceImageLimits
  selectionError: string | null
  disabled: boolean
  autoUsePrevious: boolean
  wasAutoManuallyRemoved: boolean
  onToggleAutoUsePrevious: (next: boolean) => void
  onRestoreAutoPrevious: () => void
  onAddUploads: (uploads: UploadDraftReferenceImage[]) => void
  onAddGalleryRefs: (refs: GalleryDraftReferenceImage[]) => void
  onRemoveRef: (item: DraftReferenceImage) => void
  onMoveRef: (index: number, delta: -1 | 1) => void
  onLoadingChange: (loading: boolean) => void
}

export function ReferenceImageUpload({
  provider,
  orderedRefs,
  limits,
  selectionError,
  disabled,
  autoUsePrevious,
  wasAutoManuallyRemoved,
  onToggleAutoUsePrevious,
  onRestoreAutoPrevious,
  onAddUploads,
  onAddGalleryRefs,
  onRemoveRef,
  onMoveRef,
  onLoadingChange,
}: ReferenceImageUploadProps) {
  const id = useId()
  const input = useRef<HTMLInputElement>(null)
  const busy = useRef(false)
  const mounted = useRef(false)
  const currentLimits = useRef(limits)
  const dragDepth = useRef(0)
  const [dragging, setDragging] = useState(false)
  const [loading, setLoading] = useState(false)
  const [pickerOpen, setPickerOpen] = useState(false)
  const [error, setError] = useState<{ message: string; limits: ReferenceImageLimits } | null>(null)

  const blocked = disabled || loading
  const totalBytes = orderedRefs.reduce((sum, image) => sum + draftReferenceImageBytes(image), 0)
  const displayError = selectionError ?? (error?.limits === limits ? error.message : null)
  const annotatedRefs = useMemo(() => annotateDraftReferences(orderedRefs), [orderedRefs])
  const existingGalleryIds = useMemo(() => {
    const set = new Set<string>()
    for (const ref of orderedRefs) {
      if (ref.kind === 'gallery') set.add(ref.galleryImageId)
    }
    return set
  }, [orderedRefs])

  const budgetRatio = Math.min(
    1,
    Math.max(
      orderedRefs.length / Math.max(1, limits.maxImages),
      totalBytes / Math.max(1, limits.maxTotalBytes),
    ),
  )
  const isOverBudget =
    orderedRefs.length > limits.maxImages || totalBytes > limits.maxTotalBytes

  useEffect(() => {
    currentLimits.current = limits
  }, [limits])

  useEffect(() => {
    mounted.current = true
    // A file dropped outside the zone must not navigate away and discard the current task form.
    const preventFileNavigation = (event: globalThis.DragEvent) => {
      if (event.dataTransfer?.types.includes('Files')) {
        event.preventDefault()
        if (event.type === 'drop') {
          dragDepth.current = 0
          setDragging(false)
        }
      }
    }
    window.addEventListener('dragover', preventFileNavigation)
    window.addEventListener('drop', preventFileNavigation)
    return () => {
      mounted.current = false
      window.removeEventListener('dragover', preventFileNavigation)
      window.removeEventListener('drop', preventFileNavigation)
    }
  }, [])

  function showError(cause: unknown) {
    setError({
      message: isAppError(cause) || cause instanceof Error ? cause.message : '图片读取失败，请重新选择。',
      limits: currentLimits.current,
    })
  }

  async function addFiles(files: File[]) {
    if (!files.length || disabled || busy.current) return
    setError(null)
    const existingSizes = orderedRefs.map(draftReferenceImageBytes)
    const limitError = getReferenceImageLimitError(
      [...existingSizes, ...files.map((file) => file.size)],
      limits,
    )
    if (limitError) {
      setError({ message: limitError, limits })
      return
    }
    busy.current = true
    setLoading(true)
    onLoadingChange(true)
    try {
      // Read sequentially to avoid decoding up to 16 large originals simultaneously.
      const added: UploadDraftReferenceImage[] = []
      for (const file of files) {
        if (!mounted.current) return
        added.push(await readUploadDraftReference(file, currentLimits.current))
      }
      const nextSizes = [
        ...orderedRefs.map(draftReferenceImageBytes),
        ...added.map(draftReferenceImageBytes),
      ]
      const postError = getReferenceImageLimitError(nextSizes, currentLimits.current)
      if (postError) {
        if (mounted.current) setError({ message: postError, limits: currentLimits.current })
        return
      }
      if (mounted.current) onAddUploads(added)
    } catch (cause) {
      if (mounted.current) showError(cause)
    } finally {
      busy.current = false
      if (mounted.current) {
        setLoading(false)
        onLoadingChange(false)
      }
    }
  }

  function handleDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault()
    event.stopPropagation()
    dragDepth.current = 0
    setDragging(false)
    if (blocked || busy.current) return
    try {
      void addFiles(getDroppedReferenceFiles(event.dataTransfer))
    } catch (cause) {
      showError(cause)
    }
  }

  return (
    <div
      className={`${wtStyles.refSection} ${dragging ? wtStyles.refSectionDragOver : ''}`}
      onDragEnter={(event) => {
        if (!event.dataTransfer.types.includes('Files')) return
        event.preventDefault()
        event.stopPropagation()
        dragDepth.current += 1
        if (!blocked) setDragging(true)
      }}
      onDragOver={(event) => {
        event.preventDefault()
        event.stopPropagation()
        event.dataTransfer.dropEffect =
          blocked || orderedRefs.length >= limits.maxImages ? 'none' : 'copy'
      }}
      onDragLeave={(event) => {
        event.preventDefault()
        event.stopPropagation()
        dragDepth.current = Math.max(0, dragDepth.current - 1)
        if (dragDepth.current === 0) setDragging(false)
      }}
      onDrop={handleDrop}
    >
      <div className={wtStyles.refHeaderRow}>
        <div className={wtStyles.refTitleGroup}>
          <span className={wbStyles.fieldTitle}>参考图与分支来源</span>
        </div>
        <span className={wtStyles.refBudgetMeta} id={`${id}-limits`}>
          {orderedRefs.length}/{limits.maxImages} 张 · {formatBytes(totalBytes)} /{' '}
          {formatReferenceLimit(limits.maxTotalBytes)}
        </span>
      </div>

      {/* Dual Entry Buttons: Gallery Reference Picker + Local Upload */}
      <div className={wtStyles.refEntryGroup}>
        <RippleButton
          type="button"
          className={`${wtStyles.refEntryBtn} ${wtStyles.refEntryBtnAccent}`}
          disabled={blocked || orderedRefs.length >= limits.maxImages}
          aria-describedby={`${id}-limits`}
          onClick={() => {
            setError(null)
            setPickerOpen(true)
          }}
        >
          <Icon name="images" size={14} />
          <span>从图库添加</span>
        </RippleButton>
        <RippleButton
          type="button"
          className={wtStyles.refEntryBtn}
          disabled={blocked || orderedRefs.length >= limits.maxImages}
          aria-describedby={`${id}-limits`}
          onClick={() => input.current?.click()}
        >
          <Icon name={loading ? 'loader' : 'upload'} size={14} className={loading ? wbStyles.spin : ''} />
          <span>{loading ? '正在读取…' : dragging ? '松开添加' : '上传本地图'}</span>
        </RippleButton>
      </div>

      <input
        ref={input}
        type="file"
        hidden
        multiple
        accept={REFERENCE_IMAGE_ACCEPT}
        aria-label="上传本地参考图片"
        disabled={blocked}
        onChange={(event) => {
          const files = Array.from(event.target.files ?? [])
          event.target.value = ''
          void addFiles(files)
        }}
      />

      {/* 「默认选用上一次生成的图片」 M3 Expressive Switch */}
      <div className={wtStyles.autoSwitchRow}>
        <div className={wtStyles.autoSwitchCopy}>
          <span className={wtStyles.autoSwitchTitle}>默认选用上一次生成的图片</span>
          <span className={wtStyles.autoSwitchSub}>
            开启后自动带入画布当前帧并延续同分支
          </span>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={autoUsePrevious}
          aria-label="默认选用上一次生成的图片"
          disabled={disabled}
          className={`${wtStyles.m3Switch} ${autoUsePrevious ? wtStyles.m3SwitchOn : ''}`}
          onClick={() => onToggleAutoUsePrevious(!autoUsePrevious)}
        >
          <span className={wtStyles.m3SwitchThumb}>
            {autoUsePrevious ? <Icon name="check" size={11} /> : null}
          </span>
        </button>
      </div>

      {/* Subtle hint if user manually removed the auto-attached frame */}
      {wasAutoManuallyRemoved ? (
        <div className={wtStyles.autoRemovedHint} role="status">
          <span>
            {orderedRefs.some((ref) => ref.kind === 'gallery')
              ? '已手动移除自动带入帧；提交将按下方参考图列表建树，生成后自动接续。'
              : '已手动移除，本次将开启新树；生成后自动接续。'}
          </span>
          <RippleButton
            type="button"
            className={wtStyles.autoRestoreBtn}
            disabled={disabled}
            onClick={onRestoreAutoPrevious}
          >
            恢复带入
          </RippleButton>
        </div>
      ) : null}

      {displayError ? (
        <p className={wbStyles.recoveryAlert} role="alert">
          {displayError}
        </p>
      ) : null}

      {/* Ordered Mixed Reference List (Gallery + Local Uploads) */}
      {annotatedRefs.length > 0 ? (
        <>
          <ol className={wtStyles.refOrderedList} aria-label="已选参考图顺序列表">
            {annotatedRefs.map(({ item, role }, idx) => {
              const isPrimaryBranch = role === 'primary-parent'
              const isExtraGallery = role === 'extra-gallery'
              const thumbSrc =
                item.kind === 'gallery'
                  ? item.previewUrl
                  : `data:${item.mimeType};base64,${item.base64Data}`
              const frameLabel =
                item.kind === 'gallery' && typeof item.frameIndex === 'number'
                  ? `FRAME ${String(item.frameIndex + 1).padStart(2, '0')}`
                  : null

              return (
                <li
                  key={item.key}
                  className={`${wtStyles.refItemRow} ${isPrimaryBranch ? wtStyles.refItemPrimaryBranch : ''}`}
                >
                  <span className={wtStyles.refOrderIndex}>{idx + 1}</span>
                  <span className={wtStyles.refThumbBox}>
                    <img src={thumbSrc} alt={`参考图 ${idx + 1}：${item.name}`} draggable={false} />
                  </span>
                  <div className={wtStyles.refItemMeta}>
                    <span
                      className={wtStyles.refItemTitle}
                      title={`${item.name} · ${formatBytes(draftReferenceImageBytes(item))}`}
                    >
                      {item.name}
                    </span>
                    <div className={wtStyles.refItemBadges}>
                      {item.kind === 'gallery' && item.isAutoPrevious ? (
                        <span className={`${wtStyles.refBadge} ${wtStyles.refBadgeAuto}`}>
                          延续自上一张 · {frameLabel ?? '分支起点'}
                        </span>
                      ) : item.kind === 'gallery' ? (
                        <span className={`${wtStyles.refBadge} ${wtStyles.refBadgeExtra}`}>
                          图库引用
                        </span>
                      ) : (
                        <span className={`${wtStyles.refBadge} ${wtStyles.refBadgeLocal}`}>
                          本地上传
                        </span>
                      )}
                      {isPrimaryBranch ? (
                        <span className={`${wtStyles.refBadge} ${wtStyles.refBadgePrimary}`}>
                          主分支父节点
                        </span>
                      ) : isExtraGallery ? (
                        <span className={`${wtStyles.refBadge} ${wtStyles.refBadgeExtra}`}>
                          附加引用
                        </span>
                      ) : null}
                    </div>
                  </div>

                  <div className={wtStyles.refItemActions}>
                    {annotatedRefs.length > 1 ? (
                      <>
                        <RippleButton
                          type="button"
                          className={wtStyles.refMicroBtn}
                          disabled={blocked || idx === 0}
                          aria-label={`上移参考图 ${idx + 1}`}
                          title="上移顺序"
                          onClick={() => onMoveRef(idx, -1)}
                        >
                          <Icon name="arrow-up" size={12} />
                        </RippleButton>
                        <RippleButton
                          type="button"
                          className={wtStyles.refMicroBtn}
                          disabled={blocked || idx === annotatedRefs.length - 1}
                          aria-label={`下移参考图 ${idx + 1}`}
                          title="下移顺序"
                          onClick={() => onMoveRef(idx, 1)}
                        >
                          <Icon name="arrow-down" size={12} />
                        </RippleButton>
                      </>
                    ) : null}
                    <RippleButton
                      type="button"
                      className={wtStyles.refMicroBtn}
                      disabled={blocked}
                      aria-label={`移除参考图 ${idx + 1}：${item.name}`}
                      title="移除参考图"
                      onClick={() => {
                        setError(null)
                        onRemoveRef(item)
                      }}
                    >
                      <Icon name="close" size={13} />
                    </RippleButton>
                  </div>
                </li>
              )
            })}
          </ol>

          <div className={wtStyles.refBudgetBarTrack} aria-hidden="true">
            <div
              className={`${wtStyles.refBudgetBarFill} ${
                isOverBudget
                  ? wtStyles.refBudgetBarOver
                  : budgetRatio >= 0.8
                    ? wtStyles.refBudgetBarWarn
                    : ''
              }`}
              style={{ width: `${Math.round(budgetRatio * 100)}%` }}
            />
          </div>
        </>
      ) : null}

      <details className={wbStyles.fieldMeta}>
        <summary>参考图限制与建树规则</summary>
        <p>
          支持图库多选与本地 PNG / JPEG / WebP 拖拽混排（自动跳过 GIF）；按顺序首张站内图为主分支父节点，其余站内图为附加引用。
        </p>
        <p>
          单张 ≤ {formatReferenceLimit(limits.maxImageBytes)}，合计 ≤{' '}
          {formatReferenceLimit(limits.maxTotalBytes)}，最多 {limits.maxImages} 张。{limits.note}
        </p>
      </details>

      {loading ? (
        <span className={wbStyles.fieldMeta} role="status">
          正在检查本地参考图，请稍候再创建任务。
        </span>
      ) : null}

      {pickerOpen ? (
        <Suspense fallback={null}>
          <GalleryRefPicker
            open={pickerOpen}
            provider={provider}
            limits={limits}
            existingGalleryIds={existingGalleryIds}
            existingCount={orderedRefs.length}
            existingBytes={totalBytes}
            onClose={() => setPickerOpen(false)}
            onConfirm={(selected) => {
              setPickerOpen(false)
              setError(null)
              onAddGalleryRefs(selected)
            }}
          />
        </Suspense>
      ) : null}
    </div>
  )
}
