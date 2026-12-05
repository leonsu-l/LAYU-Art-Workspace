import { lazy, Suspense, useCallback, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import type {
  AppError,
  GeneratedImage,
  GenerateImageResult,
  GenerationTask,
  WorktreeResponse,
} from '@nanobanana/shared/types/generation'
import { LabIcon } from '../studio/LabIcon'
import { ProgressiveLightbox, type ProgressiveLightboxItem } from '../studio/ProgressiveLightbox'
import { RippleButton } from '../studio/Ripple'
import { SkeletonBlock } from '../studio/Skeleton'
import { useNotify } from '../studio/useNotify'
import {
  formatImageDimensions,
  hasDistinctThumbnail,
  isAnimatedImageMime,
  mimeTypeToExtension,
  resolveAuthoritativeDimensions,
  resolveOriginalImageSrc,
  resolvePreviewImageSrc,
  triggerImageDownload,
  type PixelDimensions,
} from '../utils/imageMedia'
import { getOutputSizeWarning } from '../utils/outputImageSize'
import { promptIdeas } from '../utils/promptIdeas'
import { formatBytes, getImageRetentionSummary } from '../utils/retentionFormat'
import {
  buildFallbackWorktreeFromTask,
  getWorktreeRetentionBadge,
  isWorktreeInFlightHold,
  type LiveWorktreeNode,
  type WorktreeRetentionBadge,
} from '../utils/worktree'
import { Icon } from './Icon'
import { WorktreeMobileSheet, WorktreeRail } from './WorktreeRail'
import styles from '../studio/Workbench.module.css'
import wtStyles from './Worktree.module.css'

const WorktreeCanvas = lazy(() =>
  import('./WorktreeCanvas').then((mod) => ({ default: mod.WorktreeCanvas })),
)

interface Props {
  onImageLoadError?: () => void
  loading: boolean
  isGenerating: boolean
  isSubmitting: boolean
  task: GenerationTask | null
  worktree: WorktreeResponse | null
  activeFrameIndex: number
  onActiveFrameIndexChange: (index: number) => void
  result: GenerateImageResult | null
  error: AppError | null
  expectedImageCount: number
  expectedAspectRatio: string
  model: string
  onUseIdea: (prompt: string) => void
  onReuseTaskParams: (task: GenerationTask) => void
  onSelectWorktreeNode: (nodeId: string) => void
  onBranchFromWorktreeNode: (node: LiveWorktreeNode) => void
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
  retentionDetail: string | null
}

function retentionToneClass(tone: WorktreeRetentionBadge['tone']): string {
  switch (tone) {
    case 'permanent':
      return wtStyles.treeRetentionPermanent
    case 'urgent':
      return wtStyles.treeRetentionUrgent
    case 'hold':
      return wtStyles.treeRetentionHold
    default:
      return wtStyles.treeRetentionTimed
  }
}

export function ResultPanel({
  loading,
  isGenerating,
  isSubmitting,
  task,
  worktree,
  activeFrameIndex,
  onActiveFrameIndexChange,
  result,
  error,
  expectedImageCount,
  expectedAspectRatio,
  model,
  onUseIdea,
  onReuseTaskParams,
  onSelectWorktreeNode,
  onBranchFromWorktreeNode,
  onClearResult,
  onImageLoadError,
}: Props) {
  const notify = useNotify()
  const [lightboxCtx, setLightboxCtx] = useState<{
    mode: 'canvas' | 'worktree'
    key: string
    seq: number
  } | null>(null)
  const [decodedFallbackDims, setDecodedFallbackDims] = useState<Record<string, PixelDimensions>>({})
  const [failedKeys, setFailedKeys] = useState<Record<string, boolean>>({})
  const [railExpandOverride, setRailExpandOverride] = useState<{
    treeId: string
    expanded: boolean
  } | null>(null)
  const [globalGraphOpen, setGlobalGraphOpen] = useState(false)
  const [mobileTreeSheetOpen, setMobileTreeSheetOpen] = useState(false)

  const activeTask = isSubmitting ? null : task
  const effectiveTree: WorktreeResponse | null = useMemo(() => {
    if (!activeTask) return null
    if (worktree && (!activeTask.treeId || worktree.treeId === activeTask.treeId)) {
      return worktree
    }
    return buildFallbackWorktreeFromTask(activeTask)
  }, [activeTask, worktree])

  const images = useMemo<PreparedCanvasImage[]>(() => {
    const safeModel = (model || 'image').replace(/[^a-z0-9-_]+/gi, '-') || 'image'
    return (result?.images ?? []).flatMap((img, i) => {
      const originalSrc = resolveOriginalImageSrc(img)
      if (!originalSrc) return []
      const previewSrc = resolvePreviewImageSrc(img) ?? originalSrc
      const hasThumbnail = hasDistinctThumbnail(img.thumbnailUrl, originalSrc)
      const isAnimated = isAnimatedImageMime(img.mimeType)
      const isLegacy =
        !hasThumbnail && !isAnimated && img.width == null && img.height == null && Boolean(img.url)
      const key = img.id || `${activeTask?.id ?? 'result'}:${originalSrc}:${i}`
      const resolvedDims = resolveAuthoritativeDimensions(
        img.width,
        img.height,
        decodedFallbackDims[key],
      )
      const retentionSummary = getImageRetentionSummary(
        img.retentionDays ?? effectiveTree?.retentionDays,
        img.expiresAt ?? effectiveTree?.expiresAt,
      )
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
          retentionDetail: retentionSummary.detailLabel,
        },
      ]
    })
  }, [activeTask?.id, decodedFallbackDims, effectiveTree?.expiresAt, effectiveTree?.retentionDays, model, result])

  const clampedFrameIndex = images.length > 0 ? Math.max(0, Math.min(activeFrameIndex, images.length - 1)) : 0
  const activeHeroFrame = images[clampedFrameIndex] ?? null

  const treeRetention = effectiveTree ? getWorktreeRetentionBadge(effectiveTree) : null
  const inFlightHold = effectiveTree ? isWorktreeInFlightHold(effectiveTree) : false

  const canvasLightboxItems = useMemo<Array<ProgressiveLightboxItem & { file: string }>>(
    () =>
      images.map((img) => ({
        key: img.key,
        url: img.originalSrc,
        thumbnailUrl: img.hasThumbnail ? img.thumbnailUrl : null,
        width: img.width ?? null,
        height: img.height ?? null,
        mimeType: img.mimeType,
        bytes: img.bytes ?? null,
        prompt: activeTask?.prompt || '',
        model: result?.model || model,
        createdAt: result?.createdAt,
        groupLabel: images.length > 1 ? `同组 ${images.length} 张` : '单图作品',
        retentionDetail: img.retentionDetail,
        file: img.file,
      })),
    [activeTask?.prompt, images, model, result?.createdAt, result?.model],
  )

  const worktreeLightboxItems = useMemo<Array<ProgressiveLightboxItem & { file: string }>>(() => {
    if (!effectiveTree) return []
    const treeDetail = treeRetention?.detailLabel ?? null
    return effectiveTree.nodes.flatMap((node) => {
      if (node.status !== 'succeeded') return []
      const safeModel = (node.model || 'image').replace(/[^a-z0-9-_]+/gi, '-') || 'image'
      return node.images.flatMap((img, idx) => {
        const originalSrc = resolveOriginalImageSrc(img)
        if (!originalSrc) return []
        const hasThumb = hasDistinctThumbnail(img.thumbnailUrl, originalSrc)
        return [
          {
            key: img.id || `${node.nodeId}:${originalSrc}:${idx}`,
            url: originalSrc,
            thumbnailUrl: hasThumb ? img.thumbnailUrl : null,
            width: img.width ?? null,
            height: img.height ?? null,
            mimeType: img.mimeType,
            bytes: img.bytes ?? null,
            prompt: node.prompt,
            model: node.model,
            createdAt: node.createdAt,
            groupLabel: `工作树节点 · FRAME ${String(idx + 1).padStart(2, '0')}/${String(node.images.length).padStart(2, '0')}`,
            retentionDetail: treeDetail,
            file: `${safeModel}-${idx + 1}.${mimeTypeToExtension(img.mimeType)}`,
          },
        ]
      })
    })
  }, [effectiveTree, treeRetention?.detailLabel])

  const activeLightboxItems =
    lightboxCtx?.mode === 'worktree' ? worktreeLightboxItems : canvasLightboxItems
  const effectiveLightboxKey =
    lightboxCtx && activeLightboxItems.some((item) => item.key === lightboxCtx.key)
      ? lightboxCtx.key
      : null

  const openCanvasLightbox = useCallback((key: string) => {
    setLightboxCtx((prev) => ({ mode: 'canvas', key, seq: (prev?.seq ?? 0) + 1 }))
  }, [])

  const openWorktreeNodeLightbox = useCallback(
    (nodeId: string) => {
      if (!effectiveTree) return
      const targetNode = effectiveTree.nodes.find((n) => n.nodeId === nodeId)
      if (!targetNode || targetNode.status !== 'succeeded' || !targetNode.images.length) return
      const firstImg = targetNode.images[0]
      const originalSrc = resolveOriginalImageSrc(firstImg)
      if (!originalSrc) return
      const key = firstImg.id || `${targetNode.nodeId}:${originalSrc}:0`
      setLightboxCtx((prev) => ({ mode: 'worktree', key, seq: (prev?.seq ?? 0) + 1 }))
    },
    [effectiveTree],
  )

  const recordFallbackDimensions = useCallback((key: string, w: number, h: number) => {
    setDecodedFallbackDims((prev) =>
      prev[key]?.w === w && prev[key]?.h === h ? prev : { ...prev, [key]: { w, h } },
    )
  }, [])

  function stepHeroFrame(delta: -1 | 1) {
    if (images.length <= 1) return
    const nextIdx = (clampedFrameIndex + delta + images.length) % images.length
    onActiveFrameIndexChange(nextIdx)
  }

  // Smart auto-collapse: isolated single node defaults to collapsed; branched tree (>= 2) auto-expands
  const isRailExpanded = effectiveTree
    ? railExpandOverride?.treeId === effectiveTree.treeId
      ? railExpandOverride.expanded
      : effectiveTree.nodes.length >= 2
    : false

  const count = Math.max(1, Math.min(10, expectedImageCount || 1))
  const status = loading
    ? '正在恢复任务'
    : isSubmitting
      ? '正在提交'
      : isGenerating
        ? activeTask?.status === 'queued'
          ? '排队中'
          : `正在显影 · ${count} 张`
        : error
          ? '生成失败'
          : result
            ? images.length > 1
              ? `FRAME ${String(clampedFrameIndex + 1).padStart(2, '0')} / ${String(images.length).padStart(2, '0')}`
              : '已完成'
            : '画布就绪'

  const singleImageRetention =
    !treeRetention && activeHeroFrame
      ? getImageRetentionSummary(activeHeroFrame.retentionDays, activeHeroFrame.expiresAt)
      : null

  const activeFrameWarning =
    result?.provider === 'openai-compatible' && activeHeroFrame?.resolvedDims
      ? getOutputSizeWarning(
          activeTask?.requestedSize,
          expectedAspectRatio,
          activeHeroFrame.resolvedDims.w,
          activeHeroFrame.resolvedDims.h,
        )
      : null

  const activeFrameFailed = Boolean(activeHeroFrame && failedKeys[activeHeroFrame.key])
  const showGlobalGraph = globalGraphOpen && Boolean(effectiveTree)

  return (
    <>
      {showGlobalGraph && effectiveTree ? (
        <Suspense
          fallback={
            <div className={wtStyles.stageBodyMaximized} role="status" aria-busy="true">
              <SkeletonBlock variant="media" icon="sparkles" aspectRatio="16 / 10" />
            </div>
          }
        >
          <WorktreeCanvas
            tree={effectiveTree}
            activeNodeId={activeTask?.id ?? ''}
            onBackToCanvas={() => setGlobalGraphOpen(false)}
            onOpenNodeInCanvas={(nodeId) => {
              onSelectWorktreeNode(nodeId)
              setGlobalGraphOpen(false)
            }}
            onZoomNode={openWorktreeNodeLightbox}
            onBranchFromNode={(node) => {
              onBranchFromWorktreeNode(node)
              setGlobalGraphOpen(false)
            }}
          />
        </Suspense>
      ) : (
        <>
          <header className={wtStyles.stageBarCompact}>
            <div className={wtStyles.stageBarLeftCompact}>
              <span
                role="status"
                className={`${wtStyles.compactStatusBadge} ${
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
              <span className={wtStyles.compactMetaMono}>
                {model || '未选模型'}
                {(result || isGenerating) && ` · ${activeTask?.requestedSize || expectedAspectRatio}`}
              </span>
              {treeRetention ? (
                <span
                  className={`${wtStyles.treeRetentionPill} ${retentionToneClass(treeRetention.tone)}`}
                  title={treeRetention.detailLabel}
                >
                  {treeRetention.tone === 'hold' ? (
                    <Icon name="shield-clock" size={11} />
                  ) : (
                    <LabIcon name="clock" size={11} />
                  )}
                  <span>{treeRetention.shortLabel}</span>
                </span>
              ) : singleImageRetention ? (
                <span
                  className={`${wtStyles.treeRetentionPill} ${retentionToneClass(singleImageRetention.tone)}`}
                  title={singleImageRetention.detailLabel}
                >
                  <LabIcon name="clock" size={11} />
                  <span>{singleImageRetention.shortLabel}</span>
                </span>
              ) : null}
            </div>

            <div className={wtStyles.stageBarRightCompact}>
              {effectiveTree ? (
                <RippleButton
                  type="button"
                  className={wtStyles.mobileTreeBtn}
                  onClick={() => setMobileTreeSheetOpen(true)}
                >
                  <Icon name="branch" size={13} />
                  <span>工作树 ({effectiveTree.nodes.length})</span>
                </RippleButton>
              ) : null}

              {activeTask ? (
                <RippleButton
                  type="button"
                  className={wtStyles.stageActionPill}
                  title="将该节点的提示词与参数填入左侧控制栏（不自动触发生成）"
                  onClick={() => onReuseTaskParams(activeTask)}
                >
                  <Icon name="reuse" size={12} />
                  <span>复用提示词与参数</span>
                </RippleButton>
              ) : null}

              {activeHeroFrame && !isGenerating ? (
                <a
                  href={activeHeroFrame.originalSrc}
                  download={activeHeroFrame.file}
                  className={`${wtStyles.stageActionPill} ${wtStyles.stageActionPillPrimary}`}
                >
                  <Icon name="download" size={13} />
                  <span>下载原图</span>
                </a>
              ) : null}

              {(result || error || activeTask) && !isSubmitting ? (
                <RippleButton
                  type="button"
                  className={wtStyles.stageActionGhost}
                  onClick={() => {
                    setGlobalGraphOpen(false)
                    onClearResult()
                  }}
                >
                  <Icon name="close" size={13} />
                  <span>清空</span>
                </RippleButton>
              ) : null}
            </div>
          </header>

          <div className={wtStyles.stageMainSplit}>
            <div className={wtStyles.stageCanvasColumn}>
              <div className={wtStyles.stageBodyMaximized} aria-busy={loading || isGenerating}>
                {inFlightHold ? (
                  <div className={wtStyles.holdBanner} role="status">
                    <span className={wtStyles.holdBannerText}>
                      <Icon name="shield-clock" size={15} />
                      <span>
                        <strong>在途续期保护生效：</strong>
                        父树已过原定有效期，因存在排队/显影中的子任务暂保可见；子任务完成后将整树续期，期间不可发起新的额外派生。
                      </span>
                    </span>
                  </div>
                ) : null}

                {loading ? (
                  <div className={wtStyles.heroFrameShell}>
                    <SkeletonBlock variant="media" icon="sparkles" aspectRatio="16 / 10" />
                  </div>
                ) : isGenerating ? (
                  <div className={count > 1 ? styles.generatingGrid : styles.singleLightbox}>
                    {Array.from({ length: Math.min(4, count) }, (_, i) => (
                      <div key={i} className={styles.developingCard}>
                        <div className={styles.developingShimmer} />
                        <div className={styles.developingLabel}>
                          <Icon name="loader" className={styles.spin} size={20} />
                          <strong>
                            {activeTask?.status === 'queued'
                              ? '任务排队中…'
                              : `${status} · ${i + 1}/${count}`}
                          </strong>
                          <span>
                            {isSubmitting
                              ? '等待后端确认，请暂勿离开'
                              : '后端已接收，工作树实时同步中'}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : error ? (
                  <section className={styles.recoveryAlert} role="alert" style={{ width: '100%' }}>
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
                    <p>
                      写下描述或从图库挑选参考图。开启左侧「默认选用上一次生成的图片」后，连续改图会自动延续工作树分支。
                    </p>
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
                ) : !activeHeroFrame ? (
                  <p className={styles.fieldMeta}>模型没有返回图片，请检查模型是否支持生图。</p>
                ) : activeFrameFailed ? (
                  <div role="alert" className={styles.recoveryAlert} style={{ width: '100%' }}>
                    <p>图片加载失败，可能已过期或被删除。</p>
                    <div className={styles.recoveryActions}>
                      <RippleButton
                        type="button"
                        className={styles.recoveryBtnPrimary}
                        onClick={() => {
                          setFailedKeys((prev) => {
                            const next = { ...prev }
                            delete next[activeHeroFrame.key]
                            return next
                          })
                          onImageLoadError?.()
                        }}
                      >
                        刷新任务
                      </RippleButton>
                      <Link to="/gallery" className={styles.recoveryBtnTonal}>
                        打开图库
                      </Link>
                    </div>
                  </div>
                ) : (
                  <div className={wtStyles.heroFrameShell}>
                    {result.text ? <p className={wtStyles.stageResultText}>{result.text}</p> : null}

                    <figure className={wtStyles.heroFigure}>
                      <div className={wtStyles.heroMediaStage}>
                        {images.length > 1 ? (
                          <>
                            <RippleButton
                              type="button"
                              rippleTone="light"
                              className={`${wtStyles.pageArrowBtn} ${wtStyles.pageArrowPrev}`}
                              aria-label="上一帧"
                              title="上一帧"
                              onClick={() => stepHeroFrame(-1)}
                            >
                              <Icon name="chevron-left" size={18} />
                            </RippleButton>
                            <RippleButton
                              type="button"
                              rippleTone="light"
                              className={`${wtStyles.pageArrowBtn} ${wtStyles.pageArrowNext}`}
                              aria-label="下一帧"
                              title="下一帧"
                              onClick={() => stepHeroFrame(1)}
                            >
                              <Icon name="chevron-right" size={18} />
                            </RippleButton>
                            <span className={wtStyles.heroFrameCounterOverlay}>
                              {activeHeroFrame.label} / {String(images.length).padStart(2, '0')}
                            </span>
                          </>
                        ) : null}

                        <RippleButton
                          type="button"
                          rippleTone="light"
                          className={wtStyles.heroMediaBtn}
                          aria-label={`查看大图与原图 ${activeHeroFrame.label}`}
                          onClick={() => openCanvasLightbox(activeHeroFrame.key)}
                        >
                          <img
                            className={wtStyles.heroMediaImg}
                            src={activeHeroFrame.previewSrc}
                            alt={`生成图片 ${clampedFrameIndex + 1}`}
                            onLoad={(e) => {
                              if (
                                (activeHeroFrame.width == null || activeHeroFrame.height == null) &&
                                e.currentTarget.naturalWidth > 0
                              ) {
                                recordFallbackDimensions(
                                  activeHeroFrame.key,
                                  e.currentTarget.naturalWidth,
                                  e.currentTarget.naturalHeight,
                                )
                              }
                            }}
                            onError={() => {
                              setFailedKeys((prev) => ({ ...prev, [activeHeroFrame.key]: true }))
                              onImageLoadError?.()
                            }}
                          />
                          {activeHeroFrame.isAnimated ? (
                            <span className={styles.mediaCornerBadge} aria-label="GIF 动图">
                              <span className={styles.mediaCornerDot} aria-hidden="true" />
                              <span>GIF</span>
                            </span>
                          ) : null}
                          <span className={styles.canvasZoomHint}>
                            <Icon name="eye" size={14} />
                            <span>
                              {activeHeroFrame.isAnimated ? '查看动图原图' : '查看大图 · 原图'}
                            </span>
                          </span>
                        </RippleButton>
                      </div>

                      <figcaption className={wtStyles.heroCaptionCompact}>
                        <span className={wtStyles.heroCaptionLeft}>
                          <strong>{activeHeroFrame.label}</strong>
                          <span className={styles.canvasFrameHint}>
                            {activeHeroFrame.hasThumbnail
                              ? '· 缩略预览'
                              : activeHeroFrame.isAnimated
                                ? '· 动图原图'
                                : activeHeroFrame.isLegacy
                                  ? '· 原图直出'
                                  : ''}
                          </span>
                        </span>
                        <span className={wtStyles.heroCaptionRight}>
                          <span>
                            {activeHeroFrame.sizeLabel ??
                              (typeof activeHeroFrame.bytes === 'number' && activeHeroFrame.bytes > 0
                                ? formatBytes(activeHeroFrame.bytes)
                                : '')}
                          </span>
                          <a
                            href={activeHeroFrame.originalSrc}
                            download={activeHeroFrame.file}
                            className={styles.canvasFrameDownloadBtn}
                            aria-label={`下载原图 ${activeHeroFrame.label}`}
                            title={
                              typeof activeHeroFrame.bytes === 'number' && activeHeroFrame.bytes > 0
                                ? `下载原图（${formatBytes(activeHeroFrame.bytes)}）`
                                : '下载原图'
                            }
                          >
                            <Icon name="download" size={13} />
                          </a>
                        </span>
                      </figcaption>
                    </figure>

                    {/* Multi-Image Frame Pager Strip */}
                    {images.length > 1 ? (
                      <div className={wtStyles.framePagerBar} aria-label="同任务多图翻页切换" data-no-swipe="true">
                        <div className={wtStyles.frameThumbList}>
                          {images.map((img, idx) => {
                            const isCurrent = idx === clampedFrameIndex
                            return (
                              <RippleButton
                                key={img.key}
                                type="button"
                                aria-pressed={isCurrent}
                                className={`${wtStyles.frameThumbBtn} ${
                                  isCurrent ? wtStyles.frameThumbBtnActive : ''
                                }`}
                                onClick={() => onActiveFrameIndexChange(idx)}
                              >
                                <img
                                  src={img.previewSrc}
                                  alt=""
                                  className={wtStyles.frameThumbMiniImg}
                                />
                                <span>{String(idx + 1).padStart(2, '0')}</span>
                              </RippleButton>
                            )
                          })}
                        </div>
                        <span className={wtStyles.framePagerMeta}>
                          翻页同步参考帧 · 共 {images.length} 张
                        </span>
                      </div>
                    ) : null}

                    {activeFrameWarning ? (
                      <p role="status" className={styles.sizeWarningBanner} style={{ width: '100%' }}>
                        <Icon name="alert-circle" size={15} />
                        <span>{activeFrameWarning} 原图已保留。</span>
                      </p>
                    ) : null}
                  </div>
                )}
              </div>
            </div>

            {/* Right Collapsible Branch Rail (Desktop) */}
            {effectiveTree ? (
              <WorktreeRail
                tree={effectiveTree}
                activeNodeId={activeTask?.id ?? ''}
                expanded={isRailExpanded}
                onToggleExpanded={() =>
                  setRailExpandOverride({
                    treeId: effectiveTree.treeId,
                    expanded: !isRailExpanded,
                  })
                }
                onOpenGlobalGraph={() => setGlobalGraphOpen(true)}
                onSelectNode={onSelectWorktreeNode}
                onZoomNode={openWorktreeNodeLightbox}
              />
            ) : null}
          </div>
        </>
      )}

      {/* Mobile Worktree Drawer Sheet */}
      {effectiveTree ? (
        <WorktreeMobileSheet
          open={mobileTreeSheetOpen}
          tree={effectiveTree}
          activeNodeId={activeTask?.id ?? ''}
          onClose={() => setMobileTreeSheetOpen(false)}
          onOpenGlobalGraph={() => setGlobalGraphOpen(true)}
          onSelectNode={onSelectWorktreeNode}
          onZoomNode={openWorktreeNodeLightbox}
        />
      ) : null}

      {/* Unified Progressive Lightbox (Pure Fast Fade + Fullscreen Side Arrows) */}
      <ProgressiveLightbox
        items={activeLightboxItems}
        activeKey={effectiveLightboxKey}
        openSeq={lightboxCtx?.seq ?? 0}
        overlayId="studio-overlay-root"
        onStep={(nextItem) =>
          setLightboxCtx((prev) => (prev ? { ...prev, key: nextItem.key } : null))
        }
        onClose={() => setLightboxCtx(null)}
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
