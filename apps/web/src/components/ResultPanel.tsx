import { useCallback, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import type {
  AppError,
  GeneratedImage,
  GenerateImageResult,
  GenerationTaskStatus,
} from '@nanobanana/shared/types/generation'
import { LabIcon } from '../studio/LabIcon'
import { ProgressiveLightbox, type ProgressiveLightboxItem } from '../studio/ProgressiveLightbox'
import { RippleButton } from '../studio/Ripple'
import { ShimmerImage, SkeletonBlock } from '../studio/Skeleton'
import { useNotify } from '../studio/useNotify'
import {
  formatImageDimensions,
  hasDistinctThumbnail,
  isAnimatedImageMime,
  mimeTypeToExtension,
  resolveAuthoritativeDimensions,
  resolveOriginalImageSrc,
  resolvePreviewImageSrc,
  shouldClampSingleCanvas,
  triggerImageDownload,
  type PixelDimensions,
} from '../utils/imageMedia'
import { getOutputSizeWarning } from '../utils/outputImageSize'
import { promptIdeas } from '../utils/promptIdeas'
import { formatBytes, getImageRetentionSummary } from '../utils/retentionFormat'
import { Icon } from './Icon'
import styles from '../studio/Workbench.module.css'

interface Props {
  onImageLoadError?: () => void
  loading: boolean
  isGenerating: boolean
  isSubmitting: boolean
  taskStatus?: GenerationTaskStatus
  taskId?: string
  prompt?: string
  result: GenerateImageResult | null
  error: AppError | null
  expectedImageCount: number
  expectedAspectRatio: string
  model: string
  requestedSize?: string
  onUseIdea: (prompt: string) => void
  onClearResult: () => void
}

interface PreparedCanvasImage extends GeneratedImage {
  key: string
  label: string
  originalSrc: string
  previewSrc: string
  hasThumbnail: boolean
  isAnimated: boolean
  isLegacy: boolean
  file: string
  resolvedDims: PixelDimensions | null
  sizeLabel: string | null
  aspectRatio: string
  retentionDetail: string | null
}

export function ResultPanel({
  loading,
  isGenerating,
  isSubmitting,
  taskStatus,
  taskId,
  prompt,
  result,
  error,
  expectedImageCount,
  expectedAspectRatio,
  requestedSize,
  model,
  onUseIdea,
  onClearResult,
  onImageLoadError,
}: Props) {
  const notify = useNotify()
  const [lightboxKey, setLightboxKey] = useState<string | null>(null)
  const [lightboxSeq, setLightboxSeq] = useState(0)
  const [decodedFallbackDims, setDecodedFallbackDims] = useState<Record<string, PixelDimensions>>({})
  const frameRefs = useRef<Record<string, HTMLButtonElement | null>>({})

  const images = useMemo<PreparedCanvasImage[]>(() => {
    const safeModel = (model || 'image').replace(/[^a-z0-9-_]+/gi, '-') || 'image'
    return (result?.images ?? []).flatMap((img, i) => {
      const originalSrc = resolveOriginalImageSrc(img)
      if (!originalSrc) return []
      const previewSrc = resolvePreviewImageSrc(img) ?? originalSrc
      const hasThumbnail = hasDistinctThumbnail(img.thumbnailUrl, originalSrc)
      const isAnimated = isAnimatedImageMime(img.mimeType)
      const isLegacy = !hasThumbnail && !isAnimated && img.width == null && img.height == null && Boolean(img.url)
      const key = img.id || `${taskId ?? 'result'}:${originalSrc}:${i}`
      const resolvedDims = resolveAuthoritativeDimensions(
        img.width,
        img.height,
        decodedFallbackDims[key],
      )
      const aspectRatio = resolvedDims
        ? `${resolvedDims.w} / ${resolvedDims.h}`
        : /^\d+:\d+$/.test(expectedAspectRatio)
          ? expectedAspectRatio.replace(':', ' / ')
          : '4 / 3'
      const retentionSummary = getImageRetentionSummary(img.retentionDays, img.expiresAt)
      return [
        {
          ...img,
          key,
          label: `FRAME ${String(i + 1).padStart(2, '0')}`,
          originalSrc,
          previewSrc,
          hasThumbnail,
          isAnimated,
          isLegacy,
          file: `${safeModel}-${i + 1}.${mimeTypeToExtension(img.mimeType)}`,
          resolvedDims,
          sizeLabel: resolvedDims ? formatImageDimensions(resolvedDims.w, resolvedDims.h) : null,
          aspectRatio,
          retentionDetail: retentionSummary.detailLabel,
        },
      ]
    })
  }, [decodedFallbackDims, expectedAspectRatio, model, result, taskId])

  const effectiveLightboxKey = images.some((i) => i.key === lightboxKey) ? lightboxKey : null

  const lightboxItems = useMemo<Array<ProgressiveLightboxItem & { file: string }>>(
    () =>
      images.map((img) => ({
        key: img.key,
        url: img.originalSrc,
        thumbnailUrl: img.hasThumbnail ? img.thumbnailUrl : null,
        width: img.width ?? null,
        height: img.height ?? null,
        mimeType: img.mimeType,
        bytes: img.bytes ?? null,
        prompt: prompt || '',
        model: result?.model || model,
        createdAt: result?.createdAt,
        groupLabel: images.length > 1 ? `同组 ${images.length} 张` : '单图作品',
        retentionDetail: img.retentionDetail,
        file: img.file,
      })),
    [images, model, prompt, result],
  )

  const getOriginElement = useCallback((key: string) => frameRefs.current[key] ?? null, [])

  const openLightbox = useCallback((key: string) => {
    setLightboxSeq((seq) => seq + 1)
    setLightboxKey(key)
  }, [])

  const recordFallbackDimensions = useCallback((key: string, w: number, h: number) => {
    setDecodedFallbackDims((prev) =>
      prev[key]?.w === w && prev[key]?.h === h ? prev : { ...prev, [key]: { w, h } },
    )
  }, [])

  const firstImage = images[0]
  const stageRetention = firstImage && getImageRetentionSummary(firstImage.retentionDays, firstImage.expiresAt)
  const count = Math.max(1, Math.min(10, expectedImageCount || 1))
  const status = loading
    ? '正在恢复任务'
    : isSubmitting
      ? '正在提交'
      : isGenerating
        ? taskStatus === 'queued'
          ? '任务排队中'
          : `正在显影 · ${count} 张`
        : error
          ? '生成失败'
          : result
            ? `已完成 · ${images.length} 张`
            : '画布就绪'

  const clampSingle =
    images.length === 1 &&
    shouldClampSingleCanvas(
      firstImage?.resolvedDims?.w,
      firstImage?.resolvedDims?.h,
      expectedAspectRatio,
    )

  return (
    <>
      <header className={styles.stageBar}>
        <div className={styles.stageBarLeft}>
          <span
            role="status"
            className={`${styles.statusBadge} ${
              isGenerating
                ? styles.statusRunning
                : error
                  ? styles.statusWarn
                  : result
                    ? styles.statusDone
                    : styles.statusIdle
            }`}
          >
            <span className={styles.statusDot} />
            {status}
          </span>
          <span className={styles.stageMetaMono}>
            {model || '未选模型'}
            {(result || isGenerating) && ` · ${requestedSize || expectedAspectRatio}`}
          </span>
          {stageRetention ? (
            <span
              className={`${styles.stageRetentionPill} ${
                stageRetention.tone === 'urgent'
                  ? styles.retentionUrgent
                  : stageRetention.tone === 'timed'
                    ? styles.retentionTimed
                    : styles.retentionPermanent
              }`}
              title={stageRetention.detailLabel}
            >
              <LabIcon name="clock" size={12} />
              <span>{stageRetention.shortLabel}</span>
            </span>
          ) : null}
        </div>
        {(result || error) && (
          <div className={styles.stageBarActions}>
            {images.length === 1 ? (
              <a
                href={images[0].originalSrc}
                download={images[0].file}
                className={styles.stageTonalBtn}
              >
                <Icon name="download" size={14} />
                下载原图
              </a>
            ) : (
              images.length > 1 && (
                <Link className={styles.stageTonalBtn} to="/gallery">
                  到图库预览
                </Link>
              )
            )}
            <RippleButton type="button" className={styles.stageTextBtn} onClick={onClearResult}>
              <Icon name="close" size={14} />
              清空
            </RippleButton>
          </div>
        )}
      </header>

      <div className={styles.stageBody} aria-busy={loading || isGenerating}>
        {loading ? (
          <div className={styles.singleLightbox}>
            <SkeletonBlock variant="media" icon="sparkles" aspectRatio="4 / 3" />
          </div>
        ) : isGenerating ? (
          <div className={count > 1 ? styles.generatingGrid : styles.singleLightbox}>
            {Array.from({ length: count }, (_, i) => (
              <div key={i} className={styles.developingCard}>
                <div className={styles.developingShimmer} />
                <div className={styles.developingLabel}>
                  <Icon name="loader" className={styles.spin} size={20} />
                  <strong>
                    {status} · {i + 1}/{count}
                  </strong>
                  <span>{isSubmitting ? '等待后端确认，请暂勿离开' : '后端已接收，刷新后可恢复'}</span>
                </div>
              </div>
            ))}
          </div>
        ) : error ? (
          <section className={styles.recoveryAlert} role="alert">
            <h2>未能生成画面 · {error.code}</h2>
            <p>{error.message}</p>
            {error.details && (
              <details>
                <summary>错误详情</summary>
                <pre>{error.details}</pre>
              </details>
            )}
          </section>
        ) : !result ? (
          <div className={styles.emptyStage}>
            <span className={styles.emptyTag}>FRAME 00 · CONTACT SHEET</span>
            <h3>把脑海里的画面，变成作品</h3>
            <p>写下描述，或选一个灵感作为起点。生成的画面会在这里并排展示。</p>
            <div className={styles.emptyStarterGrid}>
              {promptIdeas.map((p) => (
                <RippleButton
                  key={p.label}
                  type="button"
                  className={styles.starterCard}
                  onClick={() => onUseIdea(p.prompt)}
                >
                  <strong>{p.label}</strong>
                  <span>{p.prompt.slice(0, 32)}…</span>
                </RippleButton>
              ))}
            </div>
          </div>
        ) : (
          <>
            {result.text && <p>{result.text}</p>}
            {images.length ? (
              <div
                className={
                  images.length > 1
                    ? styles.multiGrid
                    : `${styles.singleLightbox} ${clampSingle ? styles.canvasSingleClamp : ''}`
                }
              >
                {images.map((image, i) => (
                  <ResultImage
                    key={image.key}
                    image={image}
                    index={i}
                    ratio={expectedAspectRatio}
                    size={requestedSize}
                    check={result.provider === 'openai-compatible'}
                    hiddenForLightbox={effectiveLightboxKey === image.key}
                    registerRef={(el) => {
                      frameRefs.current[image.key] = el
                    }}
                    onOpenLightbox={() => openLightbox(image.key)}
                    onFallbackDimensions={(w, h) => recordFallbackDimensions(image.key, w, h)}
                    onImageLoadError={onImageLoadError}
                  />
                ))}
              </div>
            ) : (
              <p>模型没有返回图片，请检查模型是否支持生图。</p>
            )}
          </>
        )}
      </div>

      <ProgressiveLightbox
        items={lightboxItems}
        activeKey={effectiveLightboxKey}
        openSeq={lightboxSeq}
        overlayId="studio-overlay-root"
        getOriginElement={getOriginElement}
        onStep={(nextItem) => setLightboxKey(nextItem.key)}
        onClose={() => setLightboxKey(null)}
        onDownload={(item) => {
          triggerImageDownload(item.url, item.file)
          notify({ message: '已开始下载原图。' })
        }}
        onImageError={() => onImageLoadError?.()}
        onRetrySuccess={() => notify({ tone: 'success', message: '原图重试加载成功。' })}
      />
    </>
  )
}

function ResultImage({
  image,
  index,
  size,
  ratio,
  check,
  hiddenForLightbox,
  registerRef,
  onOpenLightbox,
  onFallbackDimensions,
  onImageLoadError,
}: {
  image: PreparedCanvasImage
  index: number
  size?: string
  ratio: string
  check: boolean
  hiddenForLightbox: boolean
  registerRef: (el: HTMLButtonElement | null) => void
  onOpenLightbox: () => void
  onFallbackDimensions: (w: number, h: number) => void
  onImageLoadError?: () => void
}) {
  const [failed, setFailed] = useState(false)

  if (failed) {
    return (
      <div role="alert" className={styles.recoveryAlert}>
        <p>图片加载失败，可能已过期或被删除。</p>
        <div className={styles.recoveryActions}>
          <RippleButton
            type="button"
            className={styles.recoveryBtnPrimary}
            onClick={() => {
              onImageLoadError?.()
              setFailed(false)
            }}
          >
            刷新任务
          </RippleButton>
          <Link to="/gallery" className={styles.recoveryBtnTonal}>
            打开图库
          </Link>
        </div>
      </div>
    )
  }

  const warning =
    check && image.resolvedDims
      ? getOutputSizeWarning(size, ratio, image.resolvedDims.w, image.resolvedDims.h)
      : null
  const captionHint = image.hasThumbnail
    ? '· 缩略预览'
    : image.isAnimated
      ? '· 动图原图'
      : image.isLegacy
        ? '· 原图直出'
        : ''
  const bytesLabel =
    typeof image.bytes === 'number' && Number.isFinite(image.bytes) && image.bytes > 0
      ? formatBytes(image.bytes)
      : null

  return (
    <div>
      <figure className={styles.artworkFigure}>
        <RippleButton
          ref={registerRef}
          type="button"
          rippleTone="light"
          className={`${styles.canvasFigureBtn} ${hiddenForLightbox ? styles.canvasFigureHidden : ''}`}
          aria-label={`查看大图与原图 ${image.label}`}
          onClick={onOpenLightbox}
        >
          <ShimmerImage
            onError={() => {
              setFailed(true)
              onImageLoadError?.()
            }}
            src={image.previewSrc}
            alt={`生成图片 ${index + 1}`}
            aspectRatio={image.aspectRatio}
            staggerIndex={index}
            className={styles.resultOriginal}
            onDimensions={(w, h) => {
              if (image.width == null || image.height == null) {
                onFallbackDimensions(w, h)
              }
            }}
          />
          {image.isAnimated ? (
            <span className={styles.mediaCornerBadge} aria-label="GIF 动图">
              <span className={styles.mediaCornerDot} aria-hidden="true" />
              <span>GIF</span>
            </span>
          ) : null}
          <span className={styles.canvasZoomHint}>
            <Icon name="eye" size={14} />
            <span>{image.isAnimated ? '查看动图原图' : '查看大图 · 原图'}</span>
          </span>
        </RippleButton>

        <figcaption className={styles.canvasCaptionRich}>
          <span className={styles.canvasCaptionLeft}>
            <span>{image.label}</span>
            {captionHint ? <span className={styles.canvasFrameHint}>{captionHint}</span> : null}
          </span>
          <span className={styles.canvasCaptionRight}>
            <span>{image.sizeLabel ?? bytesLabel ?? ''}</span>
            <a
              href={image.originalSrc}
              download={image.file}
              className={styles.canvasFrameDownloadBtn}
              aria-label={`下载原图 ${image.label}`}
              title={bytesLabel ? `下载原图（${bytesLabel}）` : '下载原图'}
            >
              <Icon name="download" size={13} />
            </a>
          </span>
        </figcaption>
      </figure>

      {warning ? (
        <p role="status" className={styles.sizeWarningBanner}>
          <Icon name="alert-circle" size={15} />
          <span>{warning} 原图已保留。</span>
        </p>
      ) : null}
    </div>
  )
}
