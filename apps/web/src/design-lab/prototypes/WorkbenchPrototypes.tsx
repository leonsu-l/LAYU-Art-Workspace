import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type DragEvent as ReactDragEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import type {
  OpenAIImageParams,
  ProviderType,
  WorktreeNode,
} from '@nanobanana/shared/types/generation'
import type { Template } from '@nanobanana/shared/types/studio'
import { Icon } from '../../components/Icon'
import {
  ChannelModelBar,
  CountStepper,
  M3PrimaryTabs,
  M3SplitGenerateButton,
  RatioTileSelector,
  SegmentedRail,
  StudioSelect,
} from '../../studio/Controls'
import { LabIcon } from '../../studio/LabIcon'
import { RippleButton } from '../../studio/Ripple'
import {
  ConnectedRatioSkeleton,
  ShimmerImage,
  SkeletonBlock,
  SplitCtaSkeleton,
} from '../../studio/Skeleton'
import type { SnackbarPayload } from '../../studio/useSnackbar'
import { getOutputSizeWarning } from '../../utils/outputImageSize'
import { LabGalleryRefPicker } from '../components/LabGalleryRefPicker'
import { Phase2Icon } from '../components/LabPhase2Icons'
import {
  getTreeRetentionBadge,
  isLiveNode,
  type LabRefItem,
  type LiveWorktreeNode,
} from '../components/LabPhase2Types'
import { LabWorktreeCanvas } from '../components/LabWorktreeCanvas'
import { LabWorktreeMobileSheet, LabWorktreeRail } from '../components/LabWorktreeRail'
import {
  ProgressiveLightbox,
  type ProgressiveLightboxItem,
} from '../components/ProgressiveLightbox'
import {
  createInitialPhase2Tasks,
  createInitialWorktrees,
  MOCK_ARTWORKS,
  MOCK_CATALOG_BY_CHANNEL,
  MOCK_CHANNELS,
  MOCK_GALLERY_ITEMS,
  MOCK_LOCAL_UPLOAD_SAMPLES,
  MOCK_PROMPT_PRESETS,
  MOCK_QUOTA,
  MOCK_TEMPLATES,
  PROVIDER_REF_LIMITS,
  type LabGenerationTask,
  type LabMediaSampleMode,
  type LabOriginalLoadMode,
  type LabWorktree,
  type MockGalleryItem,
} from '../mockData'
import { formatBytes, getImageRetentionSummary } from '../utils/retentionFormat'
import {
  AccountPrototype,
  AdminPrototype,
  ChannelsPrototype,
  GalleryPrototype,
  type LabAdminTab,
  type LabGalleryScenario,
  type LabLoadMode,
  type LabPageRoute,
} from './MultiPagePrototypes'
import styles from '../../studio/Workbench.module.css'
import phaseStyles from '../components/LabPhase1.module.css'
import p2Styles from '../components/LabPhase2.module.css'

export type {
  LabAdminTab,
  LabGalleryScenario,
  LabLoadMode,
  LabMediaSampleMode,
  LabOriginalLoadMode,
  LabPageRoute,
}

export type LabScenario =
  | 'worktree-branch'
  | 'isolated'
  | 'multi'
  | 'in-flight-hold'
  | 'succeeded'
  | 'generating'
  | 'loading'
  | 'blocker'
  | 'recovery'
  | 'empty'

export interface LabPageTransition {
  fromPage: LabPageRoute
  dir: 1 | -1
  enterOffsetX: number
  key: number
}

interface WorkbenchPrototypeProps {
  activePage: LabPageRoute
  pageTransition?: LabPageTransition | null
  scenario: LabScenario
  loadMode?: LabLoadMode
  galleryScenario?: LabGalleryScenario
  adminTab?: LabAdminTab
  originalLoadMode?: LabOriginalLoadMode
  sampleMode?: LabMediaSampleMode
  viewportMode: 'desktop' | 'mobile'
  onPageChange: (page: LabPageRoute, enterOffsetX?: number) => void
  onScenarioChange: (scenario: LabScenario) => void
  onGalleryScenarioChange?: (scenario: LabGalleryScenario) => void
  onAdminTabChange?: (tab: LabAdminTab) => void
  onNotify: (payload: SnackbarPayload) => void
}

const SIZE_TO_RATIO: Record<string, string> = {
  auto: 'auto',
  '1024x1024': '1:1',
  '1536x1024': '4:3',
  '1024x1536': '3:4',
  '1792x1024': '16:9',
  '1024x1792': '9:16',
}

const RATIO_TO_SIZE: Record<string, string> = {
  auto: 'auto',
  '1:1': '1024x1024',
  '4:3': '1536x1024',
  '3:4': '1024x1536',
  '16:9': '1792x1024',
  '9:16': '1024x1792',
}

const NAV_ROUTES: ReadonlyArray<{ id: LabPageRoute; label: string }> = [
  { id: 'workbench', label: '创作工作台' },
  { id: 'gallery', label: '我的图库' },
  { id: 'channels', label: '自定义渠道' },
  { id: 'account', label: '账号安全' },
  { id: 'admin', label: '站点管理' },
]

function defaultSelectionForScenario(scenario: LabScenario): {
  treeId: string
  nodeId: string
  frameIndex: number
} {
  switch (scenario) {
    case 'isolated':
      return { treeId: 'tree-isolated-demo', nodeId: 'task-8f2a1c40', frameIndex: 0 }
    case 'multi':
      return { treeId: 'tree-branch-demo', nodeId: 'task-wt-root', frameIndex: 0 }
    case 'in-flight-hold':
      return { treeId: 'tree-hold-demo', nodeId: 'task-hold-c1', frameIndex: 0 }
    default:
      return { treeId: 'tree-branch-demo', nodeId: 'task-wt-b1', frameIndex: 0 }
  }
}

export function WorkbenchPrototype({
  activePage,
  pageTransition = null,
  scenario,
  loadMode = 'ready',
  galleryScenario = 'mixed',
  adminTab,
  originalLoadMode = 'normal',
  sampleMode = 'mixed-fallback',
  viewportMode,
  onPageChange,
  onScenarioChange,
  onGalleryScenarioChange,
  onAdminTabChange,
  onNotify,
}: WorkbenchPrototypeProps) {
  const [nowMs, setNowMs] = useState(() => Date.now())
  const [channelId, setChannelId] = useState(MOCK_CHANNELS[0].id)
  const [provider, setProvider] = useState<ProviderType>('openai-compatible')
  const [model, setModel] = useState('gpt-image-2.5-flare')
  const [prompt, setPrompt] = useState(
    '延续中庭建筑构图，改为细雨傍晚蓝调时刻，暖色洗墙灯光反射在湿润石材地面',
  )
  const [ratio, setRatio] = useState('16:9')
  const [quality, setQuality] = useState<OpenAIImageParams['quality']>('high')
  const [count, setCount] = useState(1)
  const [format, setFormat] = useState<OpenAIImageParams['outputFormat']>('png')
  const [background, setBackground] = useState<OpenAIImageParams['background']>('auto')
  const [geminiSize, setGeminiSize] = useState<'1K' | '2K' | '4K'>('2K')
  const [imageOnly, setImageOnly] = useState(false)
  const [showAdvanced, setShowAdvanced] = useState(false)
  const [recoverySubMode, setRecoverySubMode] = useState<'pending' | 'gone-410'>('pending')

  // Phase 2 Worktrees, Tasks & Gallery state (interactive simulation)
  const [worktrees, setWorktrees] = useState<Record<string, LabWorktree>>(() =>
    createInitialWorktrees(),
  )
  const [tasks, setTasks] = useState<LabGenerationTask[]>(() => createInitialPhase2Tasks())
  const [pickerGalleryItems, setPickerGalleryItems] = useState<MockGalleryItem[]>(
    () => MOCK_GALLERY_ITEMS,
  )

  // Selection override keyed by scenario so switching Design Lab scenario switches cleanly with zero useEffect
  const [selectionOverride, setSelectionOverride] = useState<{
    scenario: LabScenario
    treeId: string
    nodeId: string
    frameIndex: number
  } | null>(null)

  const activeSelection =
    selectionOverride && selectionOverride.scenario === scenario
      ? selectionOverride
      : defaultSelectionForScenario(scenario)

  const activeTree: LabWorktree =
    worktrees[activeSelection.treeId] ?? worktrees['tree-branch-demo'] ?? Object.values(worktrees)[0]

  const activeCanvasNode: WorktreeNode | undefined = useMemo(() => {
    const exact = activeTree.nodes.find((n) => n.nodeId === activeSelection.nodeId)
    if (exact && exact.status !== 'deleted') return exact
    return activeTree.nodes.find((n) => n.status === 'succeeded') ?? activeTree.nodes.find(isLiveNode)
  }, [activeSelection.nodeId, activeTree.nodes])

  const activeFrameIndex =
    activeCanvasNode?.status === 'succeeded' && activeCanvasNode.images.length > 0
      ? Math.max(0, Math.min(activeSelection.frameIndex, activeCanvasNode.images.length - 1))
      : 0

  // Phase 2 Reference Image & Auto-Continue Switch state
  const [autoUsePrevious, setAutoUsePrevious] = useState(true)
  const [manualRefs, setManualRefs] = useState<LabRefItem[]>([])
  const [autoRemovedAnchorKey, setAutoRemovedAnchorKey] = useState<string | null>(null)
  const [autoInsertIndex, setAutoInsertIndex] = useState(0)
  const [galleryPickerOpen, setGalleryPickerOpen] = useState(false)
  const [isRefDragOver, setIsRefDragOver] = useState(false)
  const localUploadCounterRef = useRef(0)

  // Phase 2 Right Rail & Global Worktree Graph state
  const [railExpandOverride, setRailExpandOverride] = useState<{
    treeId: string
    expanded: boolean
  } | null>(null)
  const [globalGraphOpen, setGlobalGraphOpen] = useState(false)
  const [mobileTreeSheetOpen, setMobileTreeSheetOpen] = useState(false)
  const [isSimulatingGen, setIsSimulatingGen] = useState(false)
  const simGenTimerRef = useRef<number | null>(null)
  const simSeqRef = useRef(0)

  // Lightbox state (supports both current canvas frames and full worktree stepping)
  const [lightboxCtx, setLightboxCtx] = useState<{
    mode: 'canvas' | 'worktree'
    key: string
    seq: number
  } | null>(null)
  const [decodedFallbackDims, setDecodedFallbackDims] = useState<
    Record<string, { w: number; h: number }>
  >({})
  const canvasFrameRefs = useRef<Record<string, HTMLButtonElement | null>>({})
  const getCanvasOriginElement = useCallback(
    (key: string) => canvasFrameRefs.current[key] ?? null,
    [],
  )

  const [isNarrowViewport, setIsNarrowViewport] = useState(
    () => typeof window !== 'undefined' && window.matchMedia('(max-width: 760px)').matches,
  )
  const [dragState, setDragState] = useState<{
    active: boolean
    dragX: number
    containerWidth: number
    settlingPeekDir: -1 | 0 | 1
  }>({ active: false, dragX: 0, containerWidth: 390, settlingPeekDir: 0 })

  const viewportRef = useRef<HTMLDivElement>(null)
  const gestureRef = useRef<{
    pointerId: number | null
    startX: number
    startY: number
    startTime: number
    locked: 'none' | 'horizontal' | 'vertical'
    lastDx: number
  }>({ pointerId: null, startX: 0, startY: 0, startTime: 0, locked: 'none', lastDx: 0 })
  const suppressClickRef = useRef(false)
  const settleTimerRef = useRef<number | null>(null)

  useEffect(() => {
    if (typeof window === 'undefined') return
    const mq = window.matchMedia('(max-width: 760px)')
    const onChange = (event: MediaQueryListEvent) => setIsNarrowViewport(event.matches)
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [])

  useEffect(() => {
    return () => {
      if (settleTimerRef.current !== null) window.clearTimeout(settleTimerRef.current)
      if (simGenTimerRef.current !== null) window.clearTimeout(simGenTimerRef.current)
    }
  }, [])

  const isMobileUI = viewportMode === 'mobile' || isNarrowViewport
  const effectiveChannelId = scenario === 'blocker' ? '' : channelId
  const effectiveModel = scenario === 'blocker' ? '' : model
  const catalog = effectiveChannelId ? MOCK_CATALOG_BY_CHANNEL[effectiveChannelId] ?? null : null
  const activeChannel = MOCK_CHANNELS.find((c) => c.id === effectiveChannelId)
  const matchingTemplates = MOCK_TEMPLATES.filter((t) => t.provider === provider)
  const refLimits = PROVIDER_REF_LIMITS[provider]

  // Derive the auto-attached previous image candidate from the currently visible canvas frame
  const isCanvasDisplayingArt =
    scenario !== 'empty' &&
    scenario !== 'blocker' &&
    scenario !== 'loading' &&
    scenario !== 'generating' &&
    activeCanvasNode?.status === 'succeeded' &&
    activeCanvasNode.images.length > 0

  const currentHeroRawImage =
    isCanvasDisplayingArt && activeCanvasNode?.status === 'succeeded'
      ? activeCanvasNode.images[activeFrameIndex]
      : null

  const currentAutoAnchorKey =
    isCanvasDisplayingArt &&
    activeCanvasNode?.status === 'succeeded' &&
    currentHeroRawImage &&
    currentHeroRawImage.mimeType !== 'image/gif'
      ? `${activeCanvasNode.nodeId}:${currentHeroRawImage.id ?? activeFrameIndex}`
      : null

  const autoCandidateItem: LabRefItem | null = useMemo(() => {
    if (
      !currentAutoAnchorKey ||
      !activeCanvasNode ||
      activeCanvasNode.status !== 'succeeded' ||
      !currentHeroRawImage
    ) {
      return null
    }
    const frameTag = `FRAME ${String(activeFrameIndex + 1).padStart(2, '0')}`
    return {
      id: `auto:${currentAutoAnchorKey}`,
      kind: 'gallery',
      galleryImageId: currentHeroRawImage.id ?? `${activeCanvasNode.nodeId}-${activeFrameIndex}`,
      taskId: activeCanvasNode.nodeId,
      treeId: activeTree.treeId,
      isAutoPrevious: true,
      frameLabel: frameTag,
      label: `${frameTag} · ${activeCanvasNode.prompt.slice(0, 22)}`,
      previewUrl: currentHeroRawImage.thumbnailUrl ?? currentHeroRawImage.url ?? MOCK_ARTWORKS.single,
      bytes: currentHeroRawImage.bytes ?? 2 * 1024 * 1024,
      mimeType: currentHeroRawImage.mimeType,
    }
  }, [activeCanvasNode, activeFrameIndex, activeTree.treeId, currentAutoAnchorKey, currentHeroRawImage])

  const wasAutoManuallyRemoved =
    autoUsePrevious &&
    currentAutoAnchorKey !== null &&
    autoRemovedAnchorKey === currentAutoAnchorKey

  const shouldAttachAuto =
    autoUsePrevious &&
    autoCandidateItem !== null &&
    !wasAutoManuallyRemoved &&
    !manualRefs.some(
      (r) => r.kind === 'gallery' && r.galleryImageId === autoCandidateItem.galleryImageId,
    )

  const orderedRefs: LabRefItem[] = useMemo(() => {
    if (!shouldAttachAuto || !autoCandidateItem) return manualRefs
    const clampedIdx = Math.max(0, Math.min(autoInsertIndex, manualRefs.length))
    return [
      ...manualRefs.slice(0, clampedIdx),
      autoCandidateItem,
      ...manualRefs.slice(clampedIdx),
    ]
  }, [autoCandidateItem, autoInsertIndex, manualRefs, shouldAttachAuto])

  const firstGalleryRefId = useMemo(
    () => orderedRefs.find((r) => r.kind === 'gallery')?.id ?? null,
    [orderedRefs],
  )

  const totalRefBytes = orderedRefs.reduce((sum, item) => sum + item.bytes, 0)
  const isOverRefBudget =
    orderedRefs.length > refLimits.maxCount || totalRefBytes > refLimits.maxTotalBytes
  const refBudgetRatio = Math.min(
    1,
    Math.max(orderedRefs.length / refLimits.maxCount, totalRefBytes / refLimits.maxTotalBytes),
  )

  const existingGalleryIds = useMemo(() => {
    const set = new Set<string>()
    for (const ref of orderedRefs) {
      if (ref.kind === 'gallery' && ref.galleryImageId) {
        set.add(ref.galleryImageId)
      }
    }
    return set
  }, [orderedRefs])

  const canSubmit =
    !isSimulatingGen &&
    !isOverRefBudget &&
    scenario !== 'blocker' &&
    scenario !== 'recovery' &&
    scenario !== 'generating' &&
    Boolean(effectiveChannelId) &&
    Boolean(effectiveModel) &&
    prompt.trim().length > 0

  // Smart auto-collapse: isolated single node defaults to collapsed; branched tree (>= 2) auto-expands
  const isRailExpanded =
    railExpandOverride && railExpandOverride.treeId === activeTree.treeId
      ? railExpandOverride.expanded
      : activeTree.nodes.length >= 2

  function selectTreeNode(treeId: string, nodeId: string, frameIndex = 0) {
    setSelectionOverride({ scenario, treeId, nodeId, frameIndex })
  }

  function applyTemplate(tpl: Template) {
    if (tpl.params.size) setRatio(SIZE_TO_RATIO[tpl.params.size] ?? '1:1')
    if (tpl.params.aspectRatio) setRatio(tpl.params.aspectRatio)
    if (tpl.params.quality) setQuality(tpl.params.quality)
    if (tpl.params.n) setCount(tpl.params.n)
    if (tpl.params.outputFormat) setFormat(tpl.params.outputFormat)
    if (
      tpl.params.imageSize &&
      (tpl.params.imageSize === '1K' ||
        tpl.params.imageSize === '2K' ||
        tpl.params.imageSize === '4K')
    ) {
      setGeminiSize(tpl.params.imageSize)
    }
    onNotify({
      tone: 'success',
      message: `已套用预设模板「${tpl.name}」（仅预填参数，不覆盖当前模型）`,
    })
  }

  function handleReuseNodeParams(node: LiveWorktreeNode) {
    setPrompt(node.prompt)
    setProvider(node.provider)
    const targetChannel = MOCK_CHANNELS.find((c) => c.provider === node.provider)
    if (targetChannel) setChannelId(targetChannel.id)
    setModel(node.model)
    if (node.requestedSize && SIZE_TO_RATIO[node.requestedSize]) {
      setRatio(SIZE_TO_RATIO[node.requestedSize])
    } else if (node.expectedAspectRatio) {
      setRatio(node.expectedAspectRatio)
    }
    if (node.provider === 'openai-compatible') {
      setCount(Math.max(1, Math.min(4, node.expectedImageCount || 1)))
    }
    onNotify({
      tone: 'success',
      message: '已复用该节点的提示词与生成参数到左侧控制栏。',
    })
  }

  function handleAddLocalUpload() {
    if (orderedRefs.length >= refLimits.maxCount) {
      onNotify({
        tone: 'warning',
        message: `当前 ${refLimits.label}最多支持 ${refLimits.maxCount} 张参考图。`,
      })
      return
    }
    const sample =
      MOCK_LOCAL_UPLOAD_SAMPLES[localUploadCounterRef.current % MOCK_LOCAL_UPLOAD_SAMPLES.length]
    localUploadCounterRef.current += 1
    if (totalRefBytes + sample.bytes > refLimits.maxTotalBytes) {
      onNotify({
        tone: 'warning',
        message: `添加该本地图将超出 ${refLimits.label}总字节上限（${formatBytes(refLimits.maxTotalBytes)}）。`,
      })
      return
    }
    const newItem: LabRefItem = {
      id: `local-${localUploadCounterRef.current}`,
      kind: 'local',
      label: sample.name,
      previewUrl: sample.previewUrl,
      bytes: sample.bytes,
      mimeType: sample.mimeType,
    }
    setManualRefs((prev) => [...prev, newItem])
    onNotify({
      tone: 'info',
      message: `已添加本地参考图「${sample.name}」（${formatBytes(sample.bytes)} · 仅视觉参考不建分支）`,
    })
  }

  function handleConfirmGalleryRefs(selected: MockGalleryItem[]) {
    const appended: LabRefItem[] = selected.map((item) => ({
      id: `gal-${item.key}-${Date.now()}`,
      kind: 'gallery',
      galleryImageId: item.key,
      taskId: item.taskId,
      treeId: item.treeId,
      label: item.prompt.slice(0, 26),
      previewUrl: item.thumbnailUrl ?? item.url,
      bytes: item.bytes,
      mimeType: item.mimeType,
    }))
    setManualRefs((prev) => [...prev, ...appended])
    setGalleryPickerOpen(false)
    onNotify({
      tone: 'success',
      message: `已从图库添加 ${selected.length} 张参考图，按顺序首张站内图将作为主分支父节点。`,
    })
  }

  function handleRemoveRef(item: LabRefItem) {
    if (item.isAutoPrevious && currentAutoAnchorKey) {
      setAutoRemovedAnchorKey(currentAutoAnchorKey)
      onNotify({
        tone: 'info',
        message: '已手动移除自动带入的上一张图；本次将按当前列表提交，生成后自动接续。',
      })
      return
    }
    setManualRefs((prev) => prev.filter((r) => r.id !== item.id))
  }

  function handleMoveRef(index: number, delta: -1 | 1) {
    const targetIdx = index + delta
    if (targetIdx < 0 || targetIdx >= orderedRefs.length) return
    const item = orderedRefs[index]

    if (shouldAttachAuto && autoCandidateItem) {
      const currentAutoPos = Math.max(0, Math.min(autoInsertIndex, manualRefs.length))
      if (item.isAutoPrevious) {
        setAutoInsertIndex(targetIdx)
        return
      }
      if (targetIdx === currentAutoPos) {
        setAutoInsertIndex(index)
        return
      }
      // Both items are in manualRefs
      const mIdxA = index > currentAutoPos ? index - 1 : index
      const mIdxB = targetIdx > currentAutoPos ? targetIdx - 1 : targetIdx
      setManualRefs((prev) => {
        const next = [...prev]
        const [moved] = next.splice(mIdxA, 1)
        next.splice(mIdxB, 0, moved)
        return next
      })
      return
    }

    setManualRefs((prev) => {
      const next = [...prev]
      const [moved] = next.splice(index, 1)
      next.splice(targetIdx, 0, moved)
      return next
    })
  }

  function handleBranchFromGraphNode(node: LiveWorktreeNode) {
    if (node.status !== 'succeeded' || node.images.length === 0) return
    const img = node.images[0]
    const imgId = img.id ?? `${node.nodeId}-0`
    if (img.mimeType === 'image/gif') {
      onNotify({ tone: 'warning', message: 'GIF 动图暂不支持作为分支参考图。' })
      return
    }
    // Switch canvas to this node and ensure it is the primary reference
    selectTreeNode(activeTree.treeId, node.nodeId, 0)
    setAutoRemovedAnchorKey(null)
    if (autoUsePrevious) {
      setAutoInsertIndex(0)
    } else {
      const newRef: LabRefItem = {
        id: `branch-ref-${imgId}-${Date.now()}`,
        kind: 'gallery',
        galleryImageId: imgId,
        taskId: node.nodeId,
        treeId: activeTree.treeId,
        frameLabel: 'FRAME 01',
        label: `FRAME 01 · ${node.prompt.slice(0, 22)}`,
        previewUrl: img.thumbnailUrl ?? img.url ?? MOCK_ARTWORKS.single,
        bytes: img.bytes ?? 2.4 * 1024 * 1024,
        mimeType: img.mimeType,
      }
      setManualRefs((prev) => [
        newRef,
        ...prev.filter((r) => !(r.kind === 'gallery' && r.galleryImageId === imgId)),
      ])
    }
    setGlobalGraphOpen(false)
    onNotify({
      tone: 'success',
      message: '已将该节点设为左侧主分支父节点，直接编辑提示词即可继续派生。',
    })
  }

  function handleSimulateHoldResolution(outcome: 'succeed' | 'fail') {
    const holdTree = worktrees['tree-hold-demo']
    if (!holdTree) return
    const now = Date.now()
    setNowMs(now)

    if (outcome === 'succeed') {
      const renewedExpiresAt = new Date(now + 7 * 86_400_000).toISOString()
      const newImgId = `img-hold-done-${now}`
      setWorktrees((prev) => {
        const target = prev['tree-hold-demo']
        if (!target) return prev
        const updatedNodes: WorktreeNode[] = target.nodes.map((node) => {
          if (node.nodeId === 'task-hold-run' && node.status !== 'deleted') {
            return {
              ...node,
              status: 'succeeded',
              images: [
                {
                  id: newImgId,
                  mimeType: 'image/png',
                  url: MOCK_ARTWORKS.heroLandscapeOriginal,
                  thumbnailUrl: MOCK_ARTWORKS.heroLandscapeThumb,
                  width: 2560,
                  height: 1440,
                  bytes: Math.round(4.72 * 1024 * 1024),
                  retentionDays: 7,
                  expiresAt: renewedExpiresAt,
                },
              ],
            }
          }
          if (node.status === 'succeeded') {
            return {
              ...node,
              images: node.images.map((im) => ({ ...im, expiresAt: renewedExpiresAt })),
            }
          }
          return node
        })
        return {
          ...prev,
          'tree-hold-demo': {
            ...target,
            inFlightHold: false,
            justRenewed: true,
            retentionDays: 7,
            expiresAt: renewedExpiresAt,
            nodes: updatedNodes,
          },
        }
      })
      selectTreeNode('tree-hold-demo', 'task-hold-run', 0)
      onNotify({
        tone: 'success',
        message: '在途子任务完成 · 父树已按「只延不缩」统一续期至 7 天后并解除过期保护！',
      })
    } else {
      onNotify({
        tone: 'warning',
        message:
          '模拟在途子任务失败：worktree_holds 已释放，过期父树立即对用户隐藏并进入后台清理（演示态暂保留方便继续审核）。',
      })
    }
  }

  function handleSimulateGenerate() {
    if (!canSubmit) return

    const primaryGalleryRef = orderedRefs.find((r) => r.kind === 'gallery')
    const extraGalleryRefs = orderedRefs
      .filter((r) => r.kind === 'gallery' && r.id !== primaryGalleryRef?.id)
      .map((r) => r.galleryImageId!)
      .filter(Boolean)

    // Determine target tree (either existing tree from primary gallery ref, or brand new root tree)
    let targetTreeId: string | null = null
    let parentNodeId: string | null = null
    let parentImageId: string | null = null

    if (primaryGalleryRef?.galleryImageId) {
      // Find which tree owns this gallery image or task
      if (primaryGalleryRef.treeId && worktrees[primaryGalleryRef.treeId]) {
        targetTreeId = primaryGalleryRef.treeId
        parentNodeId = primaryGalleryRef.taskId ?? null
        parentImageId = primaryGalleryRef.galleryImageId
      } else {
        for (const tree of Object.values(worktrees)) {
          const ownerNode = tree.nodes.find(
            (n) =>
              n.status === 'succeeded' &&
              (n.nodeId === primaryGalleryRef.taskId ||
                n.images.some((im) => im.id === primaryGalleryRef.galleryImageId)),
          )
          if (ownerNode) {
            targetTreeId = tree.treeId
            parentNodeId = ownerNode.nodeId
            parentImageId = primaryGalleryRef.galleryImageId
            break
          }
        }
      }
    }

    // Spec rule: do not allow starting additional branches off an already-expired held tree
    if (targetTreeId && worktrees[targetTreeId]?.inFlightHold) {
      onNotify({
        tone: 'warning',
        message:
          '该工作树已过原定有效期，在途保护期间禁止发起新的额外派生（防止无限串联延长）。',
      })
      return
    }

    if (simGenTimerRef.current !== null) {
      window.clearTimeout(simGenTimerRef.current)
    }

    simSeqRef.current += 1
    const seq = simSeqRef.current
    const newNodeId = `task-sim-${seq}`
    const now = Date.now()
    setNowMs(now)
    const createdIso = new Date(now).toISOString()
    const isNewRootTree = !targetTreeId
    const resolvedTreeId = targetTreeId ?? `tree-new-${seq}`
    const requestedCount = provider === 'openai-compatible' ? count : 1
    const trimmedPrompt = prompt.trim()

    const runningNode: WorktreeNode = {
      nodeId: newNodeId,
      parentNodeId,
      parentImageId,
      createdAt: createdIso,
      status: 'running',
      provider,
      model: effectiveModel,
      prompt: trimmedPrompt,
      expectedImageCount: requestedCount,
      expectedAspectRatio: ratio === 'auto' ? '16:9' : ratio,
      requestedSize: provider === 'openai-compatible' ? RATIO_TO_SIZE[ratio] : undefined,
      referenceImageCount: orderedRefs.length,
      extraReferenceImageIds: extraGalleryRefs,
      images: [],
    }

    setWorktrees((prev) => {
      if (isNewRootTree) {
        return {
          ...prev,
          [resolvedTreeId]: {
            treeId: resolvedTreeId,
            rootTaskId: newNodeId,
            retentionState: 'pending',
            retentionDays: 7,
            expiresAt: null,
            nodes: [runningNode],
            nextCursor: null,
          },
        }
      }
      const existing = prev[resolvedTreeId]
      return {
        ...prev,
        [resolvedTreeId]: {
          ...existing,
          nodes: [...existing.nodes, runningNode],
        },
      }
    })

    // Auto-expand rail if tree grows to >= 2 nodes
    if (!isNewRootTree) {
      setRailExpandOverride({ treeId: resolvedTreeId, expanded: true })
    } else {
      setRailExpandOverride(null)
    }

    setIsSimulatingGen(true)
    if (scenario === 'empty') {
      onScenarioChange('worktree-branch')
      setSelectionOverride({
        scenario: 'worktree-branch',
        treeId: resolvedTreeId,
        nodeId: newNodeId,
        frameIndex: 0,
      })
    } else {
      selectTreeNode(resolvedTreeId, newNodeId, 0)
    }

    onNotify({
      tone: 'info',
      message: isNewRootTree
        ? `已开启新工作树并提交显影队列（${requestedCount} 张）…`
        : `已在当前工作树派生新分支节点（附 ${orderedRefs.length} 张参考图），显影中…`,
    })

    simGenTimerRef.current = window.setTimeout(() => {
      const doneMs = Date.now()
      setNowMs(doneMs)
      const renewedExpiresAt = new Date(doneMs + 7 * 86_400_000).toISOString()

      const generatedImages = Array.from({ length: requestedCount }, (_, idx) => {
        const palettePool = [
          { orig: MOCK_ARTWORKS.branchSimNewOriginal, thumb: MOCK_ARTWORKS.branchSimNewThumb },
          { orig: MOCK_ARTWORKS.branchGlassOriginal, thumb: MOCK_ARTWORKS.branchGlassThumb },
          { orig: MOCK_ARTWORKS.branchDawnOriginal, thumb: MOCK_ARTWORKS.branchDawnThumb },
          { orig: MOCK_ARTWORKS.frame4, thumb: MOCK_ARTWORKS.frame4Thumb },
        ]
        const art = palettePool[(seq + idx) % palettePool.length]
        return {
          id: `img-sim-${seq}-${idx + 1}`,
          mimeType: 'image/png',
          url: art.orig,
          thumbnailUrl: art.thumb,
          width: 1536,
          height: 1024,
          bytes: Math.round((3.1 + idx * 0.24) * 1024 * 1024),
          thumbnailBytes: 118 * 1024,
          retentionDays: 7,
          expiresAt: renewedExpiresAt,
          mediaCategory: 'standard' as const,
        }
      })

      setWorktrees((prev) => {
        const tree = prev[resolvedTreeId]
        if (!tree) return prev
        const isPermanent = tree.retentionState === 'permanent'
        const existingExpiryMs = tree.expiresAt ? Date.parse(tree.expiresAt) : 0
        const nextExpiresAt = isPermanent
          ? null
          : existingExpiryMs > doneMs + 7 * 86_400_000
            ? tree.expiresAt
            : renewedExpiresAt

        const nextNodes: WorktreeNode[] = tree.nodes.map((node) => {
          if (node.nodeId === newNodeId && node.status !== 'deleted') {
            return {
              ...node,
              status: 'succeeded',
              images: generatedImages.map((im) => ({ ...im, expiresAt: nextExpiresAt })),
            }
          }
          if (node.status === 'succeeded' && nextExpiresAt) {
            return {
              ...node,
              images: node.images.map((im) => ({ ...im, expiresAt: nextExpiresAt })),
            }
          }
          return node
        })

        return {
          ...prev,
          [resolvedTreeId]: {
            ...tree,
            retentionState: isPermanent ? 'permanent' : 'finite',
            retentionDays: isPermanent ? null : 7,
            expiresAt: nextExpiresAt,
            justRenewed: !isNewRootTree && !isPermanent,
            nodes: nextNodes,
          },
        }
      })

      const nextTreeCount = isNewRootTree
        ? 1
        : (worktrees[resolvedTreeId]?.nodes.length ?? 1) + 1

      const completedTask: LabGenerationTask = {
        id: newNodeId,
        treeId: resolvedTreeId,
        parentTaskId: parentNodeId,
        parentImageId,
        treeNodeCount: nextTreeCount,
        status: 'succeeded',
        createdAt: createdIso,
        updatedAt: new Date(doneMs).toISOString(),
        provider,
        model: effectiveModel,
        prompt: trimmedPrompt,
        expectedImageCount: requestedCount,
        expectedAspectRatio: ratio === 'auto' ? '16:9' : ratio,
        requestedSize: provider === 'openai-compatible' ? RATIO_TO_SIZE[ratio] : undefined,
        referenceImageCount: orderedRefs.length,
        result: {
          provider,
          model: effectiveModel,
          createdAt: new Date(doneMs).toISOString(),
          images: generatedImages,
        },
      }

      setTasks((prev) => [
        completedTask,
        ...prev.map((t) =>
          t.treeId === resolvedTreeId
            ? {
                ...t,
                treeNodeCount: nextTreeCount,
                result: t.result
                  ? {
                      ...t.result,
                      images: t.result.images.map((im) => ({
                        ...im,
                        expiresAt: renewedExpiresAt,
                      })),
                    }
                  : undefined,
              }
            : t,
        ),
      ])

      // Also expose first newly generated image in the Gallery Reference Picker
      const firstNew = generatedImages[0]
      setPickerGalleryItems((prev) => [
        {
          key: firstNew.id,
          taskId: newNodeId,
          treeId: resolvedTreeId,
          url: firstNew.url,
          thumbnailUrl: firstNew.thumbnailUrl,
          width: firstNew.width,
          height: firstNew.height,
          mimeType: firstNew.mimeType,
          prompt: trimmedPrompt,
          model: effectiveModel,
          createdAt: createdIso,
          bytes: firstNew.bytes,
          thumbnailBytes: firstNew.thumbnailBytes,
          dimensions: `${firstNew.width} × ${firstNew.height}`,
          groupCount: generatedImages.length,
          retentionDays: 7,
          expiresAt: renewedExpiresAt,
          mediaCategory: 'standard',
        },
        ...prev,
      ])

      // Clear manual-removal override so auto-continue automatically attaches new FRAME 01!
      setAutoRemovedAnchorKey(null)
      setAutoInsertIndex(0)
      setIsSimulatingGen(false)

      onNotify({
        tone: 'success',
        message: isNewRootTree
          ? '新工作树首图生成完成 · 已自动切至 FRAME 01。'
          : '新分支节点生成完成 · 整棵工作树已统一续期至 7 天后（只延不缩）！',
      })
    }, 1200)
  }

  function renderAlertStrip() {
    if (scenario === 'recovery') {
      return (
        <div className={styles.recoveryAlert} role="alert">
          <div className={styles.recoveryAlertHead}>
            <Icon name="alert-circle" size={16} />
            <strong>
              {recoverySubMode === 'gone-410'
                ? '原任务已过期或已删除'
                : '上次提交还没确认'}
            </strong>
          </div>

          <div className={styles.recoveryModeSwitch} role="group" aria-label="恢复分支演示">
            <RippleButton
              type="button"
              aria-pressed={recoverySubMode === 'pending'}
              className={`${styles.recoveryModeBtn} ${recoverySubMode === 'pending' ? styles.recoveryModeBtnActive : ''}`}
              onClick={() => setRecoverySubMode('pending')}
            >
              未确认提交
            </RippleButton>
            <RippleButton
              type="button"
              aria-pressed={recoverySubMode === 'gone-410'}
              className={`${styles.recoveryModeBtn} ${recoverySubMode === 'gone-410' ? styles.recoveryModeBtnActive : ''}`}
              onClick={() => setRecoverySubMode('gone-410')}
            >
              已删除 (410)
            </RippleButton>
          </div>

          {recoverySubMode === 'gone-410' ? (
            <>
              <p>
                任务 <code>9f4a81d2-7b30-4e92</code> 已过期或被删除（410），已清理本地记录，不会自动重发。
              </p>
              <div className={styles.recoveryActions}>
                <RippleButton
                  type="button"
                  className={styles.recoveryBtnPrimary}
                  onClick={() => {
                    setRecoverySubMode('pending')
                    onScenarioChange('empty')
                    onNotify({ tone: 'info', message: '已清除失效记录' })
                  }}
                >
                  知道了
                </RippleButton>
              </div>
            </>
          ) : (
            <>
              <p>
                任务 <code>9f4a81d2-7b30-4e92</code> 断线前结果未知，重试会沿用原任务，不会重复扣费。
              </p>
              <div className={styles.recoveryActions}>
                <RippleButton
                  type="button"
                  className={styles.recoveryBtnPrimary}
                  onClick={() => {
                    onScenarioChange('generating')
                    onNotify({ tone: 'info', message: '已沿用原任务重试' })
                  }}
                >
                  重试原任务
                </RippleButton>
                <RippleButton
                  type="button"
                  className={styles.recoveryBtnTonal}
                  onClick={() => {
                    onScenarioChange('worktree-branch')
                    onNotify({ tone: 'success', message: '任务状态已同步' })
                  }}
                >
                  刷新状态
                </RippleButton>
              </div>
            </>
          )}
        </div>
      )
    }
    if (scenario === 'blocker') {
      return (
        <div className={styles.blockerAlert} role="status">
          <Icon name="settings" size={16} />
          <span>尚未选择可用渠道与模型，请点击上方渠道卡片完成选择。</span>
        </div>
      )
    }
    return null
  }

  function renderReferenceSection() {
    const firstGalleryIndex = orderedRefs.findIndex((r) => r.kind === 'gallery')
    return (
      <div
        className={`${p2Styles.refSection} ${isRefDragOver ? p2Styles.refSectionDragOver : ''}`}
        onDragOver={(e: ReactDragEvent<HTMLDivElement>) => {
          e.preventDefault()
          setIsRefDragOver(true)
        }}
        onDragLeave={() => setIsRefDragOver(false)}
        onDrop={(e: ReactDragEvent<HTMLDivElement>) => {
          e.preventDefault()
          setIsRefDragOver(false)
          handleAddLocalUpload()
        }}
      >
        <div className={p2Styles.refHeaderRow}>
          <div className={p2Styles.refTitleGroup}>
            <span className={styles.fieldTitle}>参考图与分支来源</span>
          </div>
          <span className={p2Styles.refBudgetMeta}>
            {orderedRefs.length}/{refLimits.maxCount} 张 · {formatBytes(totalRefBytes)} /{' '}
            {formatBytes(refLimits.maxTotalBytes)}
          </span>
        </div>

        {/* Two clear entry actions: Gallery Picker + Local Upload */}
        <div className={p2Styles.refEntryGroup}>
          <RippleButton
            type="button"
            className={`${p2Styles.refEntryBtn} ${p2Styles.refEntryBtnAccent}`}
            onClick={() => setGalleryPickerOpen(true)}
          >
            <Phase2Icon name="images" size={14} />
            <span>从图库添加</span>
          </RippleButton>
          <RippleButton
            type="button"
            className={p2Styles.refEntryBtn}
            onClick={handleAddLocalUpload}
          >
            <Phase2Icon name="upload" size={14} />
            <span>上传本地图</span>
          </RippleButton>
        </div>

        {/* 「默认选用上一次生成的图片」 M3 Switch Row */}
        <div className={p2Styles.autoSwitchRow}>
          <div className={p2Styles.autoSwitchCopy}>
            <span className={p2Styles.autoSwitchTitle}>默认选用上一次生成的图片</span>
            <span className={p2Styles.autoSwitchSub}>
              开启后自动带入画布当前帧并延续同分支
            </span>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={autoUsePrevious}
            aria-label="默认选用上一次生成的图片"
            className={`${p2Styles.m3Switch} ${autoUsePrevious ? p2Styles.m3SwitchOn : ''}`}
            onClick={() => {
              const next = !autoUsePrevious
              setAutoUsePrevious(next)
              if (next) {
                setAutoRemovedAnchorKey(null)
              }
              onNotify({
                tone: 'info',
                message: next
                  ? '已开启「默认选用上一次生成的图片」：自动锚定右侧画布当前帧。'
                  : '已关闭默认延续：仅使用手动添加的参考图或纯文生图。',
              })
            }}
          >
            <span className={p2Styles.m3SwitchThumb}>
              {autoUsePrevious ? <Icon name="check" size={11} /> : null}
            </span>
          </button>
        </div>

        {/* Subtle notice if user manually removed the auto-attached item */}
        {wasAutoManuallyRemoved ? (
          <div className={p2Styles.autoRemovedHint} role="status">
            <span>
              {orderedRefs.some((r) => r.kind === 'gallery')
                ? '已手动移除自动带入帧；提交将按下方参考图列表建树，生成后自动接续。'
                : '已手动移除，本次将开启新树；生成后自动接续。'}
            </span>
            <RippleButton
              type="button"
              className={p2Styles.autoRestoreBtn}
              onClick={() => setAutoRemovedAnchorKey(null)}
            >
              恢复带入
            </RippleButton>
          </div>
        ) : null}

        {/* Ordered mixed reference list (Gallery + Local) */}
        {orderedRefs.length > 0 ? (
          <>
            <div className={p2Styles.refOrderedList}>
              {orderedRefs.map((item, idx) => {
                const isPrimaryBranch = item.id === firstGalleryRefId
                const isExtraGallery = item.kind === 'gallery' && !isPrimaryBranch && firstGalleryIndex >= 0
                return (
                  <div
                    key={item.id}
                    className={`${p2Styles.refItemRow} ${isPrimaryBranch ? p2Styles.refItemPrimaryBranch : ''}`}
                  >
                    <span className={p2Styles.refOrderIndex}>{idx + 1}</span>
                    <span className={p2Styles.refThumbBox}>
                      <img src={item.previewUrl} alt="" />
                    </span>
                    <div className={p2Styles.refItemMeta}>
                      <span className={p2Styles.refItemTitle}>{item.label}</span>
                      <div className={p2Styles.refItemBadges}>
                        {item.isAutoPrevious ? (
                          <span className={`${p2Styles.refBadge} ${p2Styles.refBadgeAuto}`}>
                            延续自上一张 · {item.frameLabel}
                          </span>
                        ) : item.kind === 'gallery' ? (
                          <span className={`${p2Styles.refBadge} ${p2Styles.refBadgeExtra}`}>
                            图库引用
                          </span>
                        ) : (
                          <span className={`${p2Styles.refBadge} ${p2Styles.refBadgeLocal}`}>
                            本地上传
                          </span>
                        )}
                        {isPrimaryBranch ? (
                          <span className={`${p2Styles.refBadge} ${p2Styles.refBadgePrimary}`}>
                            主分支父节点
                          </span>
                        ) : isExtraGallery ? (
                          <span className={`${p2Styles.refBadge} ${p2Styles.refBadgeExtra}`}>
                            附加引用
                          </span>
                        ) : null}
                      </div>
                    </div>

                    <div className={p2Styles.refItemActions}>
                      {orderedRefs.length > 1 ? (
                        <>
                          <RippleButton
                            type="button"
                            className={p2Styles.refMicroBtn}
                            disabled={idx === 0}
                            aria-label={`上移参考图 ${idx + 1}`}
                            title="上移顺序"
                            onClick={() => handleMoveRef(idx, -1)}
                          >
                            <Phase2Icon name="arrow-up" size={12} />
                          </RippleButton>
                          <RippleButton
                            type="button"
                            className={p2Styles.refMicroBtn}
                            disabled={idx === orderedRefs.length - 1}
                            aria-label={`下移参考图 ${idx + 1}`}
                            title="下移顺序"
                            onClick={() => handleMoveRef(idx, 1)}
                          >
                            <Phase2Icon name="arrow-down" size={12} />
                          </RippleButton>
                        </>
                      ) : null}
                      <RippleButton
                        type="button"
                        className={p2Styles.refMicroBtn}
                        aria-label={`移除参考图 ${item.label}`}
                        title="移除参考图"
                        onClick={() => handleRemoveRef(item)}
                      >
                        <Icon name="close" size={13} />
                      </RippleButton>
                    </div>
                  </div>
                )
              })}
            </div>

            <div className={p2Styles.refBudgetBarTrack} aria-hidden="true">
              <div
                className={`${p2Styles.refBudgetBarFill} ${
                  isOverRefBudget
                    ? p2Styles.refBudgetBarOver
                    : refBudgetRatio >= 0.8
                      ? p2Styles.refBudgetBarWarn
                      : ''
                }`}
                style={{ width: `${Math.round(refBudgetRatio * 100)}%` }}
              />
            </div>
          </>
        ) : null}
      </div>
    )
  }

  function renderStageCanvas() {
    const visibleTasks =
      sampleMode === 'standard'
        ? tasks.filter(
            (t) => t.status !== 'succeeded' || Boolean(t.result?.images[0]?.thumbnailUrl),
          )
        : tasks

    const activeNodeImages =
      activeCanvasNode?.status === 'succeeded'
        ? activeCanvasNode.images.map((img, index) => {
            const key = img.id || `${activeCanvasNode.nodeId}-${index}`
            const originalUrl = img.url ?? MOCK_ARTWORKS.single
            const previewSrc = img.thumbnailUrl ?? originalUrl
            const decoded = decodedFallbackDims[key]
            const resolvedW = img.width ?? decoded?.w ?? null
            const resolvedH = img.height ?? decoded?.h ?? null
            const sizeWarning =
              activeCanvasNode.provider === 'openai-compatible' && resolvedW && resolvedH
                ? getOutputSizeWarning(
                    activeCanvasNode.requestedSize,
                    activeCanvasNode.expectedAspectRatio,
                    resolvedW,
                    resolvedH,
                  )
                : null
            const retentionSummary = getImageRetentionSummary(
              img.retentionDays ?? activeTree.retentionDays,
              img.expiresAt ?? activeTree.expiresAt,
              nowMs,
            )
            return {
              key,
              originalUrl,
              thumbnailUrl: img.thumbnailUrl ?? null,
              previewSrc,
              width: img.width ?? null,
              height: img.height ?? null,
              resolvedW,
              resolvedH,
              bytes: img.bytes ?? 2.2 * 1024 * 1024,
              mimeType: img.mimeType,
              isAnimated: img.mimeType === 'image/gif',
              isLegacy:
                (img.thumbnailUrl === null || img.thumbnailUrl === undefined) &&
                (img.width === null || img.width === undefined) &&
                (img.height === null || img.height === undefined),
              label: `FRAME ${String(index + 1).padStart(2, '0')}`,
              sizeLabel: resolvedW && resolvedH ? `${resolvedW} × ${resolvedH}` : null,
              sizeWarning,
              retentionDetail: retentionSummary.detailLabel,
            }
          })
        : []

    const activeHeroFrame = activeNodeImages[activeFrameIndex] ?? activeNodeImages[0] ?? null
    const treeRetention = getTreeRetentionBadge(activeTree, nowMs)

    const canvasLightboxItems: ProgressiveLightboxItem[] = activeNodeImages.map((img) => ({
      key: img.key,
      url: img.originalUrl,
      thumbnailUrl: img.thumbnailUrl,
      width: img.width,
      height: img.height,
      mimeType: img.mimeType,
      bytes: img.bytes,
      prompt: activeCanvasNode && isLiveNode(activeCanvasNode) ? activeCanvasNode.prompt : '',
      model:
        activeCanvasNode && isLiveNode(activeCanvasNode)
          ? activeCanvasNode.model
          : effectiveModel,
      createdAt: activeCanvasNode?.createdAt ?? new Date(nowMs).toISOString(),
      groupLabel:
        activeNodeImages.length > 1 ? `同任务 ${activeNodeImages.length} 帧翻页` : '单图作品',
      retentionDetail: img.retentionDetail,
    }))

    // All live images across the entire worktree for Rail / Global Graph Lightbox stepping
    const worktreeLightboxItems: ProgressiveLightboxItem[] = activeTree.nodes.flatMap((node) => {
      if (node.status !== 'succeeded') return []
      return node.images.map((img, idx) => ({
        key: img.id || `${node.nodeId}-${idx}`,
        url: img.url ?? MOCK_ARTWORKS.single,
        thumbnailUrl: img.thumbnailUrl ?? null,
        width: img.width ?? null,
        height: img.height ?? null,
        mimeType: img.mimeType,
        bytes: img.bytes ?? 2.2 * 1024 * 1024,
        prompt: node.prompt,
        model: node.model,
        createdAt: node.createdAt,
        groupLabel: `工作树节点 · FRAME ${String(idx + 1).padStart(2, '0')}/${String(node.images.length).padStart(2, '0')}`,
        retentionDetail: treeRetention.detailLabel,
      }))
    })

    function openCanvasLightbox(key: string) {
      setLightboxCtx((prev) => ({ mode: 'canvas', key, seq: (prev?.seq ?? 0) + 1 }))
    }

    function openWorktreeNodeLightbox(nodeId: string) {
      const targetNode = activeTree.nodes.find((n) => n.nodeId === nodeId)
      if (!targetNode || targetNode.status !== 'succeeded' || !targetNode.images.length) return
      const firstKey = targetNode.images[0].id || `${targetNode.nodeId}-0`
      setLightboxCtx((prev) => ({ mode: 'worktree', key: firstKey, seq: (prev?.seq ?? 0) + 1 }))
    }

    function stepHeroFrame(delta: -1 | 1) {
      if (!activeCanvasNode || activeNodeImages.length <= 1) return
      const nextIdx = (activeFrameIndex + delta + activeNodeImages.length) % activeNodeImages.length
      selectTreeNode(activeTree.treeId, activeCanvasNode.nodeId, nextIdx)
    }

    const isNodeDeveloping =
      scenario === 'generating' ||
      activeCanvasNode?.status === 'running' ||
      activeCanvasNode?.status === 'queued'

    const activeLightboxItems =
      lightboxCtx?.mode === 'worktree' ? worktreeLightboxItems : canvasLightboxItems

    return (
      <div className={p2Styles.stageCardMaximized}>
        {globalGraphOpen ? (
          <LabWorktreeCanvas
            tree={activeTree}
            activeNodeId={activeCanvasNode?.nodeId ?? ''}
            nowMs={nowMs}
            onBackToCanvas={() => setGlobalGraphOpen(false)}
            onOpenNodeInCanvas={(nodeId) => {
              selectTreeNode(activeTree.treeId, nodeId, 0)
              setGlobalGraphOpen(false)
            }}
            onZoomNode={openWorktreeNodeLightbox}
            onBranchFromNode={handleBranchFromGraphNode}
          />
        ) : (
          <>
            {/* Compact Stage Header Bar — maximizes vertical space for hero artwork */}
            <div className={p2Styles.stageBarCompact}>
              <div className={p2Styles.stageBarLeftCompact}>
                <span
                  className={`${p2Styles.compactStatusBadge} ${
                    isNodeDeveloping
                      ? styles.statusRunning
                      : scenario === 'recovery'
                        ? styles.statusWarn
                        : scenario === 'empty' || scenario === 'blocker'
                          ? styles.statusIdle
                          : styles.statusDone
                  }`}
                >
                  <span className={styles.statusDot} />
                  {isNodeDeveloping
                    ? activeCanvasNode?.status === 'queued'
                      ? '排队中'
                      : '正在显影'
                    : scenario === 'recovery'
                      ? recoverySubMode === 'gone-410'
                        ? '原任务已清理'
                        : '待确认恢复'
                      : scenario === 'empty'
                        ? '画布就绪'
                        : scenario === 'blocker'
                          ? '等待渠道'
                          : activeNodeImages.length > 1
                            ? `FRAME ${String(activeFrameIndex + 1).padStart(2, '0')} / ${String(activeNodeImages.length).padStart(2, '0')}`
                            : '已完成'}
                </span>

                <span className={p2Styles.compactMetaMono}>
                  {(activeCanvasNode && isLiveNode(activeCanvasNode)
                    ? activeCanvasNode.model
                    : effectiveModel) || '未选模型'}{' '}
                  ·{' '}
                  {(activeCanvasNode && isLiveNode(activeCanvasNode)
                    ? activeCanvasNode.requestedSize || activeCanvasNode.expectedAspectRatio
                    : ratio === 'auto'
                      ? '自动比例'
                      : ratio)}
                </span>

                {scenario !== 'empty' && scenario !== 'blocker' ? (
                  <span
                    className={`${p2Styles.treeRetentionPill} ${
                      treeRetention.tone === 'hold'
                        ? p2Styles.treeRetentionHold
                        : treeRetention.tone === 'urgent'
                          ? p2Styles.treeRetentionUrgent
                          : treeRetention.tone === 'permanent'
                            ? p2Styles.treeRetentionPermanent
                            : treeRetention.tone === 'renewed'
                              ? p2Styles.treeRetentionRenewed
                              : p2Styles.treeRetentionTimed
                    }`}
                    title={treeRetention.detailLabel}
                  >
                    {treeRetention.tone === 'hold' ? (
                      <Phase2Icon name="shield-clock" size={11} />
                    ) : (
                      <LabIcon name="clock" size={11} />
                    )}
                    <span>{treeRetention.shortLabel}</span>
                  </span>
                ) : null}
              </div>

              <div className={p2Styles.stageBarRightCompact}>
                {/* Mobile Worktree Trigger Pill */}
                {scenario !== 'empty' && scenario !== 'blocker' ? (
                  <RippleButton
                    type="button"
                    className={p2Styles.mobileTreeBtn}
                    onClick={() => setMobileTreeSheetOpen(true)}
                  >
                    <Phase2Icon name="branch" size={13} />
                    <span>工作树 ({activeTree.nodes.length})</span>
                  </RippleButton>
                ) : null}

                {/* Non-destructive One-Click Reuse Prompt & Params */}
                {activeCanvasNode &&
                isLiveNode(activeCanvasNode) &&
                scenario !== 'empty' &&
                scenario !== 'blocker' ? (
                  <RippleButton
                    type="button"
                    className={p2Styles.stageActionPill}
                    title="将该节点的提示词、模型与参数填入左侧控制栏"
                    onClick={() => handleReuseNodeParams(activeCanvasNode)}
                  >
                    <Phase2Icon name="reuse" size={12} />
                    <span>复用提示词与参数</span>
                  </RippleButton>
                ) : null}

                {activeHeroFrame && scenario !== 'empty' && scenario !== 'blocker' && !isNodeDeveloping ? (
                  <RippleButton
                    type="button"
                    className={`${p2Styles.stageActionPill} ${p2Styles.stageActionPillPrimary}`}
                    onClick={() =>
                      onNotify({
                        tone: 'info',
                        message: `已模拟下载 ${activeHeroFrame.label} 原图（${activeHeroFrame.sizeLabel ? `${activeHeroFrame.sizeLabel} · ` : ''}${formatBytes(activeHeroFrame.bytes)}）`,
                      })
                    }
                  >
                    <Icon name="download" size={13} />
                    <span>下载原图</span>
                  </RippleButton>
                ) : null}

                {scenario !== 'empty' && scenario !== 'blocker' ? (
                  <RippleButton
                    type="button"
                    className={p2Styles.stageActionGhost}
                    onClick={() => {
                      onScenarioChange('empty')
                      onNotify({ tone: 'info', message: '已清空当前预览画布。' })
                    }}
                  >
                    <Icon name="close" size={13} />
                    <span>清空</span>
                  </RippleButton>
                ) : null}
              </div>
            </div>

            {/* Split Right Stage: Center Maximized Canvas + Right Collapsible Branch Rail */}
            <div className={p2Styles.stageMainSplit}>
              <div className={p2Styles.stageCanvasColumn}>
                <div className={p2Styles.stageBodyMaximized}>
                  {/* In-Flight Hold Interactive Simulation Banner */}
                  {activeTree.inFlightHold && scenario !== 'empty' && scenario !== 'blocker' ? (
                    <div className={p2Styles.holdBanner} role="status">
                      <span className={p2Styles.holdBannerText}>
                        <Phase2Icon name="shield-clock" size={15} />
                        <span>
                          <strong>在途续期保护生效：</strong>
                          父树已过原定有效期，因存在显影中子任务暂保可见（期间禁止发起新分支）。
                        </span>
                      </span>
                      <div className={p2Styles.holdBannerActions}>
                        <RippleButton
                          type="button"
                          className={`${p2Styles.holdSimBtn} ${p2Styles.holdSimBtnPrimary}`}
                          onClick={() => handleSimulateHoldResolution('succeed')}
                        >
                          模拟子任务完成 · 续期
                        </RippleButton>
                        <RippleButton
                          type="button"
                          className={p2Styles.holdSimBtn}
                          onClick={() => handleSimulateHoldResolution('fail')}
                        >
                          模拟失败释放
                        </RippleButton>
                      </div>
                    </div>
                  ) : null}

                  {isNodeDeveloping ? (
                    <div className={styles.generatingGrid}>
                      {Array.from(
                        {
                          length: Math.min(
                            2,
                            activeCanvasNode && isLiveNode(activeCanvasNode)
                              ? Math.max(1, activeCanvasNode.expectedImageCount)
                              : 2,
                          ),
                        },
                        (_, idx) => (
                          <div key={idx} className={styles.developingCard}>
                            <div className={styles.developingShimmer} />
                            <div className={styles.developingLabel}>
                              <Icon name="loader" size={20} className={styles.spin} />
                              <strong>
                                {activeCanvasNode?.status === 'queued'
                                  ? '分支节点排队中…'
                                  : `新分支画面正在显影 ${idx + 1}/${
                                      activeCanvasNode && isLiveNode(activeCanvasNode)
                                        ? Math.min(2, Math.max(1, activeCanvasNode.expectedImageCount))
                                        : 2
                                    }`}
                              </strong>
                              <span>已在工作树实时生长 · 完成后自动续期整树</span>
                            </div>
                          </div>
                        ),
                      )}
                    </div>
                  ) : scenario === 'empty' || scenario === 'blocker' ? (
                    <div className={styles.emptyStage}>
                      <span className={styles.emptyTag}>FRAME 00 · CONTACT SHEET</span>
                      <h3>把脑海里的画面，变成作品</h3>
                      <p>
                        从下方挑一个创作灵感快速填入，或在左侧输入描述；开启「默认选用上一次生成的图片」后出图即自动延续同分支。
                      </p>
                      <div className={styles.emptyStarterGrid}>
                        {MOCK_PROMPT_PRESETS.map((preset) => (
                          <RippleButton
                            key={preset.label}
                            type="button"
                            className={styles.starterCard}
                            onClick={() => {
                              setPrompt(preset.prompt)
                              if (scenario === 'empty') onScenarioChange('worktree-branch')
                            }}
                          >
                            <strong>{preset.label}</strong>
                            <span>{preset.prompt.slice(0, 32)}…</span>
                          </RippleButton>
                        ))}
                      </div>
                    </div>
                  ) : activeHeroFrame ? (
                    <div className={p2Styles.heroFrameShell}>
                      <figure className={p2Styles.heroFigure}>
                        <div className={p2Styles.heroMediaStage}>
                          {activeNodeImages.length > 1 ? (
                            <>
                              <RippleButton
                                type="button"
                                rippleTone="light"
                                className={`${p2Styles.pageArrowBtn} ${p2Styles.pageArrowPrev}`}
                                aria-label="上一帧"
                                title="上一帧"
                                onClick={() => stepHeroFrame(-1)}
                              >
                                <Phase2Icon name="chevron-left" size={18} />
                              </RippleButton>
                              <RippleButton
                                type="button"
                                rippleTone="light"
                                className={`${p2Styles.pageArrowBtn} ${p2Styles.pageArrowNext}`}
                                aria-label="下一帧"
                                title="下一帧"
                                onClick={() => stepHeroFrame(1)}
                              >
                                <Phase2Icon name="chevron-right" size={18} />
                              </RippleButton>
                              <span className={p2Styles.heroFrameCounterOverlay}>
                                {activeHeroFrame.label} / {String(activeNodeImages.length).padStart(2, '0')}
                              </span>
                            </>
                          ) : null}

                          <RippleButton
                            ref={(el) => {
                              canvasFrameRefs.current[activeHeroFrame.key] = el
                            }}
                            type="button"
                            rippleTone="light"
                            className={p2Styles.heroMediaBtn}
                            aria-label={`查看大图与原图 ${activeHeroFrame.label}`}
                            onClick={() => openCanvasLightbox(activeHeroFrame.key)}
                          >
                            <img
                              className={p2Styles.heroMediaImg}
                              src={activeHeroFrame.previewSrc}
                              alt={activeHeroFrame.label}
                              onLoad={(e) => {
                                if (
                                  (activeHeroFrame.width === null || activeHeroFrame.height === null) &&
                                  e.currentTarget.naturalWidth > 0
                                ) {
                                  const w = e.currentTarget.naturalWidth
                                  const h = e.currentTarget.naturalHeight
                                  setDecodedFallbackDims((prev) =>
                                    prev[activeHeroFrame.key]?.w === w &&
                                    prev[activeHeroFrame.key]?.h === h
                                      ? prev
                                      : { ...prev, [activeHeroFrame.key]: { w, h } },
                                  )
                                }
                              }}
                            />
                            {activeHeroFrame.isAnimated ? (
                              <span className={phaseStyles.mediaCornerBadge} aria-label="GIF 动图">
                                <span className={phaseStyles.mediaCornerDot} aria-hidden="true" />
                                <span>GIF</span>
                              </span>
                            ) : null}
                            <span className={phaseStyles.canvasZoomHint}>
                              <Icon name="eye" size={14} />
                              <span>
                                {activeHeroFrame.isAnimated ? '查看动图原图' : '查看大图 · 原图'}
                              </span>
                            </span>
                          </RippleButton>
                        </div>

                        <figcaption className={p2Styles.heroCaptionCompact}>
                          <span className={p2Styles.heroCaptionLeft}>
                            <strong>{activeHeroFrame.label}</strong>
                            <span className={phaseStyles.canvasFrameHint}>
                              {activeHeroFrame.thumbnailUrl
                                ? '· 缩略预览'
                                : activeHeroFrame.isAnimated
                                  ? '· 动图原图'
                                  : activeHeroFrame.isLegacy
                                    ? '· 原图直出'
                                    : ''}
                            </span>
                          </span>
                          <span className={p2Styles.heroCaptionRight}>
                            <span>
                              {activeHeroFrame.sizeLabel ?? formatBytes(activeHeroFrame.bytes)}
                            </span>
                            <RippleButton
                              type="button"
                              className={phaseStyles.canvasFrameDownloadBtn}
                              aria-label={`下载原图 ${activeHeroFrame.label}`}
                              title={`下载原图（${formatBytes(activeHeroFrame.bytes)}）`}
                              onClick={() =>
                                onNotify({
                                  tone: 'info',
                                  message: `已模拟下载 ${activeHeroFrame.label} 原图（${
                                    activeHeroFrame.sizeLabel ? `${activeHeroFrame.sizeLabel} · ` : ''
                                  }${formatBytes(activeHeroFrame.bytes)}）`,
                                })
                              }
                            >
                              <Icon name="download" size={13} />
                            </RippleButton>
                          </span>
                        </figcaption>
                      </figure>

                      {/* Multi-Image Paging Film Strip */}
                      {activeNodeImages.length > 1 ? (
                        <div className={p2Styles.framePagerBar} aria-label="同任务多图翻页切换">
                          <div className={p2Styles.frameThumbList}>
                            {activeNodeImages.map((img, idx) => {
                              const isCurrent = idx === activeFrameIndex
                              return (
                                <RippleButton
                                  key={img.key}
                                  type="button"
                                  aria-pressed={isCurrent}
                                  className={`${p2Styles.frameThumbBtn} ${
                                    isCurrent ? p2Styles.frameThumbBtnActive : ''
                                  }`}
                                  onClick={() => {
                                    if (activeCanvasNode) {
                                      selectTreeNode(activeTree.treeId, activeCanvasNode.nodeId, idx)
                                    }
                                  }}
                                >
                                  <img
                                    src={img.previewSrc}
                                    alt=""
                                    className={p2Styles.frameThumbMiniImg}
                                  />
                                  <span>0{idx + 1}</span>
                                </RippleButton>
                              )
                            })}
                          </div>
                          <span className={p2Styles.framePagerMeta}>
                            翻页同步参考帧 · 共 {activeNodeImages.length} 张
                          </span>
                        </div>
                      ) : null}

                      {activeHeroFrame.sizeWarning ? (
                        <p role="status" className={phaseStyles.sizeWarningBanner} style={{ width: '100%' }}>
                          <Icon name="alert-circle" size={15} />
                          <span>{activeHeroFrame.sizeWarning} 原图已保留。</span>
                        </p>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              </div>

              {/* Right Collapsible Branch Rail (Desktop) */}
              {scenario !== 'empty' && scenario !== 'blocker' ? (
                <LabWorktreeRail
                  tree={activeTree}
                  activeNodeId={activeCanvasNode?.nodeId ?? ''}
                  expanded={isRailExpanded}
                  nowMs={nowMs}
                  onToggleExpanded={() =>
                    setRailExpandOverride({
                      treeId: activeTree.treeId,
                      expanded: !isRailExpanded,
                    })
                  }
                  onOpenGlobalGraph={() => setGlobalGraphOpen(true)}
                  onSelectNode={(nodeId) => selectTreeNode(activeTree.treeId, nodeId, 0)}
                  onZoomNode={openWorktreeNodeLightbox}
                />
              ) : null}
            </div>
          </>
        )}

        {/* Bottom Chronological TaskRoll with Worktree Branch Badges */}
        <div
          className={`${styles.filmstripDock} ${p2Styles.filmstripDockCompact}`}
          aria-label="最近任务记录"
        >
          <div className={styles.filmstripHead}>
            <span>任务胶卷</span>
            <span className={styles.filmstripCount}>
              {visibleTasks.length} 条记录 · 点击切换画布与所属工作树（不覆盖左侧提示词）
            </span>
          </div>
          <div className={`${styles.filmstripRow} ${p2Styles.filmstripRowHorizontal}`}>
            {visibleTasks.map((task) => {
              const selected =
                scenario !== 'empty' &&
                scenario !== 'blocker' &&
                activeCanvasNode?.nodeId === task.id
              const firstImage = task.result?.images[0]
              const thumb = firstImage?.thumbnailUrl ?? firstImage?.url
              const isGifTask = firstImage?.mimeType === 'image/gif'
              const taskTree = task.treeId ? worktrees[task.treeId] : null
              const liveTreeNodeCount = taskTree ? taskTree.nodes.length : task.treeNodeCount ?? 0
              const taskRetention =
                task.status === 'succeeded' && firstImage
                  ? getImageRetentionSummary(
                      firstImage.retentionDays,
                      taskTree?.expiresAt ?? firstImage.expiresAt,
                      nowMs,
                    )
                  : null

              return (
                <RippleButton
                  key={task.id}
                  type="button"
                  aria-pressed={selected}
                  className={`${styles.filmCard} ${selected ? styles.filmCardSelected : ''}`}
                  onClick={() => {
                    if (task.status === 'failed') {
                      onNotify({
                        tone: 'warning',
                        message: task.error
                          ? `任务失败（${task.error.code}）：${task.error.message}，原提交日额度已自动退回（失败任务不进入工作树）。`
                          : '该任务生成失败，已自动退回原提交日额度。',
                      })
                      return
                    }
                    if (task.treeId && worktrees[task.treeId]) {
                      setGlobalGraphOpen(false)
                      if (scenario === 'empty' || scenario === 'blocker' || scenario === 'generating') {
                        onScenarioChange('worktree-branch')
                        setSelectionOverride({
                          scenario: 'worktree-branch',
                          treeId: task.treeId,
                          nodeId: task.id,
                          frameIndex: 0,
                        })
                      } else {
                        selectTreeNode(task.treeId, task.id, 0)
                      }
                    }
                  }}
                >
                  <span className={`${styles.filmThumb} ${phaseStyles.filmThumbRelative}`}>
                    {thumb ? (
                      <>
                        <ShimmerImage src={thumb} alt="" aspectRatio="1 / 1" iconSize={14} />
                        {isGifTask ? (
                          <span className={phaseStyles.filmThumbGifTag} aria-hidden="true">
                            GIF
                          </span>
                        ) : null}
                      </>
                    ) : (
                      <Icon
                        name={task.status === 'running' ? 'loader' : 'alert-circle'}
                        size={16}
                        className={task.status === 'running' ? styles.spin : ''}
                      />
                    )}
                  </span>
                  <span className={styles.filmMeta}>
                    <span className={styles.filmMetaHeader}>
                      <strong data-status={task.status}>
                        {task.status === 'succeeded'
                          ? '已完成'
                          : task.status === 'running'
                            ? '生成中'
                            : '失败'}
                      </strong>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                        {liveTreeNodeCount >= 2 ? (
                          <span
                            className={p2Styles.filmBranchBadge}
                            title={`所属工作树含 ${liveTreeNodeCount} 个节点`}
                          >
                            <Phase2Icon name="branch" size={10} />
                            <span>{liveTreeNodeCount}</span>
                          </span>
                        ) : null}
                        {taskRetention ? (
                          <span
                            className={`${styles.filmRetentionTag} ${
                              taskRetention.tone === 'urgent' ? styles.filmRetentionUrgent : ''
                            }`}
                            title={taskRetention.detailLabel}
                          >
                            {taskRetention.isPermanent
                              ? '永久'
                              : taskTree?.inFlightHold
                                ? '保护中'
                                : firstImage?.retentionDays
                                  ? `${firstImage.retentionDays}天`
                                  : '限时'}
                          </span>
                        ) : null}
                      </span>
                    </span>
                    <span>{task.prompt}</span>
                  </span>
                </RippleButton>
              )
            })}
          </div>
        </div>

        {/* Mobile Full-Height Worktree Sheet */}
        <LabWorktreeMobileSheet
          open={mobileTreeSheetOpen}
          overlayId="lab-overlay-root"
          tree={activeTree}
          activeNodeId={activeCanvasNode?.nodeId ?? ''}
          nowMs={nowMs}
          onClose={() => setMobileTreeSheetOpen(false)}
          onOpenGlobalGraph={() => setGlobalGraphOpen(true)}
          onSelectNode={(nodeId) => selectTreeNode(activeTree.treeId, nodeId, 0)}
          onZoomNode={openWorktreeNodeLightbox}
        />

        {/* Shared Phase 1 Progressive Fullscreen Lightbox */}
        <ProgressiveLightbox
          items={activeLightboxItems}
          activeKey={lightboxCtx?.key ?? null}
          openSeq={lightboxCtx?.seq ?? 0}
          overlayId="lab-overlay-root"
          originalLoadMode={originalLoadMode}
          getOriginElement={getCanvasOriginElement}
          onStep={(nextItem) =>
            setLightboxCtx((prev) => (prev ? { ...prev, key: nextItem.key } : null))
          }
          onClose={() => setLightboxCtx(null)}
          onDownload={(item) =>
            onNotify({
              tone: 'info',
              message: `已模拟下载原图（${
                item.width && item.height ? `${item.width} × ${item.height} · ` : ''
              }${formatBytes(item.bytes)}）`,
            })
          }
          onRetrySuccess={(item) =>
            onNotify({
              tone: 'success',
              message: `原图重试加载成功（${formatBytes(item.bytes)}）`,
            })
          }
        />
      </div>
    )
  }

  function renderParamControls() {
    return (
      <div className={styles.paramStack}>
        <div className={styles.fieldGroup}>
          <div className={styles.fieldHead}>
            <span className={styles.fieldTitle}>画面比例</span>
            <span className={styles.fieldMeta}>
              {ratio === 'auto' ? '模型自动' : RATIO_TO_SIZE[ratio] ?? ratio}
            </span>
          </div>
          <RatioTileSelector value={ratio} onChange={setRatio} />
        </div>

        <div className={styles.twoCol}>
          {provider === 'openai-compatible' ? (
            <div className={styles.fieldGroup}>
              <span className={styles.fieldTitle}>画质档位</span>
              <SegmentedRail
                label="画质档位"
                value={quality}
                options={[
                  { value: 'auto', label: '自动' },
                  { value: 'medium', label: '标准' },
                  { value: 'high', label: '高' },
                  { value: 'max', label: '极致' },
                ]}
                onChange={setQuality}
              />
            </div>
          ) : (
            <div className={styles.fieldGroup}>
              <span className={styles.fieldTitle}>输出分辨率</span>
              <SegmentedRail
                label="输出分辨率"
                value={geminiSize}
                options={[
                  { value: '1K', label: '1K' },
                  { value: '2K', label: '2K' },
                  { value: '4K', label: '4K' },
                ]}
                onChange={setGeminiSize}
              />
            </div>
          )}

          {provider === 'openai-compatible' ? (
            <div className={styles.fieldGroup}>
              <span className={styles.fieldTitle}>生成数量</span>
              <CountStepper value={count} onChange={setCount} />
            </div>
          ) : (
            <div className={styles.fieldGroup}>
              <span className={styles.fieldTitle}>输出模式</span>
              <RippleButton
                type="button"
                aria-pressed={imageOnly}
                className={`${styles.toggleChip} ${imageOnly ? styles.toggleChipActive : ''}`}
                onClick={() => setImageOnly((v) => !v)}
              >
                <Icon name={imageOnly ? 'check' : 'image'} size={15} />
                <span>{imageOnly ? '仅输出图片' : '图文混合'}</span>
              </RippleButton>
            </div>
          )}
        </div>

        <RippleButton
          type="button"
          className={styles.advancedToggle}
          aria-expanded={showAdvanced}
          onClick={() => setShowAdvanced((v) => !v)}
        >
          <span>高级参数（输出格式 · 背景 · 审核）</span>
          <Icon name="chevron-down" size={16} className={showAdvanced ? styles.rotated : ''} />
        </RippleButton>

        {showAdvanced ? (
          <div className={styles.advancedPanel}>
            <div className={styles.fieldGroup}>
              <span className={styles.fieldTitle}>输出格式</span>
              <StudioSelect
                label="输出格式"
                value={format}
                options={[
                  { value: 'png', label: 'PNG（无损）' },
                  { value: 'jpeg', label: 'JPEG' },
                  { value: 'webp', label: 'WebP' },
                ]}
                onChange={setFormat}
              />
            </div>
            <div className={styles.fieldGroup}>
              <span className={styles.fieldTitle}>背景</span>
              <StudioSelect
                label="背景"
                value={background}
                options={[
                  { value: 'auto', label: '自动' },
                  { value: 'opaque', label: '不透明' },
                  ...(format !== 'jpeg' ? [{ value: 'transparent' as const, label: '透明' }] : []),
                ]}
                onChange={setBackground}
              />
            </div>
          </div>
        ) : null}
      </div>
    )
  }

  const activeIdx = Math.max(
    0,
    NAV_ROUTES.findIndex((r) => r.id === activePage),
  )
  const isSwipeEnabled = viewportMode === 'mobile' || isNarrowViewport
  const swipeProgress =
    dragState.active && dragState.containerWidth > 0
      ? -dragState.dragX / dragState.containerWidth
      : 0

  const peekDirection: -1 | 0 | 1 = dragState.active
    ? dragState.dragX < 0
      ? 1
      : dragState.dragX > 0
        ? -1
        : 0
    : dragState.settlingPeekDir
  const peekIdx = peekDirection !== 0 ? activeIdx + peekDirection : -1
  const peekPage =
    peekIdx >= 0 && peekIdx < NAV_ROUTES.length ? NAV_ROUTES[peekIdx].id : null

  function clearDrag(withSettleDir: -1 | 0 | 1 = 0) {
    if (settleTimerRef.current !== null) {
      window.clearTimeout(settleTimerRef.current)
      settleTimerRef.current = null
    }
    setDragState({
      active: false,
      dragX: 0,
      containerWidth: viewportRef.current?.clientWidth || 390,
      settlingPeekDir: withSettleDir,
    })
    if (withSettleDir !== 0) {
      settleTimerRef.current = window.setTimeout(() => {
        setDragState((prev) => ({ ...prev, settlingPeekDir: 0 }))
      }, 250)
    }
  }

  function handleTabSwitch(nextPage: LabPageRoute) {
    clearDrag(0)
    onPageChange(nextPage, 0)
  }

  function handlePagerPointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (!isSwipeEnabled && event.pointerType !== 'touch') return
    if (event.pointerType === 'mouse' && event.button !== 0) return

    const target = event.target
    if (
      target instanceof Element &&
      target.closest(
        'input, textarea, select, option, [contenteditable="true"], [role="dialog"], [role="listbox"], [data-no-swipe="true"]',
      )
    ) {
      return
    }

    if (settleTimerRef.current !== null) {
      window.clearTimeout(settleTimerRef.current)
      settleTimerRef.current = null
    }
    gestureRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      startTime: performance.now(),
      locked: 'none',
      lastDx: 0,
    }
  }

  function handlePagerPointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    const g = gestureRef.current
    if (g.pointerId !== event.pointerId) return

    const dx = event.clientX - g.startX
    const dy = event.clientY - g.startY

    if (g.locked === 'none') {
      if (Math.hypot(dx, dy) < 10) return
      if (Math.abs(dy) >= Math.abs(dx) * 0.92) {
        g.locked = 'vertical'
        return
      }
      g.locked = 'horizontal'
      try {
        event.currentTarget.setPointerCapture(event.pointerId)
      } catch {
        // Ignore if pointer capture is unavailable in synthetic test environments
      }
    }

    if (g.locked !== 'horizontal') return

    const width = viewportRef.current?.clientWidth || 390
    let effectiveDx = dx
    if ((activeIdx === 0 && dx > 0) || (activeIdx === NAV_ROUTES.length - 1 && dx < 0)) {
      effectiveDx = dx * 0.25
    }
    effectiveDx = Math.max(-width, Math.min(width, effectiveDx))
    g.lastDx = effectiveDx

    setDragState({
      active: true,
      dragX: effectiveDx,
      containerWidth: width,
      settlingPeekDir: 0,
    })
  }

  function handlePagerPointerUp(event: ReactPointerEvent<HTMLDivElement>) {
    const g = gestureRef.current
    if (g.pointerId !== event.pointerId) return

    const wasHorizontal = g.locked === 'horizontal'
    const dx = g.lastDx
    const dt = Math.max(performance.now() - g.startTime, 16)
    const vx = dx / dt
    g.pointerId = null
    g.locked = 'none'

    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
      try {
        event.currentTarget.releasePointerCapture(event.pointerId)
      } catch {
        // Safe cleanup guard
      }
    }

    if (!wasHorizontal) return

    suppressClickRef.current = true
    window.setTimeout(() => {
      suppressClickRef.current = false
    }, 80)

    const width = viewportRef.current?.clientWidth || 390
    const committed =
      Math.abs(dx) > width * 0.22 || (Math.abs(dx) > 40 && Math.abs(vx) > 0.32)

    if (committed && dx < 0 && activeIdx < NAV_ROUTES.length - 1) {
      clearDrag(0)
      onPageChange(NAV_ROUTES[activeIdx + 1].id, dx)
      return
    }
    if (committed && dx > 0 && activeIdx > 0) {
      clearDrag(0)
      onPageChange(NAV_ROUTES[activeIdx - 1].id, dx)
      return
    }

    clearDrag(dx < 0 ? 1 : dx > 0 ? -1 : 0)
  }

  function renderPageBody(pageId: LabPageRoute) {
    if (pageId === 'workbench') {
      if (scenario === 'loading') {
        return (
          <div
            className={`${styles.proLayout} ${p2Styles.proLayoutPhase2} ${isMobileUI ? p2Styles.proLayoutMobile : ''}`}
            role="status"
            aria-busy="true"
            aria-label="正在加载工作台"
          >
            <aside className={styles.proRail} aria-hidden="true">
              <div className={styles.proRailScroll}>
                <div className={styles.skeletonRailCard}>
                  <SkeletonBlock
                    variant="rect"
                    width={34}
                    height={34}
                    radius="var(--md-sys-shape-corner-medium)"
                  />
                  <div className={styles.skeletonCol}>
                    <SkeletonBlock variant="text" width="46%" height={11} />
                    <SkeletonBlock variant="text" width="76%" height={14} staggerIndex={1} />
                  </div>
                  <SkeletonBlock variant="pill" width={62} height={24} staggerIndex={2} />
                </div>

                <div className={styles.promptCard}>
                  <div className={styles.fieldHead}>
                    <SkeletonBlock variant="text" width={64} height={13} />
                    <SkeletonBlock variant="text" width={48} height={11} staggerIndex={1} />
                  </div>
                  <SkeletonBlock
                    variant="field"
                    height={96}
                    radius="var(--md-sys-shape-corner-large) var(--md-sys-shape-corner-large) var(--md-sys-shape-corner-extra-small) var(--md-sys-shape-corner-extra-small)"
                    staggerIndex={1}
                  />
                  <SkeletonBlock
                    variant="rect"
                    width="100%"
                    height={82}
                    radius="var(--md-sys-shape-corner-large)"
                    staggerIndex={2}
                  />
                </div>

                <div className={styles.paramStack}>
                  <ConnectedRatioSkeleton />
                  <SplitCtaSkeleton />
                </div>
              </div>
            </aside>

            <section className={styles.proStage} aria-hidden="true">
              <div className={styles.stageCard}>
                <div className={styles.stageBar}>
                  <div className={styles.stageBarLeft}>
                    <SkeletonBlock variant="pill" width={104} height={26} />
                    <SkeletonBlock variant="text" width={142} height={12} staggerIndex={1} />
                  </div>
                  <div className={styles.stageBarActions}>
                    <SkeletonBlock variant="pill" width={92} height={28} staggerIndex={1} />
                  </div>
                </div>
                <div className={styles.stageBody}>
                  <div className={styles.singleLightbox}>
                    <div className={styles.artworkFigure}>
                      <SkeletonBlock
                        variant="media"
                        aspectRatio="16 / 9"
                        radius={0}
                        icon="sparkles"
                        iconSize={26}
                      />
                    </div>
                  </div>
                </div>
              </div>
            </section>
          </div>
        )
      }

      return (
        <div
          className={`${styles.proLayout} ${p2Styles.proLayoutPhase2} ${
            isMobileUI ? p2Styles.proLayoutMobile : ''
          }`}
        >
          <aside className={styles.proRail}>
            <div className={styles.proRailScroll} style={{ gap: 11, padding: 13 }}>
              <ChannelModelBar
                channels={MOCK_CHANNELS}
                channelId={effectiveChannelId}
                provider={provider}
                model={effectiveModel}
                catalog={catalog}
                templates={MOCK_TEMPLATES}
                quota={MOCK_QUOTA}
                onChannelChange={setChannelId}
                onProviderChange={setProvider}
                onModelChange={setModel}
                onApplyTemplate={applyTemplate}
              />

              {renderAlertStrip()}

              <div className={styles.promptCard}>
                <div className={styles.fieldHead}>
                  <span className={styles.fieldTitle}>画面描述</span>
                  <span className={styles.fieldMeta}>{prompt.trim().length} / 4000</span>
                </div>
                <textarea
                  className={styles.promptTextarea}
                  style={{ minHeight: 82 }}
                  rows={3}
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                  placeholder="描述主体、光线、材质与构图…"
                />
                <div className={styles.presetMiniRow}>
                  {MOCK_PROMPT_PRESETS.map((p) => (
                    <RippleButton
                      key={p.label}
                      type="button"
                      className={styles.presetChip}
                      onClick={() => setPrompt(p.prompt)}
                    >
                      {p.label}
                    </RippleButton>
                  ))}
                </div>
              </div>

              {/* Phase 2 Upgraded Reference Section & 「默认选用上一次生成的图片」 Switch */}
              {renderReferenceSection()}

              {renderParamControls()}
            </div>

            <footer className={styles.proRailFooter}>
              <div className={styles.readinessLine}>
                {scenario === 'blocker' ? (
                  <span className={styles.readinessErr}>请先在上方选择渠道和模型</span>
                ) : scenario === 'recovery' ? (
                  <span className={styles.readinessErr}>存在待确认提交，恢复前暂停新建</span>
                ) : isOverRefBudget ? (
                  <span className={styles.readinessErr}>
                    参考图超出 {refLimits.label}上限，请先移除部分图片
                  </span>
                ) : (
                  <span className={styles.readinessOk}>
                    {orderedRefs.some((r) => r.kind === 'gallery')
                      ? '就绪 · 将在当前分支派生并续期整树'
                      : activeChannel?.scope === 'shared'
                        ? '就绪 · 开启新工作树（消耗 1 次共享额度）'
                        : '就绪 · 开启新工作树（私有渠道直连）'}
                  </span>
                )}
                <span className={styles.shortcutHint}>⌘ ↵</span>
              </div>
              <M3SplitGenerateButton
                label={
                  isSimulatingGen || scenario === 'generating'
                    ? '正在显影…'
                    : `生成图像 (${provider === 'openai-compatible' ? count : 1})`
                }
                busy={isSimulatingGen || scenario === 'generating'}
                disabled={!canSubmit}
                templates={matchingTemplates}
                onGenerate={handleSimulateGenerate}
                onApplyTemplate={applyTemplate}
              />
            </footer>
          </aside>

          <section className={styles.proStage}>{renderStageCanvas()}</section>

          {/* Phase 2 Gallery Reference Picker Modal / Mobile Bottom-Sheet */}
          <LabGalleryRefPicker
            open={galleryPickerOpen}
            isMobile={isMobileUI}
            overlayId="lab-overlay-root"
            provider={provider}
            items={pickerGalleryItems}
            existingGalleryIds={existingGalleryIds}
            existingCount={orderedRefs.length}
            existingBytes={totalRefBytes}
            onClose={() => setGalleryPickerOpen(false)}
            onConfirm={handleConfirmGalleryRefs}
          />
        </div>
      )
    }

    if (pageId === 'gallery') {
      return (
        <GalleryPrototype
          loadMode={loadMode}
          galleryScenario={galleryScenario}
          originalLoadMode={originalLoadMode}
          sampleMode={sampleMode}
          onGalleryScenarioChange={onGalleryScenarioChange}
          onGoWorkbench={() => handleTabSwitch('workbench')}
          onNotify={onNotify}
        />
      )
    }
    if (pageId === 'channels') {
      return <ChannelsPrototype scope="private" loadMode={loadMode} onNotify={onNotify} />
    }
    if (pageId === 'account') {
      return <AccountPrototype loadMode={loadMode} onNotify={onNotify} />
    }
    return (
      <AdminPrototype
        loadMode={loadMode}
        activeTab={adminTab}
        onTabChange={onAdminTabChange}
        onNotify={onNotify}
      />
    )
  }

  return (
    <div
      className={`${styles.frame} ${viewportMode === 'mobile' ? styles.frameMobile : ''} ${
        isMobileUI ? p2Styles.mobileMode : ''
      }`}
    >
      {/* M3 Top App Bar + Desktop Primary Tabs */}
      <header className={styles.appHeader}>
        <RippleButton
          type="button"
          className={styles.appBrand}
          onClick={() => handleTabSwitch('workbench')}
        >
          <span className={styles.brandGlyph}>
            <Icon name="banana" size={19} />
          </span>
          <div className={styles.brandWordmark}>
            <strong>nanobanana</strong>
            <span className={styles.brandTag}>STUDIO</span>
          </div>
        </RippleButton>

        <div className={styles.desktopNavHost}>
          <M3PrimaryTabs
            inHeader
            variant="fixed"
            label="主栏目导航"
            value={activePage}
            items={NAV_ROUTES}
            swipeProgress={swipeProgress}
            onChange={handleTabSwitch}
          />
        </div>

        <div className={styles.appHeaderRight}>
          <RippleButton
            type="button"
            className={styles.userPill}
            onClick={() => handleTabSwitch('account')}
            title="查看账号安全与日额度"
          >
            leon · 今日 12/50
          </RippleButton>
        </div>
      </header>

      {/* Mobile Primary Tabs Row */}
      <div className={styles.mobileTabsHost}>
        <M3PrimaryTabs
          variant="fixed"
          label="移动端主栏目导航"
          value={activePage}
          items={NAV_ROUTES}
          swipeProgress={swipeProgress}
          onChange={handleTabSwitch}
        />
      </div>

      {/* Swipeable Primary Stage */}
      <div
        ref={viewportRef}
        className={`${styles.pagerViewport} ${isSwipeEnabled ? styles.pagerViewportSwipeable : ''}`}
        onPointerDown={handlePagerPointerDown}
        onPointerMove={handlePagerPointerMove}
        onPointerUp={handlePagerPointerUp}
        onPointerCancel={handlePagerPointerUp}
        onClickCapture={(e) => {
          if (suppressClickRef.current) {
            suppressClickRef.current = false
            e.preventDefault()
            e.stopPropagation()
          }
        }}
      >
        <div className={styles.pagerStage}>
          {!dragState.active && pageTransition ? (
            <div
              key={`exit-${pageTransition.key}`}
              className={styles.pagerExitSlide}
              style={
                {
                  '--slide-dir': pageTransition.dir,
                  '--start-x': `${pageTransition.enterOffsetX}px`,
                } as CSSProperties
              }
              aria-hidden="true"
            >
              {renderPageBody(pageTransition.fromPage)}
            </div>
          ) : null}

          <div
            key={`active-${activePage}`}
            className={
              dragState.active
                ? styles.pagerDraggingSlide
                : !dragState.active && pageTransition
                  ? styles.pagerEnterSlide
                  : styles.pagerIdleSlide
            }
            style={
              dragState.active
                ? { transform: `translate3d(${dragState.dragX}px, 0, 0)` }
                : !dragState.active && pageTransition
                  ? ({
                      '--slide-dir': pageTransition.dir,
                      '--start-x': `${pageTransition.enterOffsetX}px`,
                    } as CSSProperties)
                  : undefined
            }
          >
            {renderPageBody(activePage)}
          </div>

          {peekPage && !pageTransition ? (
            <div
              className={dragState.active ? styles.pagerPeekDragging : styles.pagerPeekSettling}
              style={{
                transform: `translate3d(calc(${peekDirection * 100}% + ${dragState.dragX}px), 0, 0)`,
              }}
              aria-hidden="true"
            >
              {renderPageBody(peekPage)}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  )
}
