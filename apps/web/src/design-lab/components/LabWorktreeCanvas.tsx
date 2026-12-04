import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import type { WorktreeNode } from '@nanobanana/shared/types/generation'
import { Icon } from '../../components/Icon'
import { LabIcon } from '../../studio/LabIcon'
import { RippleButton } from '../../studio/Ripple'
import type { LabWorktree } from '../mockData'
import { Phase2Icon } from './LabPhase2Icons'
import {
  getTreeRetentionBadge,
  isLiveNode,
  resolveParentEdgeLabel,
  type LiveWorktreeNode,
  type TreeRetentionBadge,
} from './LabPhase2Types'
import styles from './LabPhase2.module.css'
import wbStyles from '../../studio/Workbench.module.css'

interface PositionedNode {
  node: WorktreeNode
  x: number
  y: number
  width: number
  height: number
  depth: number
}

interface GraphEdge {
  id: string
  fromId: string
  toId: string
  x1: number
  y1: number
  x2: number
  y2: number
  label: string
  isDeletedLink: boolean
}

const NODE_W = 206
const NODE_H_LIVE = 176
const NODE_H_DEV = 104
const NODE_W_DEL = 176
const NODE_H_DEL = 52
const COL_GAP = 86
const ROW_UNIT = 196
const MIN_ZOOM = 0.35
const MAX_ZOOM = 2.2
const GRID_BASE_SPACING = 24

function computeTidyGraphLayout(nodes: WorktreeNode[]): {
  positioned: PositionedNode[]
  edges: GraphEdge[]
  boundsWidth: number
  boundsHeight: number
} {
  const byId = new Map(nodes.map((n) => [n.nodeId, n]))
  const childrenMap = new Map<string | null, WorktreeNode[]>()
  for (const node of nodes) {
    const parentKey = node.parentNodeId && byId.has(node.parentNodeId) ? node.parentNodeId : null
    const list = childrenMap.get(parentKey)
    if (list) list.push(node)
    else childrenMap.set(parentKey, [node])
  }

  const slotCountCache = new Map<string, number>()
  function getSubtreeSlots(nodeId: string, seen = new Set<string>()): number {
    if (seen.has(nodeId)) return 1
    seen.add(nodeId)
    const cached = slotCountCache.get(nodeId)
    if (cached !== undefined) return cached
    const children = childrenMap.get(nodeId) ?? []
    if (children.length === 0) {
      slotCountCache.set(nodeId, 1)
      return 1
    }
    const total = children.reduce((sum, child) => sum + getSubtreeSlots(child.nodeId, new Set(seen)), 0)
    slotCountCache.set(nodeId, Math.max(1, total))
    return Math.max(1, total)
  }

  const positioned: PositionedNode[] = []
  const posById = new Map<string, PositionedNode>()
  const visited = new Set<string>()

  function placeNode(node: WorktreeNode, depth: number, startSlot: number) {
    if (visited.has(node.nodeId)) return
    visited.add(node.nodeId)

    const slots = getSubtreeSlots(node.nodeId)
    const centerSlot = startSlot + (slots - 1) / 2
    const w = node.status === 'deleted' ? NODE_W_DEL : NODE_W
    const h =
      node.status === 'deleted'
        ? NODE_H_DEL
        : node.status === 'succeeded'
          ? NODE_H_LIVE
          : NODE_H_DEV

    const x = 40 + depth * (NODE_W + COL_GAP)
    const y = 36 + centerSlot * ROW_UNIT + (NODE_H_LIVE - h) / 2

    const item: PositionedNode = { node, x, y, width: w, height: h, depth }
    positioned.push(item)
    posById.set(node.nodeId, item)

    const children = childrenMap.get(node.nodeId) ?? []
    let cursor = startSlot
    for (const child of children) {
      const childSlots = getSubtreeSlots(child.nodeId)
      placeNode(child, depth + 1, cursor)
      cursor += childSlots
    }
  }

  let rootCursor = 0
  const roots = childrenMap.get(null) ?? []
  for (const root of roots) {
    const slots = getSubtreeSlots(root.nodeId)
    placeNode(root, 0, rootCursor)
    rootCursor += slots
  }

  for (const node of nodes) {
    if (!visited.has(node.nodeId)) {
      placeNode(node, 0, rootCursor)
      rootCursor += 1
    }
  }

  const edges: GraphEdge[] = []
  for (const item of positioned) {
    const parentId = item.node.parentNodeId
    if (!parentId) continue
    const parentPos = posById.get(parentId)
    if (!parentPos) continue
    edges.push({
      id: `${parentId}->${item.node.nodeId}`,
      fromId: parentId,
      toId: item.node.nodeId,
      x1: parentPos.x + parentPos.width,
      y1: parentPos.y + parentPos.height / 2,
      x2: item.x,
      y2: item.y + item.height / 2,
      label: resolveParentEdgeLabel(item.node, nodes),
      isDeletedLink: parentPos.node.status === 'deleted' || item.node.status === 'deleted',
    })
  }

  const maxX = positioned.reduce((acc, p) => Math.max(acc, p.x + p.width), 320) + 56
  const maxY = positioned.reduce((acc, p) => Math.max(acc, p.y + p.height), 260) + 96

  return { positioned, edges, boundsWidth: maxX, boundsHeight: maxY }
}

function retentionToneClass(tone: TreeRetentionBadge['tone']): string {
  switch (tone) {
    case 'permanent':
      return styles.treeRetentionPermanent
    case 'urgent':
      return styles.treeRetentionUrgent
    case 'hold':
      return styles.treeRetentionHold
    case 'renewed':
      return styles.treeRetentionRenewed
    default:
      return styles.treeRetentionTimed
  }
}

interface LabWorktreeCanvasProps {
  tree: LabWorktree
  activeNodeId: string
  nowMs: number
  onBackToCanvas: () => void
  onOpenNodeInCanvas: (nodeId: string) => void
  onZoomNode: (nodeId: string) => void
  onBranchFromNode: (node: LiveWorktreeNode) => void
}

export function LabWorktreeCanvas({
  tree,
  activeNodeId,
  nowMs,
  onBackToCanvas,
  onOpenNodeInCanvas,
  onZoomNode,
  onBranchFromNode,
}: LabWorktreeCanvasProps) {
  const viewportRef = useRef<HTMLDivElement | null>(null)
  const [selectedGraphNodeId, setSelectedGraphNodeId] = useState(activeNodeId)
  const [transform, setTransform] = useState({ x: 24, y: 16, scale: 0.86 })
  const [isPanning, setIsPanning] = useState(false)
  const panStateRef = useRef<{
    pointerId: number | null
    startX: number
    startY: number
    origX: number
    origY: number
  }>({ pointerId: null, startX: 0, startY: 0, origX: 0, origY: 0 })

  const layout = useMemo(() => computeTidyGraphLayout(tree.nodes), [tree.nodes])
  const retention = getTreeRetentionBadge(tree, nowMs)

  const selectedNode = useMemo(() => {
    const candidate = tree.nodes.find((n) => n.nodeId === selectedGraphNodeId)
    if (candidate && isLiveNode(candidate)) return candidate
    const fallback = tree.nodes.find((n) => n.nodeId === activeNodeId)
    if (fallback && isLiveNode(fallback)) return fallback
    return tree.nodes.find(isLiveNode) ?? null
  }, [activeNodeId, selectedGraphNodeId, tree.nodes])

  const fitView = useCallback(() => {
    const el = viewportRef.current
    if (!el) return
    const vw = el.clientWidth || 720
    const vh = Math.max(260, (el.clientHeight || 420) - 68)
    const scaleX = (vw - 32) / layout.boundsWidth
    const scaleY = (vh - 24) / layout.boundsHeight
    const nextScale = Math.max(MIN_ZOOM, Math.min(1.05, Math.min(scaleX, scaleY)))
    const nextX = Math.max(12, (vw - layout.boundsWidth * nextScale) / 2)
    const nextY = Math.max(10, (vh - layout.boundsHeight * nextScale) / 2)
    setTransform({ x: nextX, y: nextY, scale: nextScale })
  }, [layout.boundsHeight, layout.boundsWidth])

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => fitView())
    return () => window.cancelAnimationFrame(frame)
  }, [fitView, tree.treeId, tree.nodes.length])

  const zoomAtAnchor = useCallback((anchorX: number, anchorY: number, scaleFactor: number) => {
    setTransform((prev) => {
      const nextScale = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, prev.scale * scaleFactor))
      if (nextScale === prev.scale) return prev
      const worldX = (anchorX - prev.x) / prev.scale
      const worldY = (anchorY - prev.y) / prev.scale
      return {
        x: anchorX - worldX * nextScale,
        y: anchorY - worldY * nextScale,
        scale: nextScale,
      }
    })
  }, [])

  const zoomAtViewportCenter = useCallback(
    (scaleFactor: number) => {
      const el = viewportRef.current
      if (!el) return
      const rect = el.getBoundingClientRect()
      zoomAtAnchor(rect.width / 2, rect.height / 2, scaleFactor)
    },
    [zoomAtAnchor],
  )

  // Native non-passive wheel listener: blocks outer page scroll and performs CAD cursor-anchored zoom
  useEffect(() => {
    const el = viewportRef.current
    if (!el) return

    const onWheel = (event: WheelEvent) => {
      event.preventDefault()
      event.stopPropagation()

      const rect = el.getBoundingClientRect()
      const cx = event.clientX - rect.left
      const cy = event.clientY - rect.top

      const unitScale =
        event.deltaMode === WheelEvent.DOM_DELTA_LINE
          ? 16
          : event.deltaMode === WheelEvent.DOM_DELTA_PAGE
            ? 400
            : 1
      const pixelDeltaY = Math.max(-220, Math.min(220, event.deltaY * unitScale))
      if (pixelDeltaY === 0) return

      const scaleFactor = Math.exp(-pixelDeltaY * 0.0018)
      zoomAtAnchor(cx, cy, scaleFactor)
    }

    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [zoomAtAnchor])

  function handlePointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return
    const target = event.target as Element | null
    if (target?.closest('button, [data-graph-node="true"]')) return
    panStateRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      origX: transform.x,
      origY: transform.y,
    }
    setIsPanning(true)
    try {
      event.currentTarget.setPointerCapture(event.pointerId)
    } catch {
      // Ignore synthetic pointer environments
    }
  }

  function handlePointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    const pan = panStateRef.current
    if (pan.pointerId !== event.pointerId) return
    const dx = event.clientX - pan.startX
    const dy = event.clientY - pan.startY
    setTransform((prev) => ({ ...prev, x: pan.origX + dx, y: pan.origY + dy }))
  }

  function handlePointerUp(event: ReactPointerEvent<HTMLDivElement>) {
    if (panStateRef.current.pointerId !== event.pointerId) return
    panStateRef.current.pointerId = null
    setIsPanning(false)
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
      try {
        event.currentTarget.releasePointerCapture(event.pointerId)
      } catch {
        // Ignore cleanup errors
      }
    }
  }

  // Highlight path from selected node back to root
  const activeAncestorSet = useMemo(() => {
    const set = new Set<string>()
    const byId = new Map(tree.nodes.map((n) => [n.nodeId, n]))
    let cur = selectedNode?.nodeId ?? null
    while (cur && !set.has(cur)) {
      set.add(cur)
      cur = byId.get(cur)?.parentNodeId ?? null
    }
    return set
  }, [selectedNode, tree.nodes])

  return (
    <div className={styles.globalGraphRoot} data-no-swipe="true">
      <div className={styles.globalGraphTopBar}>
        <div className={styles.stageBarLeftCompact}>
          <RippleButton
            type="button"
            className={`${styles.stageActionPill} ${styles.stageActionPillPrimary}`}
            onClick={onBackToCanvas}
          >
            <Icon name="arrow-left" size={14} />
            <span>返回画布</span>
          </RippleButton>
          <span className={styles.railTitleWrap}>
            <Phase2Icon name="branch" size={14} />
            <span>全局工作树预览 · {tree.nodes.length} 节点</span>
          </span>
          <span
            className={`${styles.treeRetentionPill} ${retentionToneClass(retention.tone)}`}
            title={retention.detailLabel}
          >
            {retention.tone === 'hold' ? (
              <Phase2Icon name="shield-clock" size={11} />
            ) : (
              <LabIcon name="clock" size={11} />
            )}
            <span>{retention.shortLabel}</span>
          </span>
        </div>

        <div className={styles.globalGraphControls}>
          <div className={styles.zoomCluster} role="group" aria-label="缩放控制">
            <RippleButton
              type="button"
              className={styles.zoomClusterBtn}
              aria-label="缩小工作树"
              onClick={() => zoomAtViewportCenter(1 / 1.2)}
            >
              <Phase2Icon name="zoom-out" size={14} />
            </RippleButton>
            <span className={styles.zoomReadout}>{Math.round(transform.scale * 100)}%</span>
            <RippleButton
              type="button"
              className={styles.zoomClusterBtn}
              aria-label="放大工作树"
              onClick={() => zoomAtViewportCenter(1.2)}
            >
              <Phase2Icon name="zoom-in" size={14} />
            </RippleButton>
          </div>
          <RippleButton type="button" className={styles.stageActionPill} onClick={fitView}>
            <Phase2Icon name="fit" size={13} />
            <span>适应全图</span>
          </RippleButton>
        </div>
      </div>

      <div
        ref={viewportRef}
        data-graph-viewport="true"
        className={`${styles.globalGraphViewport} ${isPanning ? styles.globalGraphViewportPanning : ''}`}
        style={{
          backgroundSize: `${GRID_BASE_SPACING * transform.scale}px ${GRID_BASE_SPACING * transform.scale}px`,
          backgroundPosition: `${transform.x}px ${transform.y}px`,
        }}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
      >
        <div
          className={styles.globalGraphWorld}
          style={{
            width: layout.boundsWidth,
            height: layout.boundsHeight,
            transform: `translate3d(${transform.x}px, ${transform.y}px, 0) scale(${transform.scale})`,
          }}
        >
          {/* Cubic Bézier Edge Layer */}
          <svg
            className={styles.graphEdgeSvg}
            width={layout.boundsWidth}
            height={layout.boundsHeight}
            aria-hidden="true"
          >
            {layout.edges.map((edge) => {
              const dx = Math.max(36, (edge.x2 - edge.x1) * 0.52)
              const d = `M ${edge.x1} ${edge.y1} C ${edge.x1 + dx} ${edge.y1}, ${edge.x2 - dx} ${edge.y2}, ${edge.x2} ${edge.y2}`
              const isHighlighted =
                activeAncestorSet.has(edge.fromId) && activeAncestorSet.has(edge.toId)
              return (
                <path
                  key={edge.id}
                  d={d}
                  className={`${styles.graphEdgePath} ${
                    isHighlighted ? styles.graphEdgePathActive : ''
                  } ${edge.isDeletedLink ? styles.graphEdgePathDeleted : ''}`}
                />
              )
            })}
          </svg>

          {/* Edge Label Pills */}
          {layout.edges.map((edge) => (
            <span
              key={`lbl-${edge.id}`}
              className={styles.graphEdgeBadge}
              style={{
                left: (edge.x1 + edge.x2) / 2,
                top: (edge.y1 + edge.y2) / 2,
              }}
            >
              {edge.label}
            </span>
          ))}

          {/* Node Cards */}
          {layout.positioned.map(({ node, x, y }) => {
            if (node.status === 'deleted') {
              return (
                <div
                  key={node.nodeId}
                  className={styles.graphNodeDeleted}
                  style={{ left: x, top: y }}
                  aria-label="已删除节点（占位维持连通）"
                >
                  <Phase2Icon name="ghost" size={14} />
                  <span>已删除节点</span>
                </div>
              )
            }

            const isSelected = selectedNode?.nodeId === node.nodeId

            if (node.status === 'queued' || node.status === 'running') {
              return (
                <div
                  key={node.nodeId}
                  data-graph-node="true"
                  role="button"
                  tabIndex={0}
                  className={`${styles.graphNodeDeveloping} ${isSelected ? styles.graphNodeCardSelected : ''}`}
                  style={{ left: x, top: y }}
                  onClick={() => setSelectedGraphNodeId(node.nodeId)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault()
                      setSelectedGraphNodeId(node.nodeId)
                    }
                  }}
                >
                  <div className={styles.graphNodeHead}>
                    <span className={styles.railNodeEdge} style={{ color: 'inherit' }}>
                      <Icon
                        name={node.status === 'running' ? 'loader' : 'sparkles'}
                        size={13}
                        className={node.status === 'running' ? wbStyles.spin : ''}
                      />
                      <span>{node.status === 'running' ? '显影中…' : '排队中'}</span>
                    </span>
                    <span className={styles.graphNodeModel} style={{ color: 'inherit', opacity: 0.85 }}>
                      {node.expectedAspectRatio}
                    </span>
                  </div>
                  <p className={styles.graphNodePrompt} style={{ color: 'inherit' }}>
                    {node.prompt}
                  </p>
                </div>
              )
            }

            const firstImg = node.images[0]
            const thumbSrc = firstImg?.thumbnailUrl ?? firstImg?.url ?? ''

            return (
              <div
                key={node.nodeId}
                data-graph-node="true"
                data-graph-node-id={node.nodeId}
                role="button"
                tabIndex={0}
                aria-pressed={isSelected}
                className={`${styles.graphNodeCard} ${styles.graphNodeCardClickable} ${
                  isSelected ? styles.graphNodeCardSelected : ''
                }`}
                style={{ left: x, top: y }}
                onClick={() => setSelectedGraphNodeId(node.nodeId)}
                onDoubleClick={() => {
                  if (node.images.length > 0) onZoomNode(node.nodeId)
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault()
                    setSelectedGraphNodeId(node.nodeId)
                  }
                }}
              >
                <div className={styles.graphNodeMedia}>
                  {thumbSrc ? (
                    <img src={thumbSrc} alt={node.prompt} loading="eager" decoding="async" />
                  ) : null}
                  {node.images.length > 1 ? (
                    <span className={styles.railMultiBadge} style={{ right: 8, bottom: 6 }}>
                      ×{node.images.length} 帧
                    </span>
                  ) : null}
                  {node.images.length > 0 ? (
                    <RippleButton
                      type="button"
                      rippleTone="light"
                      className={styles.graphNodeZoomBtn}
                      aria-label="放大查看原图"
                      title="查看大图 (原图)"
                      onClick={(e) => {
                        e.stopPropagation()
                        onZoomNode(node.nodeId)
                      }}
                    >
                      <Icon name="eye" size={13} />
                    </RippleButton>
                  ) : null}
                </div>
                <div className={styles.graphNodeBody}>
                  <div className={styles.graphNodeHead}>
                    <span className={styles.graphNodeModel}>{node.model}</span>
                    {node.extraReferenceImageIds.length > 0 ? (
                      <span className={styles.railMiniTag}>
                        +{node.extraReferenceImageIds.length} 附加引用
                      </span>
                    ) : null}
                  </div>
                  <p className={styles.graphNodePrompt}>{node.prompt}</p>
                </div>
              </div>
            )
          })}
        </div>

        {/* Floating Bottom Node Inspector Bar */}
        {selectedNode ? (
          <div className={styles.graphInspectorDock}>
            <div className={styles.graphInspectorCopy}>
              <span className={styles.graphInspectorMeta}>
                {selectedNode.status === 'succeeded'
                  ? `已完成 · ${selectedNode.images.length} 帧`
                  : selectedNode.status === 'running'
                    ? '显影中'
                    : '排队中'}{' '}
                · {selectedNode.model}
                {selectedNode.extraReferenceImageIds.length > 0
                  ? ` · 附加 ${selectedNode.extraReferenceImageIds.length} 张图库引用`
                  : ''}
              </span>
              <p className={styles.graphInspectorPrompt}>{selectedNode.prompt}</p>
            </div>
            <div className={styles.graphInspectorActions}>
              <RippleButton
                type="button"
                className={styles.stageActionPill}
                onClick={() => onOpenNodeInCanvas(selectedNode.nodeId)}
              >
                <Icon name="image" size={13} />
                <span>在画布打开</span>
              </RippleButton>
              {selectedNode.status === 'succeeded' && selectedNode.images.length > 0 ? (
                <>
                  <RippleButton
                    type="button"
                    className={styles.stageActionPill}
                    onClick={() => onZoomNode(selectedNode.nodeId)}
                  >
                    <Icon name="eye" size={13} />
                    <span>查看大图 (原图)</span>
                  </RippleButton>
                  <RippleButton
                    type="button"
                    className={`${styles.stageActionPill} ${styles.stageActionPillPrimary}`}
                    onClick={() => onBranchFromNode(selectedNode)}
                  >
                    <Phase2Icon name="branch" size={13} />
                    <span>基于此节点继续分支</span>
                  </RippleButton>
                </>
              ) : null}
            </div>
          </div>
        ) : null}
      </div>
    </div>
  )
}
