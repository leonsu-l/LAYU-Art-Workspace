import { useEffect, useMemo, useState } from 'react'
import { ConnectionSettingsPanel, GenerationParamsPanel } from './components/ConfigPanel'
import { Icon } from './components/Icon'
import { ChannelModelBar, M3SplitGenerateButton } from './studio/Controls'
import { RippleButton } from './studio/Ripple'
import { SkeletonBlock } from './studio/Skeleton'
import { useNotify } from './studio/useNotify'
import type { Template } from '@nanobanana/shared/types/studio'
import work from './studio/Workbench.module.css'
import wtStyles from './components/Worktree.module.css'
import { userStorageKey } from './services/sessionScope'
import { PromptPanel } from './components/PromptPanel'
import { ResultPanel } from './components/ResultPanel'
import { TaskRoll } from './components/TaskRoll'
import { useBeforeUnloadGuard } from './hooks/useBeforeUnloadGuard'
import { useImageGeneration } from './hooks/useImageGeneration'
import { usePersistentConfig } from './hooks/usePersistentConfig'
import { useWorktree } from './hooks/useWorktree'
import { getGalleryStorageSummary, type GalleryStorageSummary } from './services/galleryService'
import { buildRequestPreview } from './services/imageGenerationService'
import { formatBytes } from './utils/galleryDb'
import { resolveOriginalImageSrc, resolvePreviewImageSrc } from './utils/imageMedia'
import {
  buildAutoPreviousReference,
  composeOrderedDraftReferences,
  createGalleryDraftReference,
  getDraftReferenceLimitError,
  getReferenceImageLimits,
  isSupportedGalleryReferenceMime,
  readAutoUsePreviousPreference,
  reorderDraftReferences,
  writeAutoUsePreviousPreference,
  type DraftReferenceImage,
  type GalleryDraftReferenceImage,
  type UploadDraftReferenceImage,
} from './utils/referenceImages'
import { PROMPT_STORAGE_KEY } from './utils/storage'
import {
  isLiveWorktreeNode,
  isWorktreeInFlightHold,
  worktreeNodeToGenerationTask,
  type LiveWorktreeNode,
} from './utils/worktree'
import styles from './App.module.css'
import type { GenerationTask, ProviderType } from '@nanobanana/shared/types/generation'

const providerNameMap: Record<ProviderType, string> = {
  'openai-compatible': 'OpenAI Compatible',
  'gemini-compatible': 'Gemini Compatible',
}

interface SiteCacheSummary {
  localBytes: number
  gallery: GalleryStorageSummary | null
}

function App() {
  const {
    config,
    activeProvider,
    activeProfile,
    isHydrated,
    ready, hasCachedSelection, selectionLoaded, channels, channel, catalog, templates, quota, error: configError, saveStatus, selectChannel,
    setActiveProvider,
    updateProviderProfile,
    updateOpenAIParams,
    updateGeminiParams,
  } = usePersistentConfig()

  const {
    isGenerating,
    result,
    error,
    expectedImageCount,
    expectedAspectRatio,
    generateImage,
    clearResult,
    tasks,
    selectedTask,
    pendingSubmissions,
    isSubmitting,
    isRefreshing,
    hasDiscovered,
    canSubmit,
    connectionError,
    submissionError,
    deletingTaskId,
    deletionError,
    deletionNotice,
    deleteTask,
    retrySubmission,
    goneSubmissionNotice, dismissGoneSubmissionNotice, refreshTasks,
    refreshVersion,
    selectTask,
  } = useImageGeneration()
  useBeforeUnloadGuard(isSubmitting, '正在提交，尚未确认后端接收。离开后请恢复同一请求，不要重复创建任务。')

  const { worktree, refreshWorktree } = useWorktree(selectedTask?.treeId, tasks, refreshVersion)

  const [promptKey] = useState(() => userStorageKey(PROMPT_STORAGE_KEY))
  const [prompt, setPrompt] = useState(() => loadPromptFromStorage(promptKey))
  const [autoUsePrevious, setAutoUsePrevious] = useState(() => readAutoUsePreviousPreference())
  const [manualRefs, setManualRefs] = useState<DraftReferenceImage[]>([])
  const [autoRemovedAnchorKey, setAutoRemovedAnchorKey] = useState<string | null>(null)
  const [autoInsertIndex, setAutoInsertIndex] = useState(0)
  const [isReadingImages, setIsReadingImages] = useState(false)
  const [frameSelection, setFrameSelection] = useState<{ taskId: string; index: number } | null>(null)

  const activeFrameIndex =
    selectedTask && frameSelection?.taskId === selectedTask.id ? frameSelection.index : 0

  const autoCandidate = useMemo(
    () =>
      buildAutoPreviousReference({
        task: isSubmitting ? null : selectedTask,
        frameIndex: activeFrameIndex,
        worktree,
      }),
    [activeFrameIndex, isSubmitting, selectedTask, worktree],
  )

  const { orderedRefs, wasAutoManuallyRemoved, isAutoAttached, effectiveAutoIndex } = useMemo(
    () =>
      composeOrderedDraftReferences({
        manualRefs,
        autoUsePrevious,
        autoCandidate,
        autoRemovedAnchorKey,
        autoInsertIndex,
      }),
    [autoCandidate, autoInsertIndex, autoRemovedAnchorKey, autoUsePrevious, manualRefs],
  )

  const referenceLimits = getReferenceImageLimits(activeProvider, activeProfile.model)
  const referenceImageError = useMemo(() => {
    const baseError = getDraftReferenceLimitError(orderedRefs, referenceLimits)
    if (baseError) return baseError
    const primaryGalleryRef = orderedRefs.find(
      (item): item is GalleryDraftReferenceImage => item.kind === 'gallery',
    )
    if (
      primaryGalleryRef &&
      worktree &&
      worktree.treeId === primaryGalleryRef.treeId &&
      isWorktreeInFlightHold(worktree)
    ) {
      return '该工作树已过原定有效期，在途续期保护期间不可基于其发起新的派生；请等待当前子任务完成或移除该参考图。'
    }
    return null
  }, [orderedRefs, referenceLimits, worktree])

  const [cacheSummary, setCacheSummary] = useState<SiteCacheSummary>({ localBytes: 0, gallery: null })
  const completedTaskVersion = tasks.filter((task) => task.status === 'succeeded').map((task) => task.id).join(',')

  const promptLength = prompt.trim().length
  const canGenerate =
    selectionLoaded && canSubmit &&
    isHydrated && ready && (channel?.scope !== 'shared' || Boolean(quota?.configured && (quota.unlimited || (quota.remaining ?? 0) > 0))) &&
    !isSubmitting &&
    !isReadingImages &&
    !referenceImageError &&
    promptLength > 0 &&
    promptLength <= 4000

  const notify = useNotify()

  useEffect(() => {
    savePromptToStorage(promptKey, prompt)
  }, [prompt, promptKey])

  useEffect(() => {
    const controller = new AbortController()
    const timeoutId = window.setTimeout(() => {
      void getGalleryStorageSummary(controller.signal).then((gallery) => {
        if (!controller.signal.aborted) setCacheSummary({ localBytes: new TextEncoder().encode(prompt).length, gallery })
      })
    }, 240)
    return () => { window.clearTimeout(timeoutId); controller.abort() }
  }, [config, prompt, completedTaskVersion, connectionError])

  const requestPreview = useMemo(() => {
    try {
      return buildRequestPreview(config, orderedRefs)
    } catch {
      return null
    }
  }, [config, orderedRefs])

  function handleGenerate() {
    if (!canGenerate) return
    setAutoRemovedAnchorKey(null)
    setAutoInsertIndex(0)
    void generateImage(prompt, config, orderedRefs)
  }

  function handleUseIdea(idea: string) {
    setPrompt(idea)
    document.getElementById('image-prompt')?.focus()
  }

  function handleToggleAutoUsePrevious(next: boolean) {
    setAutoUsePrevious(next)
    writeAutoUsePreviousPreference(next)
    if (next) {
      setAutoRemovedAnchorKey(null)
      setAutoInsertIndex(0)
    }
    notify({
      tone: 'info',
      message: next
        ? '已开启「默认选用上一次生成的图片」：自动锚定右侧画布当前帧。'
        : '已关闭默认延续：仅使用手动添加的参考图或纯文生图。',
    })
  }

  function handleAddUploads(uploads: UploadDraftReferenceImage[]) {
    setManualRefs((prev) => [...prev, ...uploads])
  }

  function handleAddGalleryRefs(refs: GalleryDraftReferenceImage[]) {
    setManualRefs((prev) => {
      const existing = new Set(
        prev.filter((item): item is GalleryDraftReferenceImage => item.kind === 'gallery').map((item) => item.galleryImageId),
      )
      const unique = refs.filter((ref) => !existing.has(ref.galleryImageId))
      return [...prev, ...unique]
    })
    notify({
      tone: 'success',
      message: `已从图库添加 ${refs.length} 张参考图，按顺序首张站内图将作为主分支父节点。`,
    })
  }

  function handleRemoveRef(item: DraftReferenceImage) {
    if (item.kind === 'gallery' && item.isAutoPrevious && autoCandidate) {
      setAutoRemovedAnchorKey(autoCandidate.anchorKey)
      notify({
        tone: 'info',
        message: '已手动移除自动带入的上一张图；本次将按当前列表提交，生成后自动接续。',
      })
      return
    }
    setManualRefs((prev) => prev.filter((ref) => ref.key !== item.key))
  }

  function handleMoveRef(index: number, delta: -1 | 1) {
    const result = reorderDraftReferences({
      manualRefs,
      isAutoAttached,
      effectiveAutoIndex,
      index,
      delta,
    })
    setManualRefs(result.manualRefs)
    setAutoInsertIndex(result.autoInsertIndex)
  }

  function handleSelectTaskNonDestructive(taskId: string) {
    selectTask(taskId)
    setFrameSelection({ taskId, index: 0 })
  }

  function handleSelectWorktreeNode(nodeId: string) {
    const existing = tasks.find((task) => task.id === nodeId)
    if (existing) {
      selectTask(nodeId)
      setFrameSelection({ taskId: nodeId, index: 0 })
      return
    }
    if (worktree) {
      const node = worktree.nodes.find((item) => item.nodeId === nodeId)
      if (node && isLiveWorktreeNode(node)) {
        selectTask(nodeId, worktreeNodeToGenerationTask(worktree, node))
        setFrameSelection({ taskId: nodeId, index: 0 })
      }
    }
  }

  function handleBranchFromWorktreeNode(node: LiveWorktreeNode) {
    if (node.status !== 'succeeded' || node.images.length === 0) return
    const firstImg = node.images[0]
    if (!firstImg.id || !isSupportedGalleryReferenceMime(firstImg.mimeType)) {
      notify({ tone: 'warning', message: '该节点首图暂不支持作为分支参考图。' })
      return
    }
    if (worktree && isWorktreeInFlightHold(worktree)) {
      notify({ tone: 'warning', message: '在途续期保护期间禁止发起新的额外派生。' })
      return
    }

    handleSelectWorktreeNode(node.nodeId)
    setAutoRemovedAnchorKey(null)
    if (autoUsePrevious) {
      setAutoInsertIndex(0)
    } else {
      const originalUrl = resolveOriginalImageSrc(firstImg)
      const previewUrl = resolvePreviewImageSrc(firstImg) ?? originalUrl
      if (!originalUrl || !previewUrl) return
      const refItem = createGalleryDraftReference({
        galleryImageId: firstImg.id,
        taskId: node.nodeId,
        treeId: worktree?.treeId ?? selectedTask?.treeId ?? node.nodeId,
        name: `FRAME 01 · ${node.prompt.trim().slice(0, 22) || node.model}`,
        mimeType: firstImg.mimeType,
        bytes: typeof firstImg.bytes === 'number' && firstImg.bytes > 0 ? firstImg.bytes : 1,
        previewUrl,
        originalUrl,
        width: firstImg.width ?? null,
        height: firstImg.height ?? null,
        frameIndex: 0,
      })
      setManualRefs((prev) => [
        refItem,
        ...prev.filter(
          (item) => !(item.kind === 'gallery' && item.galleryImageId === firstImg.id),
        ),
      ])
    }
    notify({
      tone: 'success',
      message: '已将该节点设为左侧主分支父节点，直接编辑提示词即可继续派生。',
    })
  }

  function handleReuseTaskParams(task: GenerationTask) {
    setPrompt(task.prompt)
    let matchedModel = false

    if (task.provider === activeProvider) {
      if (
        channel &&
        (channel.scope === 'private' || channel.enabledModels.includes(task.model)) &&
        task.model &&
        task.model !== activeProfile.model
      ) {
        updateProviderProfile(activeProvider, { model: task.model })
        matchedModel = true
      }
      if (task.provider === 'openai-compatible') {
        const patch: { size?: string; n?: number } = {}
        if (task.requestedSize) patch.size = task.requestedSize
        if (task.expectedImageCount >= 1 && task.expectedImageCount <= 10) {
          patch.n = task.expectedImageCount
        }
        if (Object.keys(patch).length > 0) updateOpenAIParams(patch)
      } else if (task.expectedAspectRatio) {
        updateGeminiParams({ aspectRatio: task.expectedAspectRatio })
      }
    } else {
      const targetChannel = channels.find(
        (item) =>
          item.enabled &&
          item.hasApiKey &&
          item.provider === task.provider &&
          (item.scope === 'private' || item.enabledModels.includes(task.model)),
      )
      if (targetChannel) {
        selectChannel(targetChannel.id)
      }
    }

    notify({
      tone: 'success',
      message: matchedModel
        ? '已复用该节点的提示词、模型与参数到左侧控制栏。'
        : '已复用该节点的提示词与可用参数到左侧控制栏。',
    })
  }

  function handleDeleteTask(task: GenerationTask) {
    if (deletingTaskId || isSubmitting || task.status === 'queued' || task.status === 'running') return
    const count = task.result?.images.length ?? 0
    if (window.confirm(`确认删除这条任务历史${count ? `及关联的 ${count} 张图片` : ''}吗？\n该任务在图库中保存的全部生成图片会一并删除，此操作无法撤销。`)) {
      void deleteTask(task.id).then(() => refreshWorktree())
    }
  }

  function applyTemplate(template: Template) {
    if (!isHydrated || template.provider !== activeProvider) return
    if (activeProvider === 'openai-compatible') updateOpenAIParams(template.params)
    else updateGeminiParams(template.params)
    notify({ tone: 'success', message: `已套用「${template.name}」，渠道与模型保持不变。` })
  }

  const availableTemplates = isHydrated && !isSubmitting ? templates.filter((i) => i.provider === activeProvider) : []
  const initialLoad = !hasCachedSelection && !selectionLoaded && !channels.length && !configError
  const blocker = !ready ? '请先选择可用渠道和模型' : !isHydrated ? '正在加载最近参数…'
    : channel?.scope === 'shared' && !quota?.configured ? '共享额度尚未配置或加载' : channel?.scope === 'shared' && !quota?.unlimited && !quota?.remaining ? '今日共享额度已用完'
    : isReadingImages ? '正在读取参考图…' : referenceImageError ? '请先调整参考图' : pendingSubmissions.length ? '存在待确认提交，请先恢复'
    : connectionError ? '连接中断，请重连' : !hasDiscovered ? '正在恢复后端任务…' : isSubmitting ? '等待后端确认接收' : deletingTaskId ? '正在删除任务…'
    : !promptLength ? '输入画面描述后即可生成' : promptLength > 4000 ? '提示词超出 4,000 字上限' : ''
  const selectionHint = config.channelId && !channel ? '原渠道已不可用，请重新选择。'
    : channel && !channel.enabled ? '所选渠道已停用，请重新选择。'
    : channel?.scope === 'shared' && activeProfile.model && !channel.enabledModels.includes(activeProfile.model) ? '原模型已停用，请选择管理员启用的模型。'
    : '请在上方选择已启用的渠道与模型。'
  const count = activeProvider === 'openai-compatible' ? config.profiles[activeProvider].params.n : 1
  const hasGalleryRef = orderedRefs.some((ref) => ref.kind === 'gallery')

  return <main id="main" aria-label="创作工作台">
    <div className={`${work.proLayout} ${wtStyles.proLayoutPhase2}`}>
      <aside className={work.proRail} aria-label="创作设置">
        <div className={`${work.proRailScroll} ${wtStyles.proRailScrollCompact}`}>
          {initialLoad ? <div className={work.paramStack}><SkeletonBlock variant="text" width="35%" /><SkeletonBlock variant="field" /><SkeletonBlock variant="field" /></div> : <ChannelModelBar explicitSelection channels={channels} channelId={config.channelId ?? ''}
            provider={activeProvider} model={activeProfile.model} catalog={catalog} catalogLoading={Boolean(channel && !catalog && !configError)}
            templates={availableTemplates} quota={quota} onChannelChange={selectChannel} onProviderChange={setActiveProvider}
            onModelChange={(model) => updateProviderProfile(activeProvider, { model })} onApplyTemplate={applyTemplate} />}
          {configError && <p role="alert" className={work.recoveryAlert}>{configError}</p>}
          {!initialLoad && !ready && <p className={work.blockerAlert}><Icon name="settings" size={16} />{selectionHint}</p>}
          {catalog?.error && <p className={work.blockerAlert}>目录刷新失败，保留上次目录：{catalog.error}</p>}
          {catalog?.stale && <p className={work.fieldMeta}>目录缓存已过期，可由渠道管理者刷新。</p>}
          {goneSubmissionNotice && <div role="status" className={work.recoveryAlert}><strong>原任务已过期或已删除</strong><p>{goneSubmissionNotice}</p><div className={work.recoveryActions}><RippleButton type="button" className={work.recoveryBtnPrimary} onClick={dismissGoneSubmissionNotice}>知道了</RippleButton></div></div>}
          {connectionError && <div className={work.recoveryAlert} role="alert"><p>{connectionError} · 正在重连</p><RippleButton className={work.recoveryBtnTonal} disabled={isRefreshing} onClick={refreshTasks}>刷新状态</RippleButton></div>}
          {submissionError && <p className={work.recoveryAlert} role="alert">提交提示：{submissionError.message}</p>}
          {pendingSubmissions.length > 0 && <div className={work.recoveryAlert} role="alert"><strong>有待确认的提交</strong><p>保留原提示词和参数，按原顺序恢复参考图；恢复只会使用原请求 ID。</p>
            {pendingSubmissions.map((i) => <div className={work.recoveryActions} key={i.id}><code>{i.id}</code><RippleButton className={work.recoveryBtnPrimary} disabled={isSubmitting || isReadingImages || Boolean(deletingTaskId)} onClick={() => void retrySubmission(i, prompt, config, orderedRefs)}>恢复 / 重试同一请求</RippleButton></div>)}
          </div>}
          <PromptPanel
            provider={activeProvider}
            prompt={prompt}
            isSubmitting={isSubmitting}
            canGenerate={canGenerate}
            onPromptChange={setPrompt}
            onGenerate={handleGenerate}
            orderedRefs={orderedRefs}
            referenceLimits={referenceLimits}
            referenceImageError={referenceImageError}
            autoUsePrevious={autoUsePrevious}
            wasAutoManuallyRemoved={wasAutoManuallyRemoved}
            onToggleAutoUsePrevious={handleToggleAutoUsePrevious}
            onRestoreAutoPrevious={() => setAutoRemovedAnchorKey(null)}
            onAddUploads={handleAddUploads}
            onAddGalleryRefs={handleAddGalleryRefs}
            onRemoveRef={handleRemoveRef}
            onMoveRef={handleMoveRef}
            onReadingImagesChange={setIsReadingImages}
          />
          <GenerationParamsPanel config={config} activeProvider={activeProvider} isHydrated={!initialLoad} busy={!isHydrated} hasReferenceImages={orderedRefs.length > 0}
            onOpenAIParamsChange={updateOpenAIParams} onGeminiParamsChange={updateGeminiParams} />
          {saveStatus && <span className={work.fieldMeta} role="status">{saveStatus}</span>}
        </div>
        <footer className={work.proRailFooter}>
          <div className={work.readinessLine}>
            <span className={blocker ? work.readinessErr : work.readinessOk}>
              {blocker ||
                (hasGalleryRef
                  ? '就绪 · 将派生分支并续期整树'
                  : channel?.scope === 'shared'
                    ? '就绪 · 开启新树（消耗 1 次共享额度）'
                    : '就绪 · 开启新树（使用私有渠道）')}
            </span>
            <span className={work.shortcutHint}>Ctrl / ⌘ ↵</span>
          </div>
          <M3SplitGenerateButton label={isSubmitting ? '正在提交…' : `生成图像 (${count})`} busy={isSubmitting} disabled={!canGenerate} templates={availableTemplates} onGenerate={handleGenerate} onApplyTemplate={applyTemplate} />
        </footer>
      </aside>
      <section className={work.proStage} aria-label="结果画布">
        <div className={wtStyles.stageCardMaximized}>
          <ResultPanel
            onImageLoadError={() => {
              refreshTasks()
              refreshWorktree()
            }}
            loading={!hasDiscovered && !connectionError}
            isGenerating={isGenerating}
            isSubmitting={isSubmitting}
            task={selectedTask}
            worktree={worktree}
            activeFrameIndex={activeFrameIndex}
            onActiveFrameIndexChange={(index) => {
              if (selectedTask) setFrameSelection({ taskId: selectedTask.id, index })
            }}
            model={(isSubmitting ? activeProfile.model : selectedTask?.model) || activeProfile.model}
            result={result}
            error={error}
            expectedImageCount={expectedImageCount}
            expectedAspectRatio={expectedAspectRatio}
            onUseIdea={handleUseIdea}
            onReuseTaskParams={handleReuseTaskParams}
            onSelectWorktreeNode={handleSelectWorktreeNode}
            onBranchFromWorktreeNode={handleBranchFromWorktreeNode}
            onClearResult={() => {
              clearResult()
              setFrameSelection(null)
              notify({ message: '已清空画布，可从任务胶卷重新查看。' })
            }}
          />
          <TaskRoll
            tasks={tasks}
            selectedTask={selectedTask}
            activeWorktree={worktree}
            loading={!hasDiscovered && !connectionError}
            isSubmitting={isSubmitting}
            isRefreshing={isRefreshing}
            deletingTaskId={deletingTaskId}
            deletionError={deletionError}
            deletionNotice={deletionNotice}
            onSelectTask={handleSelectTaskNonDestructive}
            onDeleteTask={handleDeleteTask}
            onRefresh={() => {
              refreshTasks()
              refreshWorktree()
            }}
          />
        </div>
      </section>
    </div>
    <footer className={styles.footer}><ConnectionSettingsPanel requestPreview={requestPreview} />
      <span>本机提示词 {formatBytes(cacheSummary.localBytes)} · 云端图库 {cacheSummary.gallery?.server ? `${formatBytes(cacheSummary.gallery.server.totalBytes)} / ${cacheSummary.gallery.server.imageCount} 张` : '暂不可用'} · {providerNameMap[activeProvider]}</span>
    </footer>
  </main>
}

function loadPromptFromStorage(key: string): string {
  try {
    return localStorage.getItem(key) ?? ''
  } catch {
    return ''
  }
}

function savePromptToStorage(key: string, value: string): void {
  try {
    localStorage.setItem(key, value)
  } catch {
    // Ignore storage failures so prompt editing remains non-blocking.
  }
}

export default App
