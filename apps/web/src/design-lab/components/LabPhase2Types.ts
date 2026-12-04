import type { WorktreeNode } from '@nanobanana/shared/types/generation'
import type { LabWorktree } from '../mockData'
import { formatLocalDateTime, getImageRetentionSummary } from '../utils/retentionFormat'

export type LiveWorktreeNode = Extract<WorktreeNode, { status: 'queued' | 'running' | 'succeeded' }>

export interface LabRefItem {
  id: string
  kind: 'gallery' | 'local'
  /** Set when kind === 'gallery' */
  galleryImageId?: string
  taskId?: string
  treeId?: string
  /** True when auto-attached by 「默认选用上一次生成的图片」 */
  isAutoPrevious?: boolean
  frameLabel?: string
  label: string
  previewUrl: string
  bytes: number
  mimeType: string
}

export interface TreeRetentionBadge {
  tone: 'permanent' | 'timed' | 'urgent' | 'hold' | 'renewed'
  shortLabel: string
  detailLabel: string
}

export function getTreeRetentionBadge(tree: LabWorktree, nowMs: number): TreeRetentionBadge {
  if (tree.inFlightHold) {
    return {
      tone: 'hold',
      shortLabel: '在途续期保护',
      detailLabel: '原定有效期已过，存在排队/显影中的派生任务，父树暂保可见；子任务完成后将整树续期',
    }
  }
  if (tree.retentionState === 'permanent') {
    return {
      tone: 'permanent',
      shortLabel: '永久保存',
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
  const prefixedShort = summary.shortLabel.startsWith('剩')
    ? `整树${summary.shortLabel}`
    : `整树 · ${summary.shortLabel}`
  if (tree.justRenewed) {
    return {
      tone: 'renewed',
      shortLabel: `${prefixedShort} · 活跃续期`,
      detailLabel: `新派生成功已按「只延不缩」规则刷新整树有效期（${formatLocalDateTime(tree.expiresAt, false)} 过期）`,
    }
  }
  return {
    tone: summary.tone,
    shortLabel: prefixedShort,
    detailLabel: `整棵工作树统一有效期：${summary.detailLabel}（新派生成功自动续期，只延不缩）`,
  }
}

export function resolveParentEdgeLabel(node: WorktreeNode, allNodes: WorktreeNode[]): string {
  if (!node.parentNodeId) return '根节点'
  const parent = allNodes.find((n) => n.nodeId === node.parentNodeId)
  if (!parent) return '派生分支'
  if (parent.status === 'deleted') return '承接已删节点'
  if (!node.parentImageId) return '源自父节点'
  const idx = parent.images.findIndex((img) => img.id === node.parentImageId)
  if (idx >= 0) {
    return `源自 FRAME ${String(idx + 1).padStart(2, '0')}`
  }
  return '源自父图'
}

export function isLiveNode(node: WorktreeNode): node is LiveWorktreeNode {
  return node.status !== 'deleted'
}
