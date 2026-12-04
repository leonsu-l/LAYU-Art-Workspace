import { useCallback, useMemo, useRef, useState, type ReactNode } from 'react'
import { Icon } from '../components/Icon'
import {
  formatImageDimensions,
  isAnimatedImageMime,
  resolvePreviewImageSrc,
} from '../utils/imageMedia'
import { formatBytes } from '../utils/retentionFormat'
import { LabIcon } from './LabIcon'
import { ProgressiveLightbox, type ProgressiveLightboxItem } from './ProgressiveLightbox'
import { RippleButton } from './Ripple'
import { ShimmerImage, SkeletonBlock, SkeletonTextStack } from './Skeleton'
import styles from './Pages.module.css'

const retentionToneClass = {
  permanent: styles.retentionChipPermanent,
  timed: styles.retentionChipTimed,
  urgent: styles.retentionChipUrgent,
}

interface Artwork {
  key: string
  url: string
  thumbnailUrl?: string | null
  width?: number | null
  height?: number | null
  mimeType?: string
  prompt: string
  model: string
  createdAt: string
  bytes: number
  dimensions?: string
  groupCount?: number
}

function groupLabel(item: Artwork) {
  return item.groupCount === undefined
    ? '按任务整组保存'
    : item.groupCount > 1
      ? `同组 ${item.groupCount} 张`
      : '单图作品'
}

export function GalleryView<T extends Artwork>({
  items,
  selectedKeys,
  onSelection,
  onGoWorkbench,
  onRefresh,
  onDownload,
  onDeleteOne,
  onDeleteSelected,
  isRefreshing,
  showListSkeleton,
  showMediaSkeleton = false,
  deleting = false,
  error,
  overlayId,
  retention,
  notice,
  onBeforePreview,
  onImageError,
  onRetrySuccess,
}: {
  items: T[]
  selectedKeys: string[]
  onSelection: (keys: string[]) => void
  onGoWorkbench: () => void
  onRefresh: () => void
  onDownload: (item: T) => void
  onDeleteOne: (item: T) => void
  onDeleteSelected: (items: T[]) => void
  isRefreshing: boolean
  showListSkeleton: boolean
  showMediaSkeleton?: boolean
  deleting?: boolean
  error?: string | null
  overlayId: string
  retention?: {
    policyLabel: string
    describe: (item: T) => { tone: 'permanent' | 'timed' | 'urgent'; shortLabel: string; detailLabel: string }
  }
  onImageError?: (item: T) => void
  onRetrySuccess?: (item: T) => void
  notice?: ReactNode
  onBeforePreview?: (item: T) => boolean
}) {
  const [previewKey, setPreviewKey] = useState<string | null>(null)
  const [openSeq, setOpenSeq] = useState(0)
  const thumbRefs = useRef<Record<string, HTMLButtonElement | null>>({})

  const effectivePreviewKey = items.some((i) => i.key === previewKey) ? previewKey : null
  const selectedSet = new Set(selectedKeys)
  const allSelected = items.length > 0 && items.every((item) => selectedSet.has(item.key))

  const lightboxItems = useMemo<Array<ProgressiveLightboxItem & { raw: T }>>(
    () =>
      items.map((item) => ({
        key: item.key,
        url: item.url,
        thumbnailUrl: item.thumbnailUrl ?? null,
        width: item.width ?? null,
        height: item.height ?? null,
        mimeType: item.mimeType || 'image/png',
        bytes: item.bytes,
        prompt: item.prompt,
        model: item.model,
        createdAt: item.createdAt,
        groupLabel: groupLabel(item),
        retentionDetail: retention ? retention.describe(item).detailLabel : null,
        raw: item,
      })),
    [items, retention],
  )

  const getOriginElement = useCallback((key: string) => thumbRefs.current[key] ?? null, [])

  function openPreview(item: T) {
    if (onBeforePreview?.(item) === false) return
    setOpenSeq((seq) => seq + 1)
    setPreviewKey(item.key)
  }

  return (
    <div className={styles.pageWrap}>
      <header className={styles.pageHeader}>
        <div className={styles.pageTitleGroup}>
          <span className={styles.pageEyebrow}>STUDIO GALLERY</span>
          <h1 className={styles.pageTitle}>我的图库</h1>
          <p className={styles.pageSub}>
            网格优先使用高质量低占用缩略图 · 点击卡片无缝渐进查看原图、提示词与任务分组
          </p>
        </div>

        <div className={styles.pageHeaderActions}>
          {(retention || showListSkeleton) &&
            (showListSkeleton ? (
              <SkeletonBlock variant="pill" width={148} height={30} />
            ) : (
              <span className={styles.policyPill}>
                <LabIcon name="clock" size={14} />
                <span>新图{retention?.policyLabel}</span>
              </span>
            ))}
          {showListSkeleton ? (
            <SkeletonBlock variant="pill" width={132} height={30} staggerIndex={retention ? 1 : 0} />
          ) : (
            <span className={styles.summaryPill}>
              已存 {items.length} 张 · {formatBytes(items.reduce((sum, i) => sum + i.bytes, 0))}
            </span>
          )}
          <RippleButton
            type="button"
            className={styles.tonalBtn}
            disabled={isRefreshing || deleting}
            onClick={onRefresh}
          >
            <Icon name="loader" size={14} />
            <span>{isRefreshing ? '正在刷新…' : '刷新图库'}</span>
          </RippleButton>
          <RippleButton type="button" className={styles.primaryBtn} onClick={onGoWorkbench}>
            <Icon name="plus" size={15} />
            <span>创建新作品</span>
          </RippleButton>
        </div>
      </header>

      {error && (
        <p className={styles.cautionBanner} role="alert">
          {error}
        </p>
      )}
      {notice}

      <div className={styles.toolbarCard}>
        {showListSkeleton ? (
          <>
            <div className={styles.toolbarLeft}>
              <SkeletonBlock variant="text" width={retention ? 168 : 116} height={13} />
            </div>
            <div className={styles.toolbarRight}>
              <SkeletonBlock variant="rect" width={92} height={38} radius={12} />
              <SkeletonBlock variant="pill" width={76} height={28} staggerIndex={1} />
              <SkeletonBlock variant="pill" width={104} height={38} radius={19} staggerIndex={2} />
            </div>
          </>
        ) : (
          <>
            <div className={styles.toolbarLeft}>
              <span className={styles.monoMeta}>
                共 {items.length} {retention ? '张作品 · 每张按各自显示时间过期' : '张云端作品'}
              </span>
            </div>

            <div className={styles.toolbarRight}>
              <RippleButton
                type="button"
                aria-pressed={allSelected}
                className={`${styles.selectToggleBtn} ${allSelected ? styles.selectToggleActive : ''}`}
                disabled={deleting || !items.length}
                onClick={() => onSelection(allSelected ? [] : items.map((item) => item.key))}
              >
                <Icon name={allSelected ? 'check' : 'grid'} size={14} />
                <span>{allSelected ? '取消全选' : '全选当前'}</span>
              </RippleButton>

              <span className={styles.countChip}>已选 {selectedKeys.length} 张</span>

              <RippleButton
                type="button"
                className={styles.dangerTonalBtn}
                disabled={deleting || selectedKeys.length === 0}
                onClick={() => onDeleteSelected(items.filter((i) => selectedSet.has(i.key)))}
              >
                <Icon name="trash" size={14} />
                <span>删除所选</span>
              </RippleButton>
            </div>
          </>
        )}
      </div>

      {/* Contact-Sheet Grid */}
      {showListSkeleton ? (
        <div
          className={styles.galleryGrid}
          role="status"
          aria-busy="true"
          aria-label="正在加载图库作品"
        >
          {Array.from({ length: 5 }, (_, idx) => (
            <article key={idx} className={styles.galleryCard} aria-hidden="true">
              <div className={styles.galleryCardTop}>
                <SkeletonBlock variant="pill" width={22} height={12} staggerIndex={idx} />
                <SkeletonBlock
                  variant="text"
                  width="54%"
                  height={12}
                  staggerIndex={idx}
                  style={{ flex: 1 }}
                />
                <SkeletonBlock variant="rect" width={22} height={22} radius={7} staggerIndex={idx} />
              </div>

              <SkeletonBlock
                variant="media"
                aspectRatio="4 / 3"
                radius={14}
                icon="image"
                iconSize={22}
                staggerIndex={idx}
              />

              <SkeletonTextStack widths={['94%', '66%']} lineHeight={13} staggerIndex={idx} />

              <div className={styles.galleryMeta}>
                <div className={styles.galleryBadgeGroup}>
                  <SkeletonBlock
                    variant="rect"
                    width={retention ? 62 : 68}
                    height={22}
                    radius="var(--md-sys-shape-corner-small)"
                    staggerIndex={idx}
                  />
                  {retention && (
                    <SkeletonBlock
                      variant="rect"
                      width={78}
                      height={22}
                      radius="var(--md-sys-shape-corner-small)"
                      staggerIndex={idx + 1}
                    />
                  )}
                </div>
                <SkeletonBlock variant="text" width={96} height={11} staggerIndex={idx + 1} />
              </div>

              <div className={styles.galleryCardActions}>
                <SkeletonBlock
                  variant="pill"
                  height={32}
                  radius={16}
                  staggerIndex={idx}
                  style={{ flex: 1 }}
                />
                <SkeletonBlock
                  variant="pill"
                  height={32}
                  radius={16}
                  staggerIndex={idx + 1}
                  style={{ flex: 1 }}
                />
                <SkeletonBlock variant="pill" width={34} height={32} radius={16} staggerIndex={idx + 2} />
              </div>
            </article>
          ))}
        </div>
      ) : !items.length ? (
        !error &&
        (retention ? (
          <section className={styles.galleryEmptyCard}>
            <h2>还没有作品</h2>
            <p>
              新生成的图片默认<strong>{retention.policyLabel}</strong>，到期后整组自动删除。
            </p>
            <RippleButton type="button" className={styles.primaryBtn} onClick={onGoWorkbench}>
              <Icon name="sparkles" size={15} />
              <span>去生成图片</span>
            </RippleButton>
          </section>
        ) : (
          <section className={styles.detailCard}>
            <h2>图库里还没有作品</h2>
            <p>在工作台生成第一张图片后，会自动收录到这里。</p>
          </section>
        ))
      ) : (
        <div className={styles.galleryGrid}>
          {items.map((item, idx) => {
            const selected = selectedSet.has(item.key)
            const summary = retention?.describe(item)
            const previewSrc =
              resolvePreviewImageSrc({
                thumbnailUrl: item.thumbnailUrl,
                url: item.url,
                mimeType: item.mimeType,
              }) ?? item.url
            const isAnimated = isAnimatedImageMime(item.mimeType)
            const dimsLabel =
              formatImageDimensions(item.width, item.height) ??
              item.dimensions ??
              new Date(item.createdAt).toLocaleDateString()

            return (
              <article
                key={item.key}
                className={`${styles.galleryCard} ${selected ? styles.galleryCardSelected : ''}`}
              >
                <div className={styles.galleryCardTop}>
                  <span className={styles.frameCode}>{String(idx + 1).padStart(2, '0')}</span>
                  <span className={styles.modelChip}>{item.model}</span>
                  <RippleButton
                    type="button"
                    aria-pressed={selected}
                    aria-label={`选择作品 ${idx + 1}`}
                    className={`${styles.cardCheckBtn} ${selected ? styles.cardCheckBtnActive : ''}`}
                    disabled={deleting}
                    onClick={() =>
                      onSelection(
                        selected
                          ? selectedKeys.filter((k) => k !== item.key)
                          : [...selectedKeys, item.key],
                      )
                    }
                  >
                    <Icon name="check" size={14} className={styles.checkGlyph} />
                  </RippleButton>
                </div>

                <RippleButton
                  ref={(el) => {
                    thumbRefs.current[item.key] = el
                  }}
                  type="button"
                  rippleTone="light"
                  className={`${styles.galleryThumbBtn} ${effectivePreviewKey === item.key ? styles.galleryThumbHidden : ''}`}
                  onClick={() => openPreview(item)}
                >
                  <ShimmerImage
                    onError={() => onImageError?.(item)}
                    src={previewSrc}
                    alt={item.prompt || `作品 ${idx + 1}`}
                    aspectRatio="4 / 3"
                    radius={14}
                    forceSkeleton={showMediaSkeleton}
                    staggerIndex={idx}
                  />
                  {isAnimated ? (
                    <span className={styles.mediaCornerBadge} aria-label="GIF 动图">
                      <span className={styles.mediaCornerDot} aria-hidden="true" />
                      <span>GIF</span>
                    </span>
                  ) : null}
                  <span className={styles.thumbOverlay}>
                    <Icon name="eye" size={15} />
                    <span>{isAnimated ? '查看动图原图' : '查看原图'}</span>
                  </span>
                </RippleButton>

                <p className={styles.galleryPrompt}>{item.prompt}</p>

                <div className={styles.galleryMeta}>
                  <div className={styles.galleryBadgeGroup}>
                    <span className={styles.sourceServer}>{groupLabel(item)}</span>
                    {summary && (
                      <span
                        className={`${styles.retentionChip} ${retentionToneClass[summary.tone]}`}
                        title={summary.detailLabel}
                      >
                        <LabIcon name="clock" size={11} />
                        <span>{summary.shortLabel}</span>
                      </span>
                    )}
                  </div>
                  <span className={styles.monoMeta}>
                    {dimsLabel} · {formatBytes(item.bytes)}
                  </span>
                </div>

                <div className={styles.galleryCardActions}>
                  <RippleButton
                    type="button"
                    className={styles.cardGhostBtn}
                    onClick={() => openPreview(item)}
                  >
                    <Icon name="eye" size={14} />
                    <span>预览原图</span>
                  </RippleButton>
                  <RippleButton
                    type="button"
                    className={styles.cardGhostBtn}
                    onClick={() => onDownload(item)}
                  >
                    <Icon name="download" size={14} />
                    <span>下载原图</span>
                  </RippleButton>
                  <RippleButton
                    type="button"
                    className={styles.cardDangerBtn}
                    aria-label={`删除作品 ${idx + 1}`}
                    disabled={deleting}
                    onClick={() => onDeleteOne(item)}
                  >
                    <Icon name="trash" size={14} />
                  </RippleButton>
                </div>
              </article>
            )
          })}
        </div>
      )}

      <footer className={styles.safetyFooter}>
        <Icon name="shield" size={15} />
        <span>
          {retention
            ? '删除或到期时，同一任务的全部图片会一起删除，不退回已用额度。'
            : '作品与任务历史双向同步：删除任一作品将连带删除所属任务及同组全部图片，此操作无法撤销。'}
        </span>
      </footer>

      <ProgressiveLightbox
        items={lightboxItems}
        activeKey={effectivePreviewKey}
        openSeq={openSeq}
        overlayId={overlayId}
        deleting={deleting}
        getOriginElement={getOriginElement}
        onStep={(nextItem) => {
          if (onBeforePreview?.(nextItem.raw) === false) {
            setPreviewKey(null)
            return
          }
          setPreviewKey(nextItem.key)
        }}
        onClose={() => setPreviewKey(null)}
        onDownload={(item) => onDownload(item.raw)}
        onDelete={(item) => onDeleteOne(item.raw)}
        onImageError={(item) => onImageError?.(item.raw)}
        onRetrySuccess={(item) => onRetrySuccess?.(item.raw)}
      />
    </div>
  )
}
