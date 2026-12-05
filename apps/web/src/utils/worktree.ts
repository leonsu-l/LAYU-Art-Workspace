import type {
  GenerationTask,
  WorktreeNode,
  WorktreeResponse,
} from '@nanobanana/shared/types/generation'
import { getImageRetentionSummary } from './retentionFormat.ts'

export type LiveWorktreeNode = Extract<WorktreeNode, { status: 'queued' | 'running' | 'succeeded' }>

export interface WorktreeRetentionBadge {
  tone: 'permanent' | 'timed' | 'urgent' | 'hold'
  shortLabel: string
  detailLabel: string
}

export interface FlattenedWorktreeNode {
  node: WorktreeNode
  depth: number
  edgeLabel: string
}

export interface PositionedWorktreeNode {
  node: WorktreeNode
  x: number
  y: number
  width: number
  height: number
  depth: number
}

export interface WorktreeGraphEdge {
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

export interface WorktreeViewportTransform {
  x: number
  y: number
  scale: number
}

export const WORKTREE_NODE_W = 206
export const WORKTREE_NODE_H_LIVE = 176
export const WORKTREE_NODE_H_DEV = 104
export const WORKTREE_NODE_W_DEL = 176
export const WORKTREE_NODE_H_DEL = 52
export const WORKTREE_COL_GAP = 86
export const WORKTREE_ROW_UNIT = 196
export const WORKTREE_MIN_ZOOM = 0.35
export const WORKTREE_MAX_ZOOM = 2.2
export const WORKTREE_GRID_SPACING = 24

export function isLiveWorktreeNode(node: WorktreeNode): node is LiveWorktreeNode {
  return node.status !== 'deleted'
}

/**
 * A worktree is in expired-but-held (`worktree_holds`) state when its finite
 * expiry timestamp has passed while at least one queued/running child node
 * keeps the tree temporarily visible until completion.
 */
export function isWorktreeInFlightHold(
  tree: Pick<WorktreeResponse, 'retentionState' | 'expiresAt' | 'nodes'> | null | undefined,
  nowMs = Date.now(),
): boolean {
  if (!tree || tree.retentionState !== 'finite' || !tree.expiresAt) return false
  const expiresMs = Date.parse(tree.expiresAt)
  if (!Number.isFinite(expiresMs) || expiresMs > nowMs) return false
  return tree.nodes.some((node) => node.status === 'queued' || node.status === 'running')
}

export function getWorktreeRetentionBadge(
  tree: Pick<WorktreeResponse, 'retentionState' | 'retentionDays' | 'expiresAt' | 'nodes'>,
  nowMs = Date.now(),
): WorktreeRetentionBadge {
  if (isWorktreeInFlightHold(tree, nowMs)) {
    return {
      tone: 'hold',
      shortLabel: '在途续期保护',
      detailLabel: '原定有效期已过，存在排队/显影中的派生任务，父树暂保可见；子任务完成后将整树续期，期间不可发起新分支',
    }
  }
  if (tree.retentionState === 'permanent') {
    return {
      tone: 'permanent',
      shortLabel: '整树永久保存',
      detailLabel: '整棵工作树永久保存，不随保留天数过期',
    }
  }
  if (tree.retentionState === 'pending') {
    return {
      tone: 'timed',
      shortLabel: '等待首图落盘',
      detailLabel: '首张图片保存后确立整树有效期',
    }
  }
  const summary = getImageRetentionSummary(tree.retentionDays, tree.expiresAt, nowMs)
  const shortLabel = summary.shortLabel.startsWith('剩')
    ? `整树${summary.shortLabel}`
    : `整树 · ${summary.shortLabel}`
  return {
    tone: summary.tone,
    shortLabel,
    detailLabel: `整棵工作树统一有效期：${summary.detailLabel}（新派生成功自动续期，只延不缩）`,
  }
}

export function resolveWorktreeParentEdgeLabel(
  node: WorktreeNode,
  allNodes: readonly WorktreeNode[],
): string {
  if (!node.parentNodeId) return '根节点'
  const parent = allNodes.find((item) => item.nodeId === node.parentNodeId)
  if (!parent) return '派生分支'
  if (parent.status === 'deleted') return '承接已删节点'
  if (!node.parentImageId) return '源自父节点'
  const index = parent.images.findIndex((img) => img.id === node.parentImageId)
  if (index >= 0) {
    return `源自 FRAME ${String(index + 1).padStart(2, '0')}`
  }
  return '源自父图'
}

export function flattenWorktreeNodes(nodes: readonly WorktreeNode[]): FlattenedWorktreeNode[] {
  const byParent = new Map<string | null, WorktreeNode[]>()
  const idSet = new Set(nodes.map((node) => node.nodeId))
  for (const node of nodes) {
    const parentKey = node.parentNodeId && idSet.has(node.parentNodeId) ? node.parentNodeId : null
    const list = byParent.get(parentKey)
    if (list) list.push(node)
    else byParent.set(parentKey, [node])
  }

  const ordered: FlattenedWorktreeNode[] = []
  const visited = new Set<string>()

  function visit(parentId: string | null, depth: number) {
    const children = byParent.get(parentId) ?? []
    for (const child of children) {
      if (visited.has(child.nodeId)) continue
      visited.add(child.nodeId)
      ordered.push({
        node: child,
        depth,
        edgeLabel: resolveWorktreeParentEdgeLabel(child, nodes),
      })
      visit(child.nodeId, depth + 1)
    }
  }

  visit(null, 0)
  for (const node of nodes) {
    if (!visited.has(node.nodeId)) {
      ordered.push({
        node,
        depth: 0,
        edgeLabel: resolveWorktreeParentEdgeLabel(node, nodes),
      })
    }
  }
  return ordered
}

export function computeTidyWorktreeLayout(nodes: readonly WorktreeNode[]): {
  positioned: PositionedWorktreeNode[]
  edges: WorktreeGraphEdge[]
  boundsWidth: number
  boundsHeight: number
} {
  const byId = new Map(nodes.map((node) => [node.nodeId, node]))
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
    const total = children.reduce(
      (sum, child) => sum + getSubtreeSlots(child.nodeId, new Set(seen)),
      0,
    )
    const normalized = Math.max(1, total)
    slotCountCache.set(nodeId, normalized)
    return normalized
  }

  const positioned: PositionedWorktreeNode[] = []
  const posById = new Map<string, PositionedWorktreeNode>()
  const visited = new Set<string>()

  function placeNode(node: WorktreeNode, depth: number, startSlot: number) {
    if (visited.has(node.nodeId)) return
    visited.add(node.nodeId)

    const slots = getSubtreeSlots(node.nodeId)
    const centerSlot = startSlot + (slots - 1) / 2
    const width = node.status === 'deleted' ? WORKTREE_NODE_W_DEL : WORKTREE_NODE_W
    const height =
      node.status === 'deleted'
        ? WORKTREE_NODE_H_DEL
        : node.status === 'succeeded'
          ? WORKTREE_NODE_H_LIVE
          : WORKTREE_NODE_H_DEV

    const x = 40 + depth * (WORKTREE_NODE_W + WORKTREE_COL_GAP)
    const y = 36 + centerSlot * WORKTREE_ROW_UNIT + (WORKTREE_NODE_H_LIVE - height) / 2

    const item: PositionedWorktreeNode = { node, x, y, width, height, depth }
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

  const edges: WorktreeGraphEdge[] = []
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
      label: resolveWorktreeParentEdgeLabel(item.node, nodes),
      isDeletedLink: parentPos.node.status === 'deleted' || item.node.status === 'deleted',
    })
  }

  const boundsWidth = positioned.reduce((acc, p) => Math.max(acc, p.x + p.width), 320) + 56
  const boundsHeight = positioned.reduce((acc, p) => Math.max(acc, p.y + p.height), 260) + 96

  return { positioned, edges, boundsWidth, boundsHeight }
}

/**
 * Atomic CAD cursor-anchored zoom: preserves the world coordinate directly
 * beneath `(anchorX, anchorY)` across any zoom step within `[MIN_ZOOM, MAX_ZOOM]`.
 */
export function zoomWorktreeAtAnchor(
  prev: WorktreeViewportTransform,
  anchorX: number,
  anchorY: number,
  scaleFactor: number,
  minZoom = WORKTREE_MIN_ZOOM,
  maxZoom = WORKTREE_MAX_ZOOM,
): WorktreeViewportTransform {
  if (!Number.isFinite(scaleFactor) || scaleFactor <= 0 || prev.scale <= 0) {
    return prev
  }
  const nextScale = Math.max(minZoom, Math.min(maxZoom, prev.scale * scaleFactor))
  if (nextScale === prev.scale) return prev
  const worldX = (anchorX - prev.x) / prev.scale
  const worldY = (anchorY - prev.y) / prev.scale
  return {
    x: anchorX - worldX * nextScale,
    y: anchorY - worldY * nextScale,
    scale: nextScale,
  }
}

export function computeWorktreeWheelScaleFactor(deltaY: number, deltaMode: number): number {
  const unitScale = deltaMode === 1 ? 16 : deltaMode === 2 ? 400 : 1
  const pixelDeltaY = Math.max(-220, Math.min(220, deltaY * unitScale))
  if (pixelDeltaY === 0) return 1
  return Math.exp(-pixelDeltaY * 0.0018)
}

export function worktreeNodeToGenerationTask(
  tree: WorktreeResponse,
  node: LiveWorktreeNode,
): GenerationTask {
  return {
    id: node.nodeId,
    treeId: tree.treeId,
    parentTaskId: node.parentNodeId,
    parentImageId: node.parentImageId,
    treeNodeCount: tree.nodes.length,
    status: node.status,
    createdAt: node.createdAt,
    updatedAt: node.createdAt,
    provider: node.provider,
    model: node.model,
    prompt: node.prompt,
    expectedImageCount: node.expectedImageCount,
    expectedAspectRatio: node.expectedAspectRatio,
    requestedSize: node.requestedSize,
    referenceImageCount: node.referenceImageCount,
    result:
      node.status === 'succeeded'
        ? {
            provider: node.provider,
            model: node.model,
            images: node.images,
            createdAt: node.createdAt,
          }
        : undefined,
  }
}

export function buildFallbackWorktreeFromTask(task: GenerationTask | null): WorktreeResponse | null {
  if (!task || !task.treeId || task.status === 'failed') return null
  const firstImage = task.result?.images[0]
  const retentionState: WorktreeResponse['retentionState'] =
    task.status !== 'succeeded'
      ? 'pending'
      : firstImage?.expiresAt
        ? 'finite'
        : 'permanent'
  return {
    treeId: task.treeId,
    rootTaskId: task.parentTaskId ? task.treeId : task.id,
    retentionState,
    retentionDays: firstImage?.retentionDays ?? null,
    expiresAt: firstImage?.expiresAt ?? null,
    nodes: [
      {
        nodeId: task.id,
        parentNodeId: task.parentTaskId ?? null,
        parentImageId: task.parentImageId ?? null,
        createdAt: task.createdAt,
        status: task.status,
        provider: task.provider,
        model: task.model,
        prompt: task.prompt,
        expectedImageCount: task.expectedImageCount,
        expectedAspectRatio: task.expectedAspectRatio,
        requestedSize: task.requestedSize,
        referenceImageCount: task.referenceImageCount ?? 0,
        extraReferenceImageIds: [],
        images: task.result?.images ?? [],
      },
    ],
    nextCursor: null,
  }
}
