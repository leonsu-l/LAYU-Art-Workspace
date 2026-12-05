import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import { createPortal } from 'react-dom'
import { Icon } from '../components/Icon'
import {
  formatImageDimensions,
  hasDistinctThumbnail,
  isAnimatedImageMime,
} from '../utils/imageMedia'
import { formatBytes } from '../utils/retentionFormat'
import { LabIcon } from './LabIcon'
import { RippleButton } from './Ripple'
import pagesStyles from './Pages.module.css'
import styles from './ProgressiveLightbox.module.css'

export interface ProgressiveLightboxItem {
  key: string
  url: string
  thumbnailUrl?: string | null
  width?: number | null
  height?: number | null
  mimeType: string
  bytes?: number | null
  prompt?: string
  model?: string
  createdAt?: string
  groupLabel?: string
  retentionDetail?: string | null
}

type OriginalLoadState = 'direct' | 'loading' | 'loaded' | 'error'

function cancelAnimations(list: Animation[]) {
  for (const anim of list) {
    try {
      anim.cancel()
    } catch {
      // Ignore canceled or already released animations
    }
  }
}

export function ProgressiveLightbox<T extends ProgressiveLightboxItem>({
  items,
  activeKey,
  openSeq,
  overlayId,
  deleting = false,
  onStep,
  onClose,
  onDownload,
  onDelete,
  onImageError,
  onRetrySuccess,
}: {
  items: T[]
  activeKey: string | null
  openSeq: number
  overlayId: string
  deleting?: boolean
  onStep: (nextItem: T, delta: -1 | 1) => void
  onClose: () => void
  onDownload: (item: T) => void
  onDelete?: (item: T) => void
  onImageError?: (item: T) => void
  onRetrySuccess?: (item: T) => void
}) {
  const activeIndex = items.findIndex((item) => item.key === activeKey)
  const activeItem = activeIndex >= 0 ? items[activeIndex] : null

  const [closingSeq, setClosingSeq] = useState<number | null>(null)
  const [hudHiddenSeq, setHudHiddenSeq] = useState<number | null>(null)
  const [expandedPromptId, setExpandedPromptId] = useState<string | null>(null)

  const isClosing = closingSeq === openSeq
  const hudVisible = hudHiddenSeq !== openSeq
  const promptId = activeItem ? `${openSeq}:${activeItem.key}` : ''
  const promptExpanded = Boolean(activeItem) && expandedPromptId === promptId

  // Keyed progressive state resets synchronously on activeItem/openSeq change with zero stale flash.
  const requestId = activeItem ? `${openSeq}:${activeItem.key}` : ''
  const [loadResult, setLoadResult] = useState<{
    id: string
    state: OriginalLoadState
    retryNonce: number
  }>({ id: '', state: 'loading', retryNonce: 0 })
  const [decodedDims, setDecodedDims] = useState<{
    key: string
    w: number
    h: number
  } | null>(null)

  const scrimRef = useRef<HTMLDivElement | null>(null)
  const surfaceRef = useRef<HTMLDivElement | null>(null)
  const frameRef = useRef<HTMLDivElement | null>(null)

  const lastLaunchSeqRef = useRef(0)
  const lastActiveKeyRef = useRef<string | null>(null)
  const isClosingRef = useRef(false)
  const closeSessionRef = useRef(0)
  const openAnimsRef = useRef<Animation[]>([])
  const stepAnimsRef = useRef<Animation[]>([])
  const closeAnimsRef = useRef<Animation[]>([])
  const closeTimerRef = useRef<number | null>(null)

  const hasSeparateThumbnail = hasDistinctThumbnail(activeItem?.thumbnailUrl, activeItem?.url)
  const activeRetryNonce = loadResult.id === requestId ? loadResult.retryNonce : 0
  const effectiveLoadState: OriginalLoadState = !activeItem
    ? 'direct'
    : !hasSeparateThumbnail
      ? 'direct'
      : loadResult.id === requestId
        ? loadResult.state
        : 'loading'

  const finalizeClose = useCallback(
    (sessionId?: number) => {
      if (sessionId !== undefined && sessionId !== closeSessionRef.current) return
      if (closeTimerRef.current !== null) {
        window.clearTimeout(closeTimerRef.current)
        closeTimerRef.current = null
      }
      openAnimsRef.current = []
      stepAnimsRef.current = []
      isClosingRef.current = false
      setClosingSeq(null)
      setExpandedPromptId(null)
      setLoadResult({ id: '', state: 'loading', retryNonce: 0 })
      setDecodedDims(null)
      onClose()
    },
    [onClose],
  )

  const closePreview = useCallback(() => {
    if (!activeItem || isClosingRef.current) return
    const sessionId = ++closeSessionRef.current

    const reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches

    const scrimEl = scrimRef.current

    if (reducedMotion || !scrimEl || typeof scrimEl.animate !== 'function') {
      finalizeClose(sessionId)
      return
    }

    isClosingRef.current = true
    setClosingSeq(openSeq)

    const currentOpacity = Number(window.getComputedStyle(scrimEl).opacity)
    cancelAnimations(openAnimsRef.current)
    cancelAnimations(stepAnimsRef.current)
    openAnimsRef.current = []
    stepAnimsRef.current = []

    const fadeOutAnim = scrimEl.animate(
      [
        { opacity: Number.isFinite(currentOpacity) ? currentOpacity : 1 },
        { opacity: 0 },
      ],
      { duration: 110, easing: 'ease-in', fill: 'forwards' },
    )
    closeAnimsRef.current = [fadeOutAnim]
    closeTimerRef.current = window.setTimeout(() => finalizeClose(sessionId), 160)
    fadeOutAnim.finished.then(
      () => finalizeClose(sessionId),
      () => {},
    )
  }, [activeItem, finalizeClose, openSeq])

  const stepPreview = useCallback(
    (delta: -1 | 1) => {
      if (activeIndex < 0 || items.length <= 1 || isClosingRef.current) return
      const next = items[(activeIndex + delta + items.length) % items.length]
      setExpandedPromptId(null)
      onStep(next, delta)
    },
    [activeIndex, items, onStep],
  )

  useLayoutEffect(() => {
    if (!activeItem) {
      cancelAnimations(openAnimsRef.current)
      cancelAnimations(stepAnimsRef.current)
      cancelAnimations(closeAnimsRef.current)
      openAnimsRef.current = []
      stepAnimsRef.current = []
      closeAnimsRef.current = []
      lastActiveKeyRef.current = null
      return
    }

    const reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    if (reducedMotion) {
      lastLaunchSeqRef.current = openSeq
      lastActiveKeyRef.current = activeItem.key
      return
    }

    const scrimEl = scrimRef.current
    const frameEl = frameRef.current
    if (!scrimEl || typeof scrimEl.animate !== 'function') return

    const isFreshLaunch = openSeq !== lastLaunchSeqRef.current
    if (!isFreshLaunch) {
      if (lastActiveKeyRef.current !== activeItem.key) {
        lastActiveKeyRef.current = activeItem.key
        cancelAnimations(stepAnimsRef.current)
        if (frameEl && typeof frameEl.animate === 'function') {
          const stepAnim = frameEl.animate(
            [{ opacity: 0.72 }, { opacity: 1 }],
            { duration: 110, easing: 'ease-out', fill: 'none' },
          )
          stepAnimsRef.current = [stepAnim]
        }
      }
      return
    }

    lastLaunchSeqRef.current = openSeq
    lastActiveKeyRef.current = activeItem.key
    closeSessionRef.current += 1
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current)
      closeTimerRef.current = null
    }
    isClosingRef.current = false

    cancelAnimations(closeAnimsRef.current)
    cancelAnimations(openAnimsRef.current)
    cancelAnimations(stepAnimsRef.current)
    closeAnimsRef.current = []
    openAnimsRef.current = []
    stepAnimsRef.current = []

    const fadeInAnim = scrimEl.animate([{ opacity: 0 }, { opacity: 1 }], {
      duration: 140,
      easing: 'ease-out',
      fill: 'none',
    })
    openAnimsRef.current = [fadeInAnim]
  }, [activeItem, openSeq])

  useEffect(() => {
    return () => {
      if (closeTimerRef.current !== null) window.clearTimeout(closeTimerRef.current)
      cancelAnimations(openAnimsRef.current)
      cancelAnimations(stepAnimsRef.current)
      cancelAnimations(closeAnimsRef.current)
    }
  }, [])

  useEffect(() => {
    if (!activeItem) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Tab') {
        const controls = Array.from(
          surfaceRef.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [],
        ).filter((el) => !el.closest('[inert]'))
        const edge = event.shiftKey ? controls[0] : controls.at(-1)
        if (document.activeElement === edge) {
          event.preventDefault()
          ;(event.shiftKey ? controls.at(-1) : controls[0])?.focus()
        }
      } else if (event.key === 'Escape') {
        closePreview()
      } else if (event.key === 'ArrowLeft') {
        event.preventDefault()
        stepPreview(-1)
      } else if (event.key === 'ArrowRight') {
        event.preventDefault()
        stepPreview(1)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [activeItem, closePreview, stepPreview])

  const isPreviewOpen = Boolean(activeItem)
  useLayoutEffect(() => {
    if (!isPreviewOpen) return
    const overlay = document.getElementById(overlayId)
    const trigger = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const siblings = Array.from(overlay?.parentElement?.children ?? []).filter(
      (el): el is HTMLElement =>
        el instanceof HTMLElement &&
        el !== overlay &&
        !el.inert &&
        !el.hasAttribute('data-studio-notice'),
    )
    siblings.forEach((el) => {
      el.inert = true
    })
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const closeBtn = overlay?.querySelector<HTMLButtonElement>('[aria-label="关闭预览"]')
    closeBtn?.focus({ preventScroll: true })
    return () => {
      siblings.forEach((el) => {
        el.inert = false
      })
      document.body.style.overflow = overflow
      if (trigger?.isConnected) trigger.focus({ preventScroll: true })
    }
  }, [isPreviewOpen, overlayId])

  if (!activeItem || typeof document === 'undefined') return null

  const baseSrc = hasSeparateThumbnail && activeItem.thumbnailUrl ? activeItem.thumbnailUrl : activeItem.url
  const dimsText =
    formatImageDimensions(activeItem.width, activeItem.height) ??
    (decodedDims?.key === activeItem.key ? `${decodedDims.w} × ${decodedDims.h}` : null)
  const sizeText =
    typeof activeItem.bytes === 'number' && Number.isFinite(activeItem.bytes) && activeItem.bytes > 0
      ? formatBytes(activeItem.bytes)
      : null
  const animated = isAnimatedImageMime(activeItem.mimeType)
  const showSoftBase = hasSeparateThumbnail && effectiveLoadState === 'loading'
  const showOriginalLayer = hasSeparateThumbnail && effectiveLoadState === 'loaded'
  const mountOriginalLayer = hasSeparateThumbnail && effectiveLoadState !== 'error'

  const subMetaParts = [
    activeItem.retentionDetail || null,
    activeItem.groupLabel || null,
    sizeText,
    activeItem.createdAt ? new Date(activeItem.createdAt).toLocaleString() : null,
  ].filter((part): part is string => Boolean(part))

  function handleRetryOriginal() {
    setLoadResult({
      id: requestId,
      state: 'loading',
      retryNonce: activeRetryNonce + 1,
    })
  }

  return createPortal(
    <div
      ref={scrimRef}
      className={`${pagesStyles.lightboxScrim} ${isClosing ? pagesStyles.lightboxClosing : ''}`}
      role="dialog"
      aria-modal="true"
      aria-label="作品原图预览"
      data-no-swipe="true"
    >
      <div className={pagesStyles.lightboxBackdrop} aria-hidden="true" />
      <div
        ref={surfaceRef}
        className={pagesStyles.lightboxSurface}
        onClick={(e) => {
          if (e.target === e.currentTarget) closePreview()
        }}
      >
        <div
          className={pagesStyles.lightboxCanvas}
          onClick={(e) => {
            if (e.target === e.currentTarget) closePreview()
          }}
        >
          <div
            ref={frameRef}
            className={styles.progressiveFrame}
            onClick={() => setHudHiddenSeq((prev) => (prev === openSeq ? null : openSeq))}
            title={hudVisible ? '点击图片隐藏悬浮信息栏' : '点击图片显示信息栏'}
          >
            {/* First-frame instant placeholder (thumbnail when available, otherwise original directly) */}
            <img
              className={`${styles.progressiveBaseImg} ${showSoftBase ? styles.progressiveBaseSoft : ''}`}
              src={baseSrc}
              alt={activeItem.prompt || '生成的图片'}
              onLoad={(e) => {
                if (
                  !hasSeparateThumbnail &&
                  !activeItem.width &&
                  !activeItem.height &&
                  e.currentTarget.naturalWidth > 0
                ) {
                  setDecodedDims({
                    key: activeItem.key,
                    w: e.currentTarget.naturalWidth,
                    h: e.currentTarget.naturalHeight,
                  })
                }
              }}
              onError={() => {
                finalizeClose()
                onImageError?.(activeItem)
              }}
            />

            {/* Single-fetch progressive original layer cross-fades cleanly on top (no duplicate requests under no-store) */}
            {mountOriginalLayer ? (
              <img
                key={`${requestId}:${activeRetryNonce}`}
                className={`${styles.progressiveOriginalImg} ${showOriginalLayer ? styles.progressiveOriginalReady : ''}`}
                src={activeItem.url}
                alt=""
                aria-hidden="true"
                onLoad={(e) => {
                  if (
                    !activeItem.width &&
                    !activeItem.height &&
                    e.currentTarget.naturalWidth > 0
                  ) {
                    setDecodedDims({
                      key: activeItem.key,
                      w: e.currentTarget.naturalWidth,
                      h: e.currentTarget.naturalHeight,
                    })
                  }
                  setLoadResult({
                    id: requestId,
                    state: 'loaded',
                    retryNonce: activeRetryNonce,
                  })
                  if (activeRetryNonce > 0) {
                    onRetrySuccess?.(activeItem)
                  }
                }}
                onError={() => {
                  setLoadResult({
                    id: requestId,
                    state: 'error',
                    retryNonce: activeRetryNonce,
                  })
                }}
              />
            ) : null}
          </div>
        </div>

        {/* Top Floating Frosted Strip */}
        <div className={`${pagesStyles.lightboxTopBar} ${styles.hudTopBarLayout}`}>
          <div className={styles.hudPrimaryRow}>
            <div className={`${pagesStyles.hudGlassPill} ${!hudVisible ? pagesStyles.hudItemHidden : ''}`}>
              <span className={pagesStyles.hudIndexChip}>
                {String(activeIndex + 1).padStart(2, '0')} / {String(items.length).padStart(2, '0')}
              </span>
              <span className={pagesStyles.hudSpecText}>{activeItem.model || '作品预览'}</span>
            </div>
          </div>

          <div className={styles.hudStatusWrap}>
            {effectiveLoadState === 'loading' ? (
              <div
                role="status"
                aria-live="polite"
                className={`${styles.hudStatePill} ${styles.hudStatePillLoading} ${!hudVisible ? pagesStyles.hudItemHidden : ''}`}
              >
                <span className={styles.hudSpinner} aria-hidden="true" />
                <span>正在加载原图…</span>
              </div>
            ) : effectiveLoadState === 'loaded' ? (
              <div
                role="status"
                aria-live="polite"
                className={`${styles.hudStatePill} ${styles.hudStatePillReady} ${!hudVisible ? pagesStyles.hudItemHidden : ''}`}
              >
                <span className={styles.hudReadyDot} aria-hidden="true" />
                <span>
                  原图{dimsText ? ` · ${dimsText}` : ''}
                  {sizeText ? ` · ${sizeText}` : ''}
                </span>
              </div>
            ) : effectiveLoadState === 'error' ? (
              <div
                role="alert"
                className={`${styles.hudStatePill} ${styles.hudStatePillError}`}
              >
                <Icon name="alert-circle" size={14} />
                <span>原图加载失败 · 当前显示缩略图</span>
                <RippleButton
                  type="button"
                  rippleTone="light"
                  className={styles.hudRetryBtn}
                  onClick={handleRetryOriginal}
                >
                  <LabIcon name="refresh" size={11} />
                  <span>重试原图</span>
                </RippleButton>
              </div>
            ) : (
              <div
                className={`${styles.hudStatePill} ${styles.hudStatePillDirect} ${!hudVisible ? pagesStyles.hudItemHidden : ''}`}
              >
                <span className={styles.hudDirectDot} aria-hidden="true" />
                <span>
                  {animated ? 'GIF 原图' : '原图'}
                  {dimsText ? ` · ${dimsText}` : ''}
                  {sizeText ? ` · ${sizeText}` : ''}
                </span>
              </div>
            )}
          </div>

          <div className={pagesStyles.hudActionCluster}>
            <div
              inert={!hudVisible}
              className={`${pagesStyles.hudSecondaryGroup} ${!hudVisible ? pagesStyles.hudItemHidden : ''}`}
            >
              <RippleButton
                type="button"
                className={pagesStyles.hudDownloadBtn}
                aria-label="下载原图"
                onClick={() => onDownload(activeItem)}
              >
                <Icon name="download" size={15} />
                <span>下载原图</span>
              </RippleButton>

              {onDelete ? (
                <RippleButton
                  type="button"
                  className={`${pagesStyles.hudIconBtn} ${styles.hudDeleteBtn}`}
                  aria-label="删除作品"
                  title="删除作品及所属任务"
                  disabled={deleting}
                  onClick={() => onDelete(activeItem)}
                >
                  <Icon name="trash" size={15} />
                </RippleButton>
              ) : null}
            </div>

            <RippleButton
              type="button"
              className={pagesStyles.hudIconBtn}
              onClick={() => setHudHiddenSeq((prev) => (prev === openSeq ? null : openSeq))}
              aria-label={hudVisible ? '隐藏信息遮罩' : '显示信息遮罩'}
              title={hudVisible ? '隐藏信息栏' : '显示信息栏'}
            >
              <Icon name={hudVisible ? 'eye-off' : 'eye'} size={15} />
            </RippleButton>

            <RippleButton
              type="button"
              className={pagesStyles.hudIconBtn}
              onClick={closePreview}
              aria-label="关闭预览"
              title="关闭 (Esc)"
            >
              <Icon name="close" size={17} />
            </RippleButton>
          </div>
        </div>

        {/* Left / Right Vertically Centered Floating Paging Arrows (multi-image only) */}
        {items.length > 1 ? (
          <div
            inert={!hudVisible}
            className={`${styles.lightboxSideNav} ${!hudVisible ? styles.lightboxSideNavHidden : ''}`}
          >
            <RippleButton
              type="button"
              rippleTone="light"
              className={`${styles.lightboxSideArrow} ${styles.lightboxSideArrowPrev}`}
              onClick={(e) => {
                e.stopPropagation()
                stepPreview(-1)
              }}
              aria-label="上一张作品"
              title="上一张 (←)"
            >
              <Icon name="chevron-left" size={22} />
            </RippleButton>
            <RippleButton
              type="button"
              rippleTone="light"
              className={`${styles.lightboxSideArrow} ${styles.lightboxSideArrowNext}`}
              onClick={(e) => {
                e.stopPropagation()
                stepPreview(1)
              }}
              aria-label="下一张作品"
              title="下一张 (→)"
            >
              <Icon name="chevron-right" size={22} />
            </RippleButton>
          </div>
        ) : null}

        {/* Bottom Compact Frosted Caption Dock */}
        <div
          inert={!hudVisible}
          className={`${pagesStyles.lightboxBottomDock} ${!hudVisible ? pagesStyles.hudBottomHidden : ''}`}
        >
          <button
            type="button"
            aria-expanded={promptExpanded}
            className={`${pagesStyles.lightboxPrompt} ${promptExpanded ? pagesStyles.lightboxPromptExpanded : ''}`}
            onClick={() => setExpandedPromptId((prev) => (prev === promptId ? null : promptId))}
            title="点击展开或收起完整描述"
          >
            {activeItem.prompt || '未记录提示词'}
          </button>
          <div className={`${pagesStyles.lightboxSubMeta} ${styles.hudSubMetaResponsive}`}>
            <span>{subMetaParts.join(' · ')}</span>
            <span className={styles.hudHintDesktopOnly}>点击画面切换信息遮罩 · Esc 关闭</span>
          </div>
        </div>
      </div>
    </div>,
    document.getElementById(overlayId) ?? document.body,
  )
}
