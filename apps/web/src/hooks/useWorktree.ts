import { useCallback, useEffect, useMemo, useState } from 'react'
import type { GenerationTask, WorktreeResponse } from '@nanobanana/shared/types/generation'
import { getStudioCache } from '../services/sessionScope'
import { fetchWorktree } from '../services/worktreeService'
import { backendErrorMessage } from '../services/backendClient'

function worktreeCacheKey(treeId: string): string {
  return `worktree:${treeId}`
}

export function useWorktree(
  treeId: string | null | undefined,
  tasks: readonly GenerationTask[],
  refreshVersion: number,
) {
  const [cache] = useState(getStudioCache)
  const [manualBump, setManualBump] = useState(0)
  const [loadedState, setLoadedState] = useState<{
    treeId: string
    data: WorktreeResponse | null
    error: string | null
  } | null>(null)
  const [loadingTreeId, setLoadingTreeId] = useState<string | null>(null)

  const refreshWorktree = useCallback(() => {
    setManualBump((value) => value + 1)
  }, [])

  // Fingerprint relevant task mutations so any start/poll/finish/fail/delete triggers a live worktree refresh.
  const treeSyncKey = useMemo(() => {
    if (!treeId) return ''
    const matching = tasks
      .filter((task) => task.treeId === treeId)
      .map((task) => `${task.id}:${task.status}:${task.updatedAt}:${task.treeNodeCount ?? 0}:${task.result?.images.length ?? 0}`)
      .join('|')
    return `${treeId}#${tasks.length}#${matching}`
  }, [tasks, treeId])

  useEffect(() => {
    if (!treeId) return
    const controller = new AbortController()
    // eslint-disable-next-line react-hooks/set-state-in-effect -- Tracking in-flight fetch state per treeId.
    setLoadingTreeId(treeId)

    void fetchWorktree(treeId, controller.signal)
      .then((data) => {
        if (controller.signal.aborted) return
        cache.set(worktreeCacheKey(treeId), data)
        setLoadedState({ treeId, data, error: null })
      })
      .catch((error) => {
        if (controller.signal.aborted) return
        setLoadedState((prev) => ({
          treeId,
          data: prev?.treeId === treeId ? prev.data : cache.get<WorktreeResponse | null>(worktreeCacheKey(treeId)) ?? null,
          error: backendErrorMessage(error),
        }))
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoadingTreeId((current) => (current === treeId ? null : current))
        }
      })

    return () => {
      controller.abort()
    }
  }, [cache, manualBump, refreshVersion, treeId, treeSyncKey])

  const cached = treeId ? cache.get<WorktreeResponse | null>(worktreeCacheKey(treeId)) : undefined
  const worktree = !treeId
    ? null
    : loadedState?.treeId === treeId
      ? loadedState.data
      : cached ?? null

  const error = treeId && loadedState?.treeId === treeId ? loadedState.error : null
  const isLoading = Boolean(treeId && loadingTreeId === treeId)

  return { worktree, isLoading, error, refreshWorktree }
}
