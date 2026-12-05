import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { GenerationTask, WorktreeNode, WorktreeResponse } from '@nanobanana/shared/types/generation'
import { createDefaultProviderConfig } from '@nanobanana/shared/utils/configDefaults'
import { buildRequestPreview } from '../src/services/requestPreview.ts'
import { changeSessionScope } from '../src/services/sessionScope.ts'
import { fetchWorktree } from '../src/services/worktreeService.ts'
import {
  annotateDraftReferences,
  buildAutoPreviousReference,
  clearAutoUsePreviousPreference,
  composeOrderedDraftReferences,
  createGalleryDraftReference,
  createUploadDraftReference,
  getDraftReferenceLimitError,
  getReferenceImageLimits,
  isSupportedGalleryReferenceMime,
  readAutoUsePreviousPreference,
  reorderDraftReferences,
  serializeReferenceInputs,
  writeAutoUsePreviousPreference,
  type DraftReferenceImage,
} from '../src/utils/referenceImages.ts'
import {
  computeTidyWorktreeLayout,
  computeWorktreeWheelScaleFactor,
  flattenWorktreeNodes,
  getWorktreeRetentionBadge,
  isWorktreeInFlightHold,
  resolveWorktreeParentEdgeLabel,
  WORKTREE_MAX_ZOOM,
  WORKTREE_MIN_ZOOM,
  zoomWorktreeAtAnchor,
} from '../src/utils/worktree.ts'

// Valid 1x1 PNG bytes encoded as canonical base64
const VALID_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='

class MemoryStorage {
  private values = new Map<string, string>()
  getItem(key: string): string | null {
    return this.values.get(key) ?? null
  }
  setItem(key: string, value: string): void {
    this.values.set(key, value)
  }
  removeItem(key: string): void {
    this.values.delete(key)
  }
}

test('mixed ordered ReferenceImageInput serialization, role tagging, GIF filtering, and provider budgets', () => {
  const upload1 = createUploadDraftReference(
    { name: 'sketch.png', mimeType: 'image/png', base64Data: VALID_PNG_BASE64 },
    'up-1',
  )
  const gal1 = createGalleryDraftReference({
    galleryImageId: 'img-parent',
    taskId: 'task-parent',
    treeId: 'tree-a',
    name: 'FRAME 01 · atrium',
    mimeType: 'image/png',
    bytes: 4 * 1024 * 1024,
    previewUrl: '/api/images/task-parent_img-parent.thumb.webp',
    originalUrl: '/api/images/task-parent_img-parent.png',
  })
  const gal2 = createGalleryDraftReference({
    galleryImageId: 'img-extra',
    taskId: 'task-other',
    treeId: 'tree-b',
    name: 'FRAME 02 · texture',
    mimeType: 'image/webp',
    bytes: 5 * 1024 * 1024,
    previewUrl: '/api/images/task-other_img-extra.thumb.webp',
    originalUrl: '/api/images/task-other_img-extra.webp',
  })

  const mixed: DraftReferenceImage[] = [upload1, gal1, gal2]

  // Role tagging: local upload is not parent; first gallery ref is primary-parent; second is extra-gallery
  const annotated = annotateDraftReferences(mixed)
  assert.deepEqual(
    annotated.map((entry) => entry.role),
    ['local-upload', 'primary-parent', 'extra-gallery'],
  )

  // Exact backend serialization preserves order and emits discriminated union items
  const openaiLimits = getReferenceImageLimits('openai-compatible', 'gpt-image-1')
  const serialized = serializeReferenceInputs(mixed, openaiLimits)
  assert.deepEqual(serialized, [
    { name: 'sketch.png', mimeType: 'image/png', base64Data: VALID_PNG_BASE64 },
    { galleryImageId: 'img-parent' },
    { galleryImageId: 'img-extra' },
  ])

  // Request preview handles mixed DraftReferenceImage[] cleanly without leaking raw base64
  const config = createDefaultProviderConfig()
  config.channelId = 'ch-1'
  config.profiles['openai-compatible'].model = 'gpt-image-1'
  const preview = buildRequestPreview(config, mixed)
  const previewRefs = preview.bodyPreview.referenceImages as Array<Record<string, unknown>>
  assert.equal(previewRefs.length, 3)
  assert.equal(previewRefs[0].name, 'sketch.png')
  assert.ok(String(previewRefs[0].base64Data).includes('bytes，已隐藏'))
  assert.deepEqual(previewRefs[1], { galleryImageId: 'img-parent' })
  assert.deepEqual(previewRefs[2], { galleryImageId: 'img-extra' })

  // Combined Gemini 12 MiB budget enforced across upload + gallery refs
  const geminiLimits = getReferenceImageLimits('gemini-compatible', 'gemini-2.5-flash-image')
  const galHuge = createGalleryDraftReference({
    galleryImageId: 'img-big',
    taskId: 'task-big',
    treeId: 'tree-big',
    name: 'large.png',
    mimeType: 'image/png',
    bytes: 8 * 1024 * 1024,
    previewUrl: '/api/images/big.thumb.webp',
    originalUrl: '/api/images/big.png',
  })
  assert.equal(getDraftReferenceLimitError([gal1, gal2], geminiLimits), null) // 4 + 5 = 9 MiB <= 12 MiB
  assert.equal(getDraftReferenceLimitError([gal1, galHuge], geminiLimits), null) // 4 + 8 = 12 MiB exact limit
  const galOver = { ...galHuge, bytes: 8 * 1024 * 1024 + 1024 }
  assert.ok(getDraftReferenceLimitError([gal1, galOver], geminiLimits)) // 12 MiB + 1 KiB exceeds Gemini 12 MiB limit
  assert.throws(() => serializeReferenceInputs([gal1, galOver], geminiLimits), { code: 'VALIDATION' })

  // GIF filtering
  assert.equal(isSupportedGalleryReferenceMime('image/gif'), false)
  assert.equal(isSupportedGalleryReferenceMime('image/png'), true)
  assert.equal(isSupportedGalleryReferenceMime('image/jpeg'), true)
  assert.equal(isSupportedGalleryReferenceMime('image/webp'), true)
  const gifRef = createGalleryDraftReference({
    galleryImageId: 'img-gif',
    taskId: 'task-gif',
    treeId: 'tree-gif',
    name: 'anim.gif',
    mimeType: 'image/gif',
    bytes: 512 * 1024,
    previewUrl: '/api/images/anim.gif',
    originalUrl: '/api/images/anim.gif',
  })
  assert.ok(getDraftReferenceLimitError([gifRef], openaiLimits))
  assert.throws(() => serializeReferenceInputs([gifRef], openaiLimits), { code: 'VALIDATION' })
})

test('auto-previous-image anchor, manual removal override, reorder, and per-user logout isolation', () => {
  const now = Date.UTC(2026, 11, 5, 12, 0, 0)
  const futureIso = new Date(now + 48 * 3_600_000).toISOString()
  const pastIso = new Date(now - 3_600_000).toISOString()

  const multiFrameTask: GenerationTask = {
    id: 'task-multi',
    treeId: 'tree-1',
    status: 'succeeded',
    createdAt: new Date(now - 60_000).toISOString(),
    updatedAt: new Date(now - 30_000).toISOString(),
    provider: 'openai-compatible',
    model: 'gpt-image-1',
    prompt: 'cyberpunk courtyard at dusk',
    expectedImageCount: 3,
    expectedAspectRatio: '16:9',
    result: {
      provider: 'openai-compatible',
      model: 'gpt-image-1',
      createdAt: new Date(now - 30_000).toISOString(),
      images: [
        {
          id: 'img-f1',
          mimeType: 'image/png',
          url: '/api/images/task-multi_img-f1.png',
          thumbnailUrl: '/api/images/task-multi_img-f1.thumb.webp',
          bytes: 2_000_000,
          width: 1536,
          height: 1024,
          expiresAt: futureIso,
        },
        {
          id: 'img-f2',
          mimeType: 'image/gif',
          url: '/api/images/task-multi_img-f2.gif',
          bytes: 1_500_000,
          expiresAt: futureIso,
        },
        {
          mimeType: 'image/png',
          url: '/api/images/legacy-no-id.png',
          bytes: 900_000,
        },
      ],
    },
  }

  // Active frame 0 (valid PNG with id) anchors cleanly
  const candidate0 = buildAutoPreviousReference({
    task: multiFrameTask,
    frameIndex: 0,
    worktree: null,
    nowMs: now,
  })
  assert.ok(candidate0)
  assert.equal(candidate0.anchorKey, 'task-multi:img-f1')
  assert.equal(candidate0.draft.galleryImageId, 'img-f1')
  assert.equal(candidate0.draft.isAutoPrevious, true)
  assert.equal(candidate0.draft.frameIndex, 0)

  // Active frame 1 (GIF) is skipped
  assert.equal(
    buildAutoPreviousReference({ task: multiFrameTask, frameIndex: 1, worktree: null, nowMs: now }),
    null,
  )

  // Active frame 2 (missing server id) is skipped
  assert.equal(
    buildAutoPreviousReference({ task: multiFrameTask, frameIndex: 2, worktree: null, nowMs: now }),
    null,
  )

  // Expired-but-held tree rejects new derivations -> auto-previous skips
  const heldWorktree: WorktreeResponse = {
    treeId: 'tree-1',
    rootTaskId: 'task-multi',
    retentionState: 'finite',
    retentionDays: 7,
    expiresAt: pastIso,
    nextCursor: null,
    nodes: [
      {
        nodeId: 'task-child-running',
        parentNodeId: 'task-multi',
        parentImageId: 'img-f1',
        createdAt: new Date(now - 5_000).toISOString(),
        status: 'running',
        provider: 'openai-compatible',
        model: 'gpt-image-1',
        prompt: 'in-flight child',
        expectedImageCount: 1,
        expectedAspectRatio: '16:9',
        referenceImageCount: 1,
        extraReferenceImageIds: [],
        images: [],
      },
    ],
  }
  assert.equal(
    buildAutoPreviousReference({ task: multiFrameTask, frameIndex: 0, worktree: heldWorktree, nowMs: now }),
    null,
  )

  // Manual removal override respects user removal without forcing item back until anchor changes
  const uploadRef = createUploadDraftReference(
    { name: 'ref.png', mimeType: 'image/png', base64Data: VALID_PNG_BASE64 },
    'up-a',
  )
  const composedAttached = composeOrderedDraftReferences({
    manualRefs: [uploadRef],
    autoUsePrevious: true,
    autoCandidate: candidate0,
    autoRemovedAnchorKey: null,
    autoInsertIndex: 0,
  })
  assert.equal(composedAttached.isAutoAttached, true)
  assert.equal(composedAttached.orderedRefs.length, 2)
  assert.equal(composedAttached.orderedRefs[0].key, candidate0.draft.key)

  // Reordering moves the auto-attached item cleanly
  const moved = reorderDraftReferences({
    manualRefs: [uploadRef],
    isAutoAttached: true,
    effectiveAutoIndex: 0,
    index: 0,
    delta: 1,
  })
  assert.equal(moved.autoInsertIndex, 1)
  const composedMoved = composeOrderedDraftReferences({
    manualRefs: moved.manualRefs,
    autoUsePrevious: true,
    autoCandidate: candidate0,
    autoRemovedAnchorKey: null,
    autoInsertIndex: moved.autoInsertIndex,
  })
  assert.equal(composedMoved.orderedRefs[0].key, 'up-a')
  assert.equal(composedMoved.orderedRefs[1].key, candidate0.draft.key)

  // Manual removal suppresses auto item for current anchor
  const composedRemoved = composeOrderedDraftReferences({
    manualRefs: [uploadRef],
    autoUsePrevious: true,
    autoCandidate: candidate0,
    autoRemovedAnchorKey: candidate0.anchorKey,
    autoInsertIndex: 0,
  })
  assert.equal(composedRemoved.isAutoAttached, false)
  assert.equal(composedRemoved.wasAutoManuallyRemoved, true)
  assert.deepEqual(composedRemoved.orderedRefs, [uploadRef])

  // Per-user persistence & logout isolation
  const storage = new MemoryStorage()
  changeSessionScope('user-alpha')
  assert.equal(readAutoUsePreviousPreference(storage), false)
  writeAutoUsePreviousPreference(true, storage)
  assert.equal(readAutoUsePreviousPreference(storage), true)

  // Switching to another user starts OFF
  changeSessionScope('user-beta')
  assert.equal(readAutoUsePreviousPreference(storage), false)

  // Logging out clears user-alpha preference
  changeSessionScope('user-alpha')
  clearAutoUsePreviousPreference(storage)
  assert.equal(readAutoUsePreviousPreference(storage), false)
  changeSessionScope('')
})

test('worktree edge labels, in-flight hold detection, tidy layout, and CAD cursor-anchored zoom invariant', () => {
  const now = Date.UTC(2026, 11, 5, 12, 0, 0)
  const pastIso = new Date(now - 60_000).toISOString()
  const nodes: WorktreeNode[] = [
    {
      nodeId: 'n-root',
      parentNodeId: null,
      parentImageId: null,
      createdAt: new Date(now - 300_000).toISOString(),
      status: 'succeeded',
      provider: 'openai-compatible',
      model: 'gpt-image-1',
      prompt: 'root scene',
      expectedImageCount: 2,
      expectedAspectRatio: '16:9',
      referenceImageCount: 0,
      extraReferenceImageIds: [],
      images: [
        { id: 'img-1', mimeType: 'image/png', url: '/api/images/1.png' },
        { id: 'img-2', mimeType: 'image/png', url: '/api/images/2.png' },
      ],
    },
    {
      nodeId: 'n-del',
      parentNodeId: 'n-root',
      parentImageId: 'img-2',
      createdAt: new Date(now - 200_000).toISOString(),
      status: 'deleted',
    },
    {
      nodeId: 'n-child',
      parentNodeId: 'n-del',
      parentImageId: 'img-del-1',
      createdAt: new Date(now - 100_000).toISOString(),
      status: 'running',
      provider: 'openai-compatible',
      model: 'gpt-image-1',
      prompt: 'growing branch',
      expectedImageCount: 1,
      expectedAspectRatio: '16:9',
      referenceImageCount: 1,
      extraReferenceImageIds: [],
      images: [],
    },
  ]

  assert.equal(resolveWorktreeParentEdgeLabel(nodes[0], nodes), '根节点')
  assert.equal(resolveWorktreeParentEdgeLabel(nodes[1], nodes), '源自 FRAME 02')
  assert.equal(resolveWorktreeParentEdgeLabel(nodes[2], nodes), '承接已删节点')

  const flat = flattenWorktreeNodes(nodes)
  assert.deepEqual(
    flat.map((item) => [item.node.nodeId, item.depth]),
    [
      ['n-root', 0],
      ['n-del', 1],
      ['n-child', 2],
    ],
  )

  const layout = computeTidyWorktreeLayout(nodes)
  assert.equal(layout.positioned.length, 3)
  assert.equal(layout.edges.length, 2)
  assert.equal(layout.edges[0].isDeletedLink, true)
  assert.equal(layout.edges[1].isDeletedLink, true)

  const heldTree: WorktreeResponse = {
    treeId: 'tree-hold',
    rootTaskId: 'n-root',
    retentionState: 'finite',
    retentionDays: 7,
    expiresAt: pastIso,
    nodes,
    nextCursor: null,
  }
  assert.equal(isWorktreeInFlightHold(heldTree, now), true)
  assert.equal(getWorktreeRetentionBadge(heldTree, now).tone, 'hold')

  const permanentTree: WorktreeResponse = {
    ...heldTree,
    retentionState: 'permanent',
    retentionDays: null,
    expiresAt: null,
  }
  assert.equal(isWorktreeInFlightHold(permanentTree, now), false)
  assert.equal(getWorktreeRetentionBadge(permanentTree, now).tone, 'permanent')

  // CAD cursor-anchored zoom invariant: world point under cursor stays fixed across zooms
  const initial = { x: 42.5, y: -18.25, scale: 0.9 }
  const anchorX = 315
  const anchorY = 224
  const worldBeforeX = (anchorX - initial.x) / initial.scale
  const worldBeforeY = (anchorY - initial.y) / initial.scale

  const zoomedIn = zoomWorktreeAtAnchor(initial, anchorX, anchorY, 1.35)
  const worldAfterInX = (anchorX - zoomedIn.x) / zoomedIn.scale
  const worldAfterInY = (anchorY - zoomedIn.y) / zoomedIn.scale
  assert.ok(Math.abs(worldAfterInX - worldBeforeX) < 1e-9)
  assert.ok(Math.abs(worldAfterInY - worldBeforeY) < 1e-9)

  const zoomedOut = zoomWorktreeAtAnchor(zoomedIn, anchorX, anchorY, 1 / 1.8)
  const worldAfterOutX = (anchorX - zoomedOut.x) / zoomedOut.scale
  const worldAfterOutY = (anchorY - zoomedOut.y) / zoomedOut.scale
  assert.ok(Math.abs(worldAfterOutX - worldBeforeX) < 1e-9)
  assert.ok(Math.abs(worldAfterOutY - worldBeforeY) < 1e-9)

  // Zoom clamping respects [WORKTREE_MIN_ZOOM, WORKTREE_MAX_ZOOM]
  assert.equal(zoomWorktreeAtAnchor(initial, anchorX, anchorY, 100).scale, WORKTREE_MAX_ZOOM)
  assert.equal(zoomWorktreeAtAnchor(initial, anchorX, anchorY, 0.01).scale, WORKTREE_MIN_ZOOM)
  assert.ok(computeWorktreeWheelScaleFactor(-100, 0) > 1)
  assert.ok(computeWorktreeWheelScaleFactor(100, 0) < 1)
  assert.equal(computeWorktreeWheelScaleFactor(0, 0), 1)
})

test('fetchWorktree follows nextCursor pagination and returns null on 404', async (t) => {
  const originals = ['window', 'document'].map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const)
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { setTimeout, clearTimeout } })
  Object.defineProperty(globalThis, 'document', { configurable: true, value: { cookie: '' } })
  t.after(() => {
    for (const [key, descriptor] of originals) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else Reflect.deleteProperty(globalThis, key)
    }
    changeSessionScope('')
  })

  changeSessionScope('user-wt')
  const requestedUrls: string[] = []
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    requestedUrls.push(url)
    if (url === '/api/worktrees/tree-paged') {
      return Response.json({
        treeId: 'tree-paged',
        rootTaskId: 'n1',
        retentionState: 'finite',
        retentionDays: 7,
        expiresAt: '2026-12-12T00:00:00Z',
        nodes: [{ nodeId: 'n1', parentNodeId: null, parentImageId: null, createdAt: '2026-12-01T00:00:00Z', status: 'deleted' }],
        nextCursor: 'cur-2',
      })
    }
    if (url === '/api/worktrees/tree-paged?cursor=cur-2') {
      return Response.json({
        treeId: 'tree-paged',
        rootTaskId: 'n1',
        retentionState: 'finite',
        retentionDays: 7,
        expiresAt: '2026-12-12T00:00:00Z',
        nodes: [{ nodeId: 'n2', parentNodeId: 'n1', parentImageId: null, createdAt: '2026-12-01T00:01:00Z', status: 'deleted' }],
        nextCursor: null,
      })
    }
    return Response.json(
      { error: { code: 'VALIDATION', message: '工作树不存在或已过期', retryable: false } },
      { status: 404 },
    )
  })

  const full = await fetchWorktree('tree-paged')
  assert.ok(full)
  assert.equal(full.nodes.length, 2)
  assert.deepEqual(
    full.nodes.map((n) => n.nodeId),
    ['n1', 'n2'],
  )
  assert.equal(full.nextCursor, null)
  assert.deepEqual(requestedUrls, ['/api/worktrees/tree-paged', '/api/worktrees/tree-paged?cursor=cur-2'])

  const missing = await fetchWorktree('tree-expired')
  assert.equal(missing, null)
})
