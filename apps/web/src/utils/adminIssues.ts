import type { AdminIssue, AdminIssueKind } from '@nanobanana/shared/types/studio'

export type AdminIssueBadgeTone = 'fallback' | 'delete' | 'critical' | 'thumbnail'
export type AdminIssueKindFilter = 'all' | AdminIssueKind

export const ADMIN_ISSUE_KIND_META: Record<
  AdminIssueKind,
  { label: string; badgeTone: AdminIssueBadgeTone }
> = {
  GENERATION_FAILED: { label: '生图失败', badgeTone: 'critical' },
  THUMBNAIL_FAILED: { label: '缩略图生成失败', badgeTone: 'thumbnail' },
  R2_FALLBACK: { label: 'R2 故障转存本地', badgeTone: 'fallback' },
  IMAGE_WRITE_FAILED: { label: '图片保存失败', badgeTone: 'critical' },
  IMAGE_READ_FAILED: { label: '图片读取失败', badgeTone: 'critical' },
  IMAGE_DELETE_FAILED: { label: '清理未完成', badgeTone: 'delete' },
}

export const ADMIN_ISSUE_KIND_FILTER_OPTIONS: ReadonlyArray<{
  value: AdminIssueKindFilter
  label: string
}> = [
  { value: 'all', label: '全部类型' },
  { value: 'THUMBNAIL_FAILED', label: '缩略图生成失败' },
  { value: 'R2_FALLBACK', label: 'R2 故障转存本地' },
  { value: 'GENERATION_FAILED', label: '生图失败' },
  { value: 'IMAGE_WRITE_FAILED', label: '图片保存失败' },
  { value: 'IMAGE_READ_FAILED', label: '图片读取失败' },
  { value: 'IMAGE_DELETE_FAILED', label: '清理未完成' },
]

export function filterAdminIssuesByKind(
  issues: readonly AdminIssue[],
  kindFilter: AdminIssueKindFilter,
): AdminIssue[] {
  if (kindFilter === 'all') return [...issues]
  return issues.filter((issue) => issue.kind === kindFilter)
}
