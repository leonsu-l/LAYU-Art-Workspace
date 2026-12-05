import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AdminIssue, AdminIssueKind } from '@nanobanana/shared/types/studio'
import { parseGalleryResponse } from '../src/services/galleryService.ts'
import {
  ADMIN_ISSUE_KIND_FILTER_OPTIONS,
  ADMIN_ISSUE_KIND_META,
  filterAdminIssuesByKind,
} from '../src/utils/adminIssues.ts'
import {
  buildBucketRotatePayload, formatBytes, formatLocalDateTime, formatRelativeAge, formatRetentionPolicyText,
  getImageRetentionSummary, validateAccountId, validateBucketName, validateCredentialInput, validateRetentionDays,
} from '../src/utils/retentionFormat.ts'

test('retention follows the image promise, including legacy and expiry boundaries', () => {
  const now = Date.UTC(2026, 10, 25)
  const expiry = (hours: number) => new Date(now + hours * 3_600_000).toISOString()
  assert.equal(getImageRetentionSummary().isPermanent, true)
  assert.equal(getImageRetentionSummary(null, null).tone, 'permanent')
  assert.equal(getImageRetentionSummary(7, expiry(25), now).shortLabel, '剩 2 天')
  assert.equal(getImageRetentionSummary(7, expiry(24), now).tone, 'urgent')
  assert.equal(getImageRetentionSummary(7, expiry(0), now).shortLabel, '即将过期')
  assert.equal(formatRetentionPolicyText(null), '永久保存')
  assert.equal(formatRetentionPolicyText(30), '保留 30 天')
  assert.equal(formatLocalDateTime(expiry(0)), formatLocalDateTime(now))
  assert.notEqual(formatLocalDateTime(now), '—')
  assert.equal(formatRelativeAge(now, now + 120_000), '2 分钟前')
  assert.equal(formatBytes(null), '—')
  assert.equal(formatBytes(0), '0 B')
  assert.equal(formatBytes(1024), '1.0 KiB')
})

test('storage form validation and write-only rotation', () => {
  assert.equal(validateAccountId('a'.repeat(32)), null)
  assert.ok(validateAccountId('z'.repeat(32)))
  assert.equal(validateBucketName('app-images'), null)
  for (const name of ['ab', 'A-b', '-ab', 'ab-', 'a'.repeat(64)]) assert.ok(validateBucketName(name))
  for (const days of ['1', '3650']) assert.equal(validateRetentionDays(days).valid, true)
  for (const days of ['0', '1.5', '3651']) assert.equal(validateRetentionDays(days).valid, false)
  assert.equal(validateCredentialInput('example', 'key'), null)
  assert.ok(validateCredentialInput('', 'key'))
  assert.ok(validateCredentialInput('a b', 'key'))
  assert.deepEqual(buildBucketRotatePayload('', '', '', false), {})
  assert.deepEqual(buildBucketRotatePayload('new', '', '', false), { accessKeyId: 'new' })
  assert.deepEqual(buildBucketRotatePayload('', 'new', 'token', false), { secretAccessKey: 'new', analyticsToken: 'token' })
  assert.deepEqual(buildBucketRotatePayload('', '', 'ignored', true), { analyticsToken: null })
})

test('empty gallery preserves both finite and permanent site policy', () => {
  for (const retentionDays of [7, null]) {
    const snapshot = parseGalleryResponse({ images: [], retentionDays })
    assert.deepEqual(snapshot.images, [])
    assert.equal(snapshot.retentionDays, retentionDays)
    assert.equal(snapshot.hasRetentionPolicy, true)
  }
})

test('parseGalleryResponse passes through thumbnail, taskId, treeId metadata cleanly and strips internal storage fields', () => {
  const rawWithInternal = {
    id: 'img-1',
    taskId: 'task-1',
    treeId: 'tree-1',
    createdAt: '2026-12-01T10:00:00Z',
    provider: 'openai-compatible' as const,
    model: 'gpt-image-1',
    prompt: 'studio still life',
    mimeType: 'image/png',
    bytes: 2_621_440,
    url: '/api/images/task-1_img-1.png',
    thumbnailUrl: '/api/images/task-1_img-1.thumb.webp',
    width: 1536,
    height: 1024,
    retentionDays: 30,
    expiresAt: '2026-12-31T10:00:00Z',
    bucketId: 'secret-bucket-id',
    storageBackend: 'r2',
    fallbackLocal: true,
  }
  const legacyRaw = {
    id: 'img-legacy',
    taskId: 'task-0',
    treeId: 'tree-0',
    createdAt: '2026-11-01T10:00:00Z',
    provider: 'gemini-compatible' as const,
    model: 'gemini-2.5-flash-image',
    prompt: 'legacy artwork',
    mimeType: 'image/jpeg',
    bytes: 800_000,
    url: '/api/images/task-0_img-legacy.jpg',
  }

  const snapshot = parseGalleryResponse({
    images: [rawWithInternal, legacyRaw],
    retentionDays: 30,
  })

  assert.equal(snapshot.images.length, 2)
  const first = snapshot.images[0]
  assert.equal(first.taskId, 'task-1')
  assert.equal(first.treeId, 'tree-1')
  assert.equal(first.thumbnailUrl, '/api/images/task-1_img-1.thumb.webp')
  assert.equal(first.width, 1536)
  assert.equal(first.height, 1024)
  assert.equal(first.bytes, 2_621_440)
  assert.equal('bucketId' in first, false)
  assert.equal('storageBackend' in first, false)
  assert.equal('fallbackLocal' in first, false)

  const legacy = snapshot.images[1]
  assert.equal(legacy.taskId, 'task-0')
  assert.equal(legacy.treeId, 'tree-0')
  assert.equal(legacy.thumbnailUrl, null)
  assert.equal(legacy.width, null)
  assert.equal(legacy.height, null)
  assert.equal(legacy.retentionDays, null)
  assert.equal(legacy.expiresAt, null)
})

test('admin issues metadata and kind filter cover THUMBNAIL_FAILED and all contract kinds', () => {
  const allKinds: AdminIssueKind[] = [
    'GENERATION_FAILED',
    'THUMBNAIL_FAILED',
    'R2_FALLBACK',
    'IMAGE_WRITE_FAILED',
    'IMAGE_READ_FAILED',
    'IMAGE_DELETE_FAILED',
  ]
  for (const kind of allKinds) {
    assert.ok(ADMIN_ISSUE_KIND_META[kind].label.length > 0)
    assert.ok(ADMIN_ISSUE_KIND_FILTER_OPTIONS.some((opt) => opt.value === kind))
  }
  assert.equal(ADMIN_ISSUE_KIND_META.THUMBNAIL_FAILED.label, '缩略图生成失败')
  assert.equal(ADMIN_ISSUE_KIND_META.THUMBNAIL_FAILED.badgeTone, 'thumbnail')
  assert.equal(ADMIN_ISSUE_KIND_FILTER_OPTIONS.length, allKinds.length + 1)

  const makeIssue = (id: string, kind: AdminIssueKind): AdminIssue => ({
    id,
    kind,
    taskId: null,
    ownerId: null,
    channelId: null,
    bucketId: null,
    errorCode: 'STORAGE',
    status: 'open',
    occurrences: 1,
    firstSeen: 1_700_000_000_000,
    lastSeen: 1_700_000_000_000,
    impact: 'impact',
    advice: 'advice',
  })
  const sample = [makeIssue('1', 'THUMBNAIL_FAILED'), makeIssue('2', 'R2_FALLBACK')]
  assert.equal(filterAdminIssuesByKind(sample, 'all').length, 2)
  assert.deepEqual(
    filterAdminIssuesByKind(sample, 'THUMBNAIL_FAILED').map((i) => i.id),
    ['1'],
  )
  assert.deepEqual(filterAdminIssuesByKind(sample, 'IMAGE_DELETE_FAILED'), [])
})
