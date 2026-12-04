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
import {
  buildContainerMorphKeyframes,
  isRectMostlyInViewport,
  measureContainImageRect,
  type RectLike,
} from './lightboxTransition'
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
  getOriginElement,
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
  getOriginElement: (key: string) => HTMLElement | null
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

  const backdropRef = useRef<HTMLDivElement | null>(null)
  const surfaceRef = useRef<HTMLDivElement | null>(null)
  const frameRef = useRef<HTMLDivElement | null>(null)
  const imgRef = useRef<HTMLImageElement | null>(null)
  const topHudRef = useRef<HTMLDivElement | null>(null)
  const bottomHudRef = useRef<HTMLDivElement | null>(null)

  const launchOriginRef = useRef<{ key: string; rect: RectLike } | null>(null)
  const lastLaunchSeqRef = useRef(0)
  const lastActiveKeyRef = useRef<string | null>(null)
  const stepDirectionRef = useRef<-1 | 1>(1)
  const isClosingRef = useRef(false)
  const closeSessionRef = useRef(0)
  const openAnimsRef = useRef<Animation[]>([])
  const openHudAnimsRef = useRef<Animation[]>([])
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
      openHudAnimsRef.current = []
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

    const backdropEl = backdropRef.current
    const surfaceEl = surfaceRef.current
    const imgEl = imgRef.current

    if (
      reducedMotion ||
      !backdropEl ||
      !surfaceEl ||
      !imgEl ||
      typeof surfaceEl.animate !== 'function'
    ) {
      finalizeClose(sessionId)
      return
    }

    isClosingRef.current = true
    setClosingSeq(openSeq)

    const topHudOpacity = topHudRef.current
      ? Number(window.getComputedStyle(topHudRef.current).opacity)
      : 1
    const bottomHudOpacity = bottomHudRef.current
      ? Number(window.getComputedStyle(bottomHudRef.current).opacity)
      : 1
    cancelAnimations(openHudAnimsRef.current)
    cancelAnimations(stepAnimsRef.current)
    openHudAnimsRef.current = []
    stepAnimsRef.current = []

    const hudCloseAnims: Animation[] = []
    if (topHudRef.current) {
      hudCloseAnims.push(
        topHudRef.current.animate(
          [
            { opacity: Number.isFinite(topHudOpacity) ? topHudOpacity : 1, transform: 'translate3d(0, 0, 0)' },
            { opacity: 0, transform: 'translate3d(0, -6px, 0)' },
          ],
          { duration: 85, easing: 'cubic-bezier(0.4, 0, 1, 1)', fill: 'forwards' },
        ),
      )
    }
    if (bottomHudRef.current) {
      hudCloseAnims.push(
        bottomHudRef.current.animate(
          [
            { opacity: Number.isFinite(bottomHudOpacity) ? bottomHudOpacity : 1, transform: 'translate3d(-50%, 0, 0)' },
            { opacity: 0, transform: 'translate3d(-50%, 8px, 0)' },
          ],
          { duration: 85, easing: 'cubic-bezier(0.4, 0, 1, 1)', fill: 'forwards' },
        ),
      )
    }

    const [surfaceOpenAnim, imgOpenAnim, scrimOpenAnim] = openAnimsRef.current
    if (
      surfaceOpenAnim?.playState === 'running' &&
      activeItem.key === launchOriginRef.current?.key
    ) {
      for (const anim of [surfaceOpenAnim, imgOpenAnim, scrimOpenAnim]) {
        if (!anim) continue
        anim.effect?.updateTiming({ fill: 'both' })
        anim.reverse()
      }
      closeAnimsRef.current = [
        surfaceOpenAnim,
        ...(imgOpenAnim ? [imgOpenAnim] : []),
        ...(scrimOpenAnim ? [scrimOpenAnim] : []),
        ...hudCloseAnims,
      ]
      const reverseMs = Number(surfaceOpenAnim.currentTime ?? 180)
      closeTimerRef.current = window.setTimeout(
        () => finalizeClose(sessionId),
        Math.max(120, reverseMs + 70),
      )
      surfaceOpenAnim.finished.then(
        () => finalizeClose(sessionId),
        () => {},
      )
      return
    }

    cancelAnimations(openAnimsRef.current)
    openAnimsRef.current = []

    const destThumbEl = getOriginElement(activeItem.key)
    let destRect: RectLike | null = destThumbEl ? destThumbEl.getBoundingClientRect() : null
    if (destThumbEl && destRect && !isRectMostlyInViewport(destRect)) {
      destThumbEl.scrollIntoView({ block: 'center', behavior: 'instant' })
      destRect = destThumbEl.getBoundingClientRect()
    }

    const surfaceRect = surfaceEl.getBoundingClientRect()
    const thumbImg = destThumbEl?.querySelector('img')
    const dimsStr =
      formatImageDimensions(activeItem.width, activeItem.height) ||
      (thumbImg?.naturalWidth ? `${thumbImg.naturalWidth} × ${thumbImg.naturalHeight}` : '')
    const imgRect = measureContainImageRect(surfaceRect, imgEl, dimsStr)

    if (destRect && destRect.width > 0 && isRectMostlyInViewport(destRect)) {
      const closeKeyframes = buildContainerMorphKeyframes(destRect, surfaceRect, imgRect, 'close', 14)
      surfaceEl.style.transformOrigin = '0 0'
      const surfaceCloseAnim = surfaceEl.animate(closeKeyframes, {
        duration: 260,
        easing: 'linear',
        fill: 'forwards',
      })
      const imgCloseAnim = imgEl.animate(
        [
          { borderRadius: '16px' },
          { borderRadius: '0px', offset: 0.7 },
          { borderRadius: '0px' },
        ],
        {
          duration: 260,
          easing: 'cubic-bezier(0.24, 0.08, 0.18, 1)',
          fill: 'forwards',
        },
      )
      const backdropCloseAnim = backdropEl.animate([{ opacity: 1 }, { opacity: 0 }], {
        duration: 220,
        delay: 20,
        easing: 'cubic-bezier(0.32, 0, 0.2, 1)',
        fill: 'forwards',
      })
      closeAnimsRef.current = [surfaceCloseAnim, imgCloseAnim, backdropCloseAnim, ...hudCloseAnims]
      closeTimerRef.current = window.setTimeout(() => finalizeClose(sessionId), 360)
      surfaceCloseAnim.finished.then(
        () => finalizeClose(sessionId),
        () => {},
      )
    } else {
      surfaceEl.style.transformOrigin = ''
      const surfaceCloseAnim = surfaceEl.animate(
        [
          { transform: 'scale(1)', opacity: 1 },
          { transform: 'scale(0.9)', opacity: 0 },
        ],
        { duration: 170, easing: 'cubic-bezier(0.3, 0, 1, 1)', fill: 'forwards' },
      )
      const backdropCloseAnim = backdropEl.animate([{ opacity: 1 }, { opacity: 0 }], {
        duration: 170,
        easing: 'ease-out',
        fill: 'forwards',
      })
      closeAnimsRef.current = [surfaceCloseAnim, backdropCloseAnim, ...hudCloseAnims]
      closeTimerRef.current = window.setTimeout(() => finalizeClose(sessionId), 240)
      surfaceCloseAnim.finished.then(
        () => finalizeClose(sessionId),
        () => {},
      )
    }
  }, [activeItem, finalizeClose, getOriginElement, openSeq])

  const stepPreview = useCallback(
    (delta: -1 | 1) => {
      if (activeIndex < 0 || items.length <= 1 || isClosingRef.current) return
      const next = items[(activeIndex + delta + items.length) % items.length]
      stepDirectionRef.current = delta
      setExpandedPromptId(null)
      onStep(next, delta)
    },
    [activeIndex, items, onStep],
  )

  useLayoutEffect(() => {
    if (!activeItem) {
      cancelAnimations(openAnimsRef.current)
      cancelAnimations(openHudAnimsRef.current)
      cancelAnimations(stepAnimsRef.current)
      cancelAnimations(closeAnimsRef.current)
      openAnimsRef.current = []
      openHudAnimsRef.current = []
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

    const backdropEl = backdropRef.current
    const surfaceEl = surfaceRef.current
    const imgEl = imgRef.current
    const frameEl = frameRef.current
    if (!backdropEl || !surfaceEl || !imgEl || typeof surfaceEl.animate !== 'function') return

    const isFreshLaunch = openSeq !== lastLaunchSeqRef.current
    if (!isFreshLaunch) {
      if (lastActiveKeyRef.current !== activeItem.key) {
        lastActiveKeyRef.current = activeItem.key
        cancelAnimations(openAnimsRef.current)
        cancelAnimations(stepAnimsRef.current)
        openAnimsRef.current = []
        surfaceEl.style.transformOrigin = ''
        const dir = stepDirectionRef.current
        const targetEl = frameEl ?? imgEl
        if (typeof targetEl.animate === 'function') {
          const stepAnim = targetEl.animate(
            [
              { opacity: 0.65, transform: `translate3d(${dir * 22}px, 0, 0) scale(0.985)` },
              { opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' },
            ],
            { duration: 150, easing: 'cubic-bezier(0.2, 0, 0, 1)', fill: 'none' },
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
    cancelAnimations(openHudAnimsRef.current)
    cancelAnimations(stepAnimsRef.current)
    closeAnimsRef.current = []
    openAnimsRef.current = []
    openHudAnimsRef.current = []
    stepAnimsRef.current = []

    const originEl = getOriginElement(activeItem.key)
    const origin = originEl ? originEl.getBoundingClientRect() : null
    launchOriginRef.current = origin ? { key: activeItem.key, rect: origin } : null

    const surfaceRect = surfaceEl.getBoundingClientRect()
    const thumbImg = originEl?.querySelector('img')
    const dimsStr =
      formatImageDimensions(activeItem.width, activeItem.height) ||
      (thumbImg?.naturalWidth ? `${thumbImg.naturalWidth} × ${thumbImg.naturalHeight}` : '')
    const imgRect = measureContainImageRect(surfaceRect, imgEl, dimsStr)

    if (origin && origin.width > 0 && isRectMostlyInViewport(origin)) {
      const openKeyframes = buildContainerMorphKeyframes(origin, surfaceRect, imgRect, 'open', 14)
      surfaceEl.style.transformOrigin = '0 0'

      const surfaceAnim = surfaceEl.animate(openKeyframes, {
        duration: 340,
        easing: 'linear',
        fill: 'none',
      })

      const imgAnim = imgEl.animate(
        [
          { borderRadius: '0px' },
          { borderRadius: '0px', offset: 0.25 },
          { borderRadius: '16px' },
        ],
        {
          duration: 340,
          easing: 'cubic-bezier(0.16, 1, 0.3, 1)',
          fill: 'none',
        },
      )

      const backdropAnim = backdropEl.animate([{ opacity: 0 }, { opacity: 1 }], {
        duration: 210,
        easing: 'cubic-bezier(0.2, 0, 0, 1)',
        fill: 'none',
      })

      openAnimsRef.current = [surfaceAnim, imgAnim, backdropAnim]

      const hudAnims: Animation[] = []
      if (topHudRef.current) {
        hudAnims.push(
          topHudRef.current.animate(
            [
              { opacity: 0, transform: 'translate3d(0, -10px, 0)' },
              { opacity: 1, transform: 'translate3d(0, 0, 0)' },
            ],
            {
              duration: 180,
              delay: 90,
              easing: 'cubic-bezier(0.2, 0, 0, 1)',
              fill: 'backwards',
            },
          ),
        )
      }
      if (bottomHudRef.current) {
        hudAnims.push(
          bottomHudRef.current.animate(
            [
              { opacity: 0, transform: 'translate3d(-50%, 12px, 0)' },
              { opacity: 1, transform: 'translate3d(-50%, 0, 0)' },
            ],
            {
              duration: 180,
              delay: 110,
              easing: 'cubic-bezier(0.2, 0, 0, 1)',
              fill: 'backwards',
            },
          ),
        )
      }
      openHudAnimsRef.current = hudAnims
    } else {
      surfaceEl.style.transformOrigin = ''
      const surfaceAnim = surfaceEl.animate(
        [
          { transform: 'scale(0.92)', opacity: 0 },
          { transform: 'scale(1)', opacity: 1 },
        ],
        { duration: 210, easing: 'cubic-bezier(0.16, 1, 0.3, 1)', fill: 'none' },
      )
      const backdropAnim = backdropEl.animate([{ opacity: 0 }, { opacity: 1 }], {
        duration: 190,
        easing: 'ease-out',
        fill: 'none',
      })
      openAnimsRef.current = [surfaceAnim, backdropAnim]
    }
  }, [activeItem, getOriginElement, openSeq])

  useEffect(() => {
    return () => {
      if (closeTimerRef.current !== null) window.clearTimeout(closeTimerRef.current)
      cancelAnimations(openAnimsRef.current)
      cancelAnimations(openHudAnimsRef.current)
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
      className={`${pagesStyles.lightboxScrim} ${isClosing ? pagesStyles.lightboxClosing : ''}`}
      role="dialog"
      aria-modal="true"
      aria-label="作品原图预览"
    >
      <div ref={backdropRef} className={pagesStyles.lightboxBackdrop} aria-hidden="true" />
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
              ref={imgRef}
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
        <div ref={topHudRef} className={`${pagesStyles.lightboxTopBar} ${styles.hudTopBarLayout}`}>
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
              {items.length > 1 ? (
                <div className={pagesStyles.hudNavGroup}>
                  <RippleButton
                    type="button"
                    className={pagesStyles.hudIconBtn}
                    onClick={() => stepPreview(-1)}
                    aria-label="上一张作品"
                    title="上一张 (←)"
                  >
                    <Icon name="arrow-left" size={15} />
                  </RippleButton>
                  <RippleButton
                    type="button"
                    className={pagesStyles.hudIconBtn}
                    onClick={() => stepPreview(1)}
                    aria-label="下一张作品"
                    title="下一张 (→)"
                  >
                    <Icon name="arrow-right" size={15} />
                  </RippleButton>
                </div>
              ) : null}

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

        {/* Bottom Compact Frosted Caption Dock */}
        <div
          ref={bottomHudRef}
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
