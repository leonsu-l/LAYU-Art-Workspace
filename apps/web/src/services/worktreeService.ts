import type { WorktreeNode, WorktreeResponse } from '@nanobanana/shared/types/generation'
import { BackendRequestError, backendRequest } from './backendClient.ts'

const MAX_WORKTREE_PAGES = 50

export async function fetchWorktree(
  treeId: string,
  signal?: AbortSignal,
): Promise<WorktreeResponse | null> {
  if (!treeId.trim()) return null

  const seenCursors = new Set<string>()
  const seenNodeIds = new Set<string>()
  const nodes: WorktreeNode[] = []
  let firstPage: WorktreeResponse | null = null
  let cursor: string | null = null

  for (let page = 0; page < MAX_WORKTREE_PAGES; page += 1) {
    if (signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError')
    }
    const query = cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''
    let response: WorktreeResponse
    try {
      response = await backendRequest<WorktreeResponse>(
        `/worktrees/${encodeURIComponent(treeId)}${query}`,
        { signal },
      )
    } catch (error) {
      if (error instanceof BackendRequestError && error.isApiError && error.appError.status === 404) {
        return null
      }
      throw error
    }

    if (!response || typeof response.treeId !== 'string' || !Array.isArray(response.nodes)) {
      throw new Error('工作树响应格式无效。')
    }

    if (!firstPage) {
      firstPage = response
    }
    for (const node of response.nodes) {
      if (!seenNodeIds.has(node.nodeId)) {
        seenNodeIds.add(node.nodeId)
        nodes.push(node)
      }
    }

    const nextCursor = response.nextCursor
    if (!nextCursor || seenCursors.has(nextCursor)) {
      return {
        ...firstPage,
        retentionState: response.retentionState,
        retentionDays: response.retentionDays,
        expiresAt: response.expiresAt,
        nodes,
        nextCursor: null,
      }
    }
    seenCursors.add(nextCursor)
    cursor = nextCursor
  }

  return firstPage
    ? {
        ...firstPage,
        nodes,
        nextCursor: cursor,
      }
    : null
}
