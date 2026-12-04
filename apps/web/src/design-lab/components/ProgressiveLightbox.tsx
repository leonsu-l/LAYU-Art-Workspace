import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import { createPortal } from 'react-dom'
import { Icon } from '../../components/Icon'
import { LabIcon } from '../../studio/LabIcon'
import { RippleButton } from '../../studio/Ripple'
import { Phase2Icon } from './LabPhase2Icons'
import type { LabOriginalLoadMode } from '../mockData'
import { formatBytes } from '../utils/retentionFormat'
import pagesStyles from '../../studio/Pages.module.css'
import phaseStyles from './LabPhase1.module.css'

export interface ProgressiveLightboxItem {
  key: string
  url: string
  thumbnailUrl: string | null
  width: number | null
  height: number | null
  mimeType: string
  bytes: number
  prompt: string
  model: string
  createdAt: string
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

function formatDimensions(width: number | null, height: number | null): string | null {
  if (width && height && width > 0 && height > 0) {
    return `${width} × ${height}`
  }
  return null
}

function isAnimatedMime(mimeType: string): boolean {
  return mimeType === 'image/gif'
}

export function ProgressiveLightbox<T extends ProgressiveLightboxItem>({
  items,
  activeKey,
  openSeq,
  overlayId,
  originalLoadMode,
  onStep,
  onClose,
  onDownload,
  onImageError,
  onRetrySuccess,
}: {
  items: T[]
  activeKey: string | null
  openSeq: number
  overlayId: string
  originalLoadMode: LabOriginalLoadMode
  getOriginElement?: (key: string) => HTMLElement | null
  onStep: (nextItem: T, delta: -1 | 1) => void
  onClose: () => void
  onDownload: (item: T) => void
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

  // Keyed progressive state so switching activeItem / openSeq / mode resets synchronously without stale flash
  const requestId = activeItem ? `${openSeq}:${activeItem.key}:${originalLoadMode}` : ''
  const [loadResult, setLoadResult] = useState<{
    id: string
    state: OriginalLoadState
    retryNonce: number
  }>({ id: '', state: 'loading', retryNonce: 0 })
  const [decodedLegacyDims, setDecodedLegacyDims] = useState<{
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

  const hasSeparateThumbnail = Boolean(activeItem?.thumbnailUrl)
  const activeRetryNonce = loadResult.id === requestId ? loadResult.retryNonce : 0
  const effectiveLoadState: OriginalLoadState = !activeItem
    ? 'direct'
    : !hasSeparateThumbnail
      ? 'direct'
      : loadResult.id === requestId
        ? loadResult.state
        : 'loading'

  // Simulate/execute background original fetch when item has a thumbnail placeholder
  useEffect(() => {
    if (!activeItem || !activeItem.thumbnailUrl) return
    let cancelled = false
    const isManualRetry = activeRetryNonce > 0
    const delayMs = isManualRetry
      ? 480
      : originalLoadMode === 'slow'
        ? 1600
        : originalLoadMode === 'error'
          ? 450
          : 350

    const timer = window.setTimeout(() => {
      if (cancelled) return
      if (originalLoadMode === 'error' && !isManualRetry) {
        setLoadResult({ id: requestId, state: 'error', retryNonce: activeRetryNonce })
        return
      }

      const preloader = new Image()
      preloader.onload = () => {
        if (cancelled) return
        setLoadResult({ id: requestId, state: 'loaded', retryNonce: activeRetryNonce })
        if (isManualRetry) {
          onRetrySuccess?.(activeItem)
        }
      }
      preloader.onerror = () => {
        if (cancelled) return
        setLoadResult({ id: requestId, state: 'error', retryNonce: activeRetryNonce })
      }
      preloader.src = activeItem.url
    }, delayMs)

    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [activeItem, activeRetryNonce, onRetrySuccess, originalLoadMode, requestId])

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

  const baseSrc = activeItem.thumbnailUrl ?? activeItem.url
  const dimsText =
    formatDimensions(activeItem.width, activeItem.height) ??
    (decodedLegacyDims?.key === activeItem.key
      ? `${decodedLegacyDims.w} × ${decodedLegacyDims.h}`
      : null)
  const sizeText = formatBytes(activeItem.bytes)
  const animated = isAnimatedMime(activeItem.mimeType)
  const showSoftBase = hasSeparateThumbnail && effectiveLoadState === 'loading'
  const showOriginalLayer = hasSeparateThumbnail && effectiveLoadState === 'loaded'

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
            className={phaseStyles.progressiveFrame}
            onClick={() => setHudHiddenSeq((prev) => (prev === openSeq ? null : openSeq))}
            title={hudVisible ? '点击图片隐藏悬浮信息栏' : '点击图片显示信息栏'}
          >
            {/* First-frame instant placeholder (thumbnail when available, otherwise original directly) */}
            <img
              className={`${phaseStyles.progressiveBaseImg} ${showSoftBase ? phaseStyles.progressiveBaseSoft : ''}`}
              src={baseSrc}
              alt={activeItem.prompt || '生成的图片'}
              onLoad={(e) => {
                if (!activeItem.width && !activeItem.height && e.currentTarget.naturalWidth > 0) {
                  setDecodedLegacyDims({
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

            {/* Progressive crisp original layer cross-fades cleanly on top with zero layout shift */}
            {hasSeparateThumbnail ? (
              <img
                className={`${phaseStyles.progressiveOriginalImg} ${showOriginalLayer ? phaseStyles.progressiveOriginalReady : ''}`}
                src={showOriginalLayer ? activeItem.url : undefined}
                alt=""
                aria-hidden="true"
              />
            ) : null}
          </div>
        </div>

        {/* Top Floating Frosted Strip */}
        <div className={`${pagesStyles.lightboxTopBar} ${phaseStyles.hudTopBarLayout}`}>
          <div className={phaseStyles.hudPrimaryRow}>
            <div className={`${pagesStyles.hudGlassPill} ${!hudVisible ? pagesStyles.hudItemHidden : ''}`}>
              <span className={pagesStyles.hudIndexChip}>
                {String(activeIndex + 1).padStart(2, '0')} / {String(items.length).padStart(2, '0')}
              </span>
              <span className={pagesStyles.hudSpecText}>{activeItem.model}</span>
            </div>
          </div>

          <div className={phaseStyles.hudStatusWrap}>
            {/* Phase 1 Progressive Original Status Pill (inline on desktop, dedicated row 2 on mobile) */}
            {effectiveLoadState === 'loading' ? (
              <div
                role="status"
                aria-live="polite"
                className={`${phaseStyles.hudStatePill} ${phaseStyles.hudStatePillLoading} ${!hudVisible ? pagesStyles.hudItemHidden : ''}`}
              >
                <span className={phaseStyles.hudSpinner} aria-hidden="true" />
                <span>正在加载原图…</span>
              </div>
            ) : effectiveLoadState === 'loaded' ? (
              <div
                role="status"
                aria-live="polite"
                className={`${phaseStyles.hudStatePill} ${phaseStyles.hudStatePillReady} ${!hudVisible ? pagesStyles.hudItemHidden : ''}`}
              >
                <span className={phaseStyles.hudReadyDot} aria-hidden="true" />
                <span>
                  原图{dimsText ? ` · ${dimsText}` : ''} · {sizeText}
                </span>
              </div>
            ) : effectiveLoadState === 'error' ? (
              <div
                role="alert"
                className={`${phaseStyles.hudStatePill} ${phaseStyles.hudStatePillError}`}
              >
                <Icon name="alert-circle" size={14} />
                <span>原图加载失败 · 当前显示缩略图</span>
                <RippleButton
                  type="button"
                  rippleTone="light"
                  className={phaseStyles.hudRetryBtn}
                  onClick={handleRetryOriginal}
                >
                  <LabIcon name="refresh" size={11} />
                  <span>重试原图</span>
                </RippleButton>
              </div>
            ) : (
              <div
                className={`${phaseStyles.hudStatePill} ${phaseStyles.hudStatePillDirect} ${!hudVisible ? pagesStyles.hudItemHidden : ''}`}
              >
                <span className={phaseStyles.hudDirectDot} aria-hidden="true" />
                <span>
                  {animated ? 'GIF 原图' : '原图'}
                  {dimsText ? ` · ${dimsText}` : ''} · {sizeText}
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
            className={`${phaseStyles.lightboxSideNav} ${!hudVisible ? phaseStyles.lightboxSideNavHidden : ''}`}
          >
            <RippleButton
              type="button"
              rippleTone="light"
              className={`${phaseStyles.lightboxSideArrow} ${phaseStyles.lightboxSideArrowPrev}`}
              onClick={(e) => {
                e.stopPropagation()
                stepPreview(-1)
              }}
              aria-label="上一张作品"
              title="上一张 (←)"
            >
              <Phase2Icon name="chevron-left" size={22} />
            </RippleButton>
            <RippleButton
              type="button"
              rippleTone="light"
              className={`${phaseStyles.lightboxSideArrow} ${phaseStyles.lightboxSideArrowNext}`}
              onClick={(e) => {
                e.stopPropagation()
                stepPreview(1)
              }}
              aria-label="下一张作品"
              title="下一张 (→)"
            >
              <Phase2Icon name="chevron-right" size={22} />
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
          <div className={`${pagesStyles.lightboxSubMeta} ${phaseStyles.hudSubMetaResponsive}`}>
            <span>
              {activeItem.retentionDetail ? `${activeItem.retentionDetail} · ` : ''}
              {activeItem.groupLabel ? `${activeItem.groupLabel} · ` : ''}
              {sizeText} · {new Date(activeItem.createdAt).toLocaleString()}
            </span>
            <span className={phaseStyles.hudHintDesktopOnly}>点击画面切换信息遮罩 · Esc 关闭</span>
          </div>
        </div>
      </div>
    </div>,
    document.getElementById(overlayId) ?? document.body,
  )
}
