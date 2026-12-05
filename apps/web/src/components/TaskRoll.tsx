import { useEffect } from 'react'
import type {
  GenerationTask,
  GenerationTaskStatus,
  WorktreeResponse,
} from '@nanobanana/shared/types/generation'
import { RippleButton } from '../studio/Ripple'
import { ShimmerImage, SkeletonBlock } from '../studio/Skeleton'
import { useNotify } from '../studio/useNotify'
import { isAnimatedImageMime, resolvePreviewImageSrc } from '../utils/imageMedia'
import { getImageRetentionSummary } from '../utils/retentionFormat'
import { isWorktreeInFlightHold } from '../utils/worktree'
import { Icon } from './Icon'
import styles from '../studio/Workbench.module.css'
import wtStyles from './Worktree.module.css'

const statusNames: Record<GenerationTaskStatus, string> = {
  queued: '排队中',
  running: '生成中',
  succeeded: '已完成',
  failed: '失败',
}

interface TaskRollProps {
  tasks: GenerationTask[]
  selectedTask: GenerationTask | null
  activeWorktree?: WorktreeResponse | null
  isSubmitting: boolean
  isRefreshing: boolean
  loading: boolean
  deletingTaskId: string | null
  deletionError: string | null
  deletionNotice: string | null
  onSelectTask: (id: string) => void
  onDeleteTask: (task: GenerationTask) => void
  onRefresh: () => void
}

export function TaskRoll({
  tasks,
  selectedTask,
  activeWorktree = null,
  isSubmitting,
  isRefreshing,
  loading,
  deletingTaskId,
  deletionError,
  deletionNotice,
  onSelectTask,
  onDeleteTask,
  onRefresh,
}: TaskRollProps) {
  const notify = useNotify()
  useEffect(() => {
    if (deletionNotice) notify({ tone: 'success', message: deletionNotice })
  }, [deletionNotice, notify])

  return (
    <section
      className={`${styles.filmstripDock} ${wtStyles.filmstripDockCompact}`}
      aria-label="任务胶卷"
    >
      <div className={styles.filmstripHead}>
        <strong>任务胶卷</strong>
        <span className={styles.filmstripCount}>
          {tasks.length} 条记录 · 点击切换画布（不覆盖左侧提示词）
        </span>
        <RippleButton
          className={styles.stageTextBtn}
          type="button"
          onClick={onRefresh}
          disabled={isRefreshing}
        >
          <Icon name="loader" size={14} className={isRefreshing ? styles.spin : ''} />
          刷新
        </RippleButton>
      </div>
      {deletionError && (
        <p className={styles.recoveryAlert} role="alert">
          {deletionError}
        </p>
      )}
      {loading ? (
        <div
          className={`${styles.filmstripRow} ${wtStyles.filmstripRowHorizontal}`}
          data-no-swipe="true"
        >
          {[0, 1, 2].map((i) => (
            <SkeletonBlock key={i} variant="media" width="100%" height={60} staggerIndex={i} />
          ))}
        </div>
      ) : !tasks.length ? (
        <p className={styles.fieldMeta}>还没有生成任务。</p>
      ) : (
        <div
          className={`${styles.filmstripRow} ${wtStyles.filmstripRowHorizontal}`}
          data-no-swipe="true"
          role="group"
          aria-label="最近生成任务"
        >
          {tasks.map((task) => {
            const image = task.result?.images.find((i) => i.thumbnailUrl || i.url || i.base64Data)
            const matchedTree =
              activeWorktree && task.treeId && activeWorktree.treeId === task.treeId
                ? activeWorktree
                : null
            const liveTreeNodeCount = matchedTree
              ? matchedTree.nodes.length
              : task.treeNodeCount ?? 0
            const treeInHold = matchedTree ? isWorktreeInFlightHold(matchedTree) : false
            const taskRetention =
              task.status === 'succeeded' &&
              image &&
              getImageRetentionSummary(
                matchedTree?.retentionDays ?? image.retentionDays,
                matchedTree?.expiresAt ?? image.expiresAt,
              )
            const thumb = image ? resolvePreviewImageSrc(image) : null
            const isGifTask = isAnimatedImageMime(image?.mimeType)
            const inputKind = task.referenceImageCount ? `${task.referenceImageCount} 张参考图` : '文生图'
            const active = task.status === 'running' || task.status === 'queued'
            const selected = task.id === selectedTask?.id

            return (
              <div key={task.id} className={styles.filmEntry}>
                <RippleButton
                  type="button"
                  className={`${styles.filmCard} ${selected ? styles.filmCardSelected : ''}`}
                  aria-pressed={selected}
                  disabled={isSubmitting}
                  title={`${new Date(task.createdAt).toLocaleString()} · ${task.model} · ${inputKind} · ${task.id}\n${task.prompt}`}
                  onClick={() => {
                    onSelectTask(task.id)
                    if (task.status === 'failed') {
                      notify({
                        tone: 'warning',
                        message: `${statusNames[task.status]} · ${task.model} · ${task.error?.message ?? '任务执行失败'}（失败任务不进入工作树）`,
                      })
                    }
                  }}
                >
                  <span className={`${styles.filmThumb} ${styles.filmThumbRelative}`}>
                    {thumb ? (
                      <>
                        <ShimmerImage src={thumb} alt="" aspectRatio="1 / 1" iconSize={14} />
                        {isGifTask ? (
                          <span className={styles.filmThumbGifTag} aria-hidden="true">
                            GIF
                          </span>
                        ) : null}
                      </>
                    ) : (
                      <Icon
                        name={active ? 'loader' : task.status === 'failed' ? 'alert-circle' : 'image'}
                        size={16}
                        className={active ? styles.spin : ''}
                      />
                    )}
                  </span>
                  <span className={styles.filmMeta}>
                    <span className={styles.filmMetaHeader}>
                      <strong data-status={task.status}>{statusNames[task.status]}</strong>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                        {liveTreeNodeCount >= 2 && task.status !== 'failed' ? (
                          <span
                            className={wtStyles.filmBranchBadge}
                            title={`所属工作树含 ${liveTreeNodeCount} 个节点`}
                          >
                            <Icon name="branch" size={10} />
                            <span>{liveTreeNodeCount}</span>
                          </span>
                        ) : null}
                        {taskRetention && (
                          <span
                            className={`${styles.filmRetentionTag} ${
                              taskRetention.tone === 'urgent' || treeInHold
                                ? styles.filmRetentionUrgent
                                : ''
                            }`}
                            title={taskRetention.detailLabel}
                          >
                            {treeInHold
                              ? '保护中'
                              : taskRetention.isPermanent
                                ? '永久'
                                : (matchedTree?.retentionDays ?? image?.retentionDays)
                                  ? `${matchedTree?.retentionDays ?? image?.retentionDays}天`
                                  : '限时'}
                          </span>
                        )}
                      </span>
                    </span>
                    <span>{task.prompt}</span>
                  </span>
                </RippleButton>
                <RippleButton
                  type="button"
                  className={styles.filmDelete}
                  aria-label={`删除任务及关联图片：${task.prompt.slice(0, 60)}`}
                  title="删除任务及同组全部图片"
                  disabled={active || isSubmitting || Boolean(deletingTaskId)}
                  onClick={() => onDeleteTask(task)}
                >
                  <Icon name="trash" size={12} />
                </RippleButton>
              </div>
            )
          })}
        </div>
      )}
    </section>
  )
}
