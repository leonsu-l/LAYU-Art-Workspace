import { useEffect, useMemo, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import type { WorktreeResponse } from '@nanobanana/shared/types/generation'
import { LabIcon } from '../studio/LabIcon'
import { RippleButton } from '../studio/Ripple'
import { resolvePreviewImageSrc } from '../utils/imageMedia'
import {
  flattenWorktreeNodes,
  getWorktreeRetentionBadge,
  type WorktreeRetentionBadge,
} from '../utils/worktree'
import { Icon } from './Icon'
import styles from './Worktree.module.css'
import wbStyles from '../studio/Workbench.module.css'

function retentionToneClass(tone: WorktreeRetentionBadge['tone']): string {
  switch (tone) {
    case 'permanent':
      return styles.treeRetentionPermanent
    case 'urgent':
      return styles.treeRetentionUrgent
    case 'hold':
      return styles.treeRetentionHold
    default:
      return styles.treeRetentionTimed
  }
}

interface TreeNodeListProps {
  tree: WorktreeResponse
  activeNodeId: string
  onSelectNode: (nodeId: string) => void
  onZoomNode: (nodeId: string) => void
}

function TreeNodeList({ tree, activeNodeId, onSelectNode, onZoomNode }: TreeNodeListProps) {
  const flattened = useMemo(() => flattenWorktreeNodes(tree.nodes), [tree.nodes])

  return (
    <>
      {flattened.map(({ node, depth, edgeLabel }) => {
        const visualDepth = Math.min(depth, 4)

        if (node.status === 'deleted') {
          return (
            <div
              key={node.nodeId}
              className={styles.railNodeRow}
              style={{ '--depth': visualDepth } as CSSProperties}
            >
              {visualDepth > 0 ? <span className={styles.railBranchConnector} aria-hidden="true" /> : null}
              <div
                className={styles.railNodeDeleted}
                aria-label="已删除节点（占位维持分支连通）"
              >
                <Icon name="ghost" size={13} />
                <span>已删除节点</span>
              </div>
            </div>
          )
        }

        const isActive = node.nodeId === activeNodeId

        if (node.status === 'queued' || node.status === 'running') {
          return (
            <div
              key={node.nodeId}
              className={styles.railNodeRow}
              style={{ '--depth': visualDepth } as CSSProperties}
            >
              {visualDepth > 0 ? <span className={styles.railBranchConnector} aria-hidden="true" /> : null}
              <RippleButton
                type="button"
                aria-pressed={isActive}
                className={`${styles.railNodeDeveloping} ${isActive ? styles.railNodeCardActive : ''}`}
                onClick={() => onSelectNode(node.nodeId)}
              >
                <span className={styles.railDevelopingThumb}>
                  <Icon
                    name={node.status === 'running' ? 'loader' : 'sparkles'}
                    size={15}
                    className={node.status === 'running' ? wbStyles.spin : ''}
                  />
                </span>
                <span className={styles.railNodeBody}>
                  <span className={styles.railNodeEdge}>
                    {node.status === 'running' ? '显影中…' : '排队中'} · {edgeLabel}
                  </span>
                  <span className={styles.railNodePrompt}>{node.prompt}</span>
                </span>
              </RippleButton>
            </div>
          )
        }

        const firstImg = node.images[0]
        const thumbSrc = firstImg ? resolvePreviewImageSrc(firstImg) : null

        return (
          <div
            key={node.nodeId}
            className={styles.railNodeRow}
            style={{ '--depth': visualDepth } as CSSProperties}
          >
            {visualDepth > 0 ? <span className={styles.railBranchConnector} aria-hidden="true" /> : null}
            <RippleButton
              type="button"
              aria-pressed={isActive}
              className={`${styles.railNodeCard} ${isActive ? styles.railNodeCardActive : ''}`}
              onClick={() => onSelectNode(node.nodeId)}
            >
              <span className={styles.railNodeThumbWrap}>
                {thumbSrc ? (
                  <img src={thumbSrc} alt="" loading="lazy" decoding="async" />
                ) : (
                  <Icon name="image" size={14} />
                )}
                {node.images.length > 1 ? (
                  <span className={styles.railMultiBadge}>×{node.images.length}</span>
                ) : null}
              </span>
              <span className={styles.railNodeBody}>
                <span className={styles.railNodeEdge}>{edgeLabel}</span>
                <span className={styles.railNodePrompt}>{node.prompt}</span>
                {node.extraReferenceImageIds.length > 0 ? (
                  <span className={styles.railNodeTags}>
                    <span className={styles.railMiniTag}>
                      +{node.extraReferenceImageIds.length} 附加引用
                    </span>
                  </span>
                ) : null}
              </span>
            </RippleButton>
            {node.images.length > 0 ? (
              <RippleButton
                type="button"
                rippleTone="light"
                className={styles.railQuickZoomBtn}
                aria-label="放大查看该节点原图"
                title="查看大图 (原图)"
                onClick={(e) => {
                  e.stopPropagation()
                  onZoomNode(node.nodeId)
                }}
              >
                <Icon name="eye" size={12} />
              </RippleButton>
            ) : null}
          </div>
        )
      })}
    </>
  )
}

interface WorktreeRailProps {
  tree: WorktreeResponse
  activeNodeId: string
  expanded: boolean
  onToggleExpanded: () => void
  onOpenGlobalGraph: () => void
  onSelectNode: (nodeId: string) => void
  onZoomNode: (nodeId: string) => void
}

export function WorktreeRail({
  tree,
  activeNodeId,
  expanded,
  onToggleExpanded,
  onOpenGlobalGraph,
  onSelectNode,
  onZoomNode,
}: WorktreeRailProps) {
  const retention = getWorktreeRetentionBadge(tree)
  const liveCount = tree.nodes.filter((n) => n.status !== 'deleted').length
  const deletedCount = tree.nodes.length - liveCount

  if (!expanded) {
    return (
      <aside className={styles.branchRailCollapsed} aria-label="工作树分支轨（已收起）">
        <RippleButton
          type="button"
          className={styles.railCollapseTrigger}
          aria-expanded={false}
          title={
            tree.nodes.length <= 1
              ? '孤立单节点已自动收起，点击展开分支轨'
              : `展开分支工作树（共 ${tree.nodes.length} 节点）`
          }
          onClick={onToggleExpanded}
        >
          <Icon name="panel-open" size={15} />
          <span className={styles.railCountPill}>{tree.nodes.length}</span>
          <span className={styles.railVerticalLabel}>分支树</span>
        </RippleButton>
      </aside>
    )
  }

  return (
    <aside className={styles.branchRailExpanded} aria-label="工作树分支轨">
      <div className={styles.railHeader}>
        <div className={styles.railHeaderTop}>
          <span className={styles.railTitleWrap}>
            <Icon name="branch" size={14} />
            <span>分支工作树</span>
          </span>
          <div className={styles.railHeaderBtns}>
            <RippleButton
              type="button"
              className={styles.railIconBtn}
              title="一键展开全局工作树视图"
              onClick={onOpenGlobalGraph}
            >
              <Icon name="maximize" size={12} />
              <span>全局展开</span>
            </RippleButton>
            <RippleButton
              type="button"
              className={styles.railIconBtn}
              aria-label="收起分支轨"
              title="收起分支轨"
              onClick={onToggleExpanded}
            >
              <Icon name="panel-close" size={13} />
            </RippleButton>
          </div>
        </div>

        <div className={styles.railSummaryRow}>
          <span
            className={`${styles.treeRetentionPill} ${retentionToneClass(retention.tone)}`}
            title={retention.detailLabel}
          >
            {retention.tone === 'hold' ? (
              <Icon name="shield-clock" size={11} />
            ) : (
              <LabIcon name="clock" size={11} />
            )}
            <span>{retention.shortLabel}</span>
          </span>
          <span className={styles.railCountSub}>
            {liveCount} 存活{deletedCount > 0 ? ` · ${deletedCount} 已删` : ''}
          </span>
        </div>
      </div>

      <div className={styles.railTreeScroll}>
        <TreeNodeList
          tree={tree}
          activeNodeId={activeNodeId}
          onSelectNode={onSelectNode}
          onZoomNode={onZoomNode}
        />
      </div>
    </aside>
  )
}

interface WorktreeMobileSheetProps {
  open: boolean
  overlayId?: string
  tree: WorktreeResponse
  activeNodeId: string
  onClose: () => void
  onOpenGlobalGraph: () => void
  onSelectNode: (nodeId: string) => void
  onZoomNode: (nodeId: string) => void
}

export function WorktreeMobileSheet({
  open,
  overlayId = 'studio-overlay-root',
  tree,
  activeNodeId,
  onClose,
  onOpenGlobalGraph,
  onSelectNode,
  onZoomNode,
}: WorktreeMobileSheetProps) {
  useEffect(() => {
    if (!open) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        onClose()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, onClose])

  if (!open || typeof document === 'undefined') return null

  const retention = getWorktreeRetentionBadge(tree)
  const liveCount = tree.nodes.filter((n) => n.status !== 'deleted').length
  const deletedCount = tree.nodes.length - liveCount
  const overlayRoot = document.getElementById(overlayId) ?? document.body

  return createPortal(
    <div
      className={`${styles.sheetScrim} ${styles.sheetScrimMobile}`}
      role="dialog"
      aria-modal="true"
      aria-label="移动端工作树分支预览"
      data-no-swipe="true"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div className={styles.pickerDialog}>
        <header className={styles.pickerHeader}>
          <div className={styles.pickerTitleBlock}>
            <h2>分支工作树 ({tree.nodes.length})</h2>
            <span>
              {liveCount} 存活{deletedCount > 0 ? ` · ${deletedCount} 已删占位` : ''} · 单击切换主画布，不覆盖提示词
            </span>
          </div>
          <RippleButton
            type="button"
            className={styles.pickerCloseBtn}
            aria-label="关闭工作树抽屉"
            onClick={onClose}
          >
            <Icon name="close" size={16} />
          </RippleButton>
        </header>

        <div className={styles.pickerControls}>
          <span
            className={`${styles.treeRetentionPill} ${retentionToneClass(retention.tone)}`}
            title={retention.detailLabel}
          >
            {retention.tone === 'hold' ? (
              <Icon name="shield-clock" size={11} />
            ) : (
              <LabIcon name="clock" size={11} />
            )}
            <span>{retention.shortLabel}</span>
          </span>
          <RippleButton
            type="button"
            className={`${styles.stageActionPill} ${styles.stageActionPillPrimary}`}
            onClick={() => {
              onClose()
              onOpenGlobalGraph()
            }}
          >
            <Icon name="maximize" size={12} />
            <span>全局节点图</span>
          </RippleButton>
        </div>

        <div className={styles.mobileTreeSheetBody}>
          <TreeNodeList
            tree={tree}
            activeNodeId={activeNodeId}
            onSelectNode={(nodeId) => {
              onSelectNode(nodeId)
              onClose()
            }}
            onZoomNode={(nodeId) => {
              onClose()
              onZoomNode(nodeId)
            }}
          />
        </div>
      </div>
    </div>,
    overlayRoot,
  )
}
