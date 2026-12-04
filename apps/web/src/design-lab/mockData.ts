import type { GeneratedImage, GenerateImageResult, GenerationTask } from '@nanobanana/shared/types/generation'
import type {
  AdminIssue,
  AdminIssueErrorCode,
  AdminIssueKind,
  AdminIssueStatus,
  AdminUser,
  BucketJurisdiction,
  BucketUsage,
  Channel,
  CloudflareUsageStatus,
  Invite,
  ModelCatalog,
  Quota,
  R2BucketInfo,
  Settings,
  StorageSettings,
  Template,
  Usage,
} from '@nanobanana/shared/types/studio'

const LAB_NOW_MS = Date.now()
const HOURS = 3_600_000
const DAYS = 86_400_000

function isoOffset(offsetMs: number): string {
  return new Date(LAB_NOW_MS + offsetMs).toISOString()
}

export type LabOriginalLoadMode = 'normal' | 'slow' | 'error'
export type LabMediaSampleMode = 'standard' | 'mixed-fallback'
export type LabMediaCategory = 'standard' | 'portrait' | 'square' | 'animated' | 'legacy' | 'mismatch'

function svgArtwork({
  title,
  bgStart,
  bgEnd,
  accent,
  shape,
  width = 640,
  height = 480,
  highResDetail = true,
}: {
  title: string
  bgStart: string
  bgEnd: string
  accent: string
  shape: 'circle' | 'arch' | 'prism' | 'grid' | 'portrait'
  width?: number
  height?: number
  highResDetail?: boolean
}): string {
  const cx = width / 2
  const cy = height / 2
  const minDim = Math.min(width, height)
  const r = Math.round(minDim * 0.24)

  const motif =
    shape === 'circle'
      ? `<circle cx="${cx}" cy="${cy - 18}" r="${r}" fill="${accent}" opacity="0.88"/>
         <circle cx="${cx + Math.round(r * 0.56)}" cy="${cy - Math.round(r * 0.34)}" r="${Math.round(r * 0.48)}" fill="#fff" opacity="0.22"/>`
      : shape === 'arch'
        ? `<path d="M${cx - r * 1.15} ${height - 52}V${cy - 10}a${r * 1.15} ${r * 1.15} 0 0 1 ${r * 2.3} 0v${height - 52 - (cy - 10)}Z" fill="${accent}" opacity="0.84"/>
           <circle cx="${cx}" cy="${cy - Math.round(r * 0.46)}" r="${Math.round(r * 0.4)}" fill="#fff" opacity="0.28"/>`
        : shape === 'prism'
          ? `<polygon points="${cx},${Math.round(height * 0.16)} ${cx + Math.round(r * 1.35)},${Math.round(height * 0.74)} ${cx - Math.round(r * 1.35)},${Math.round(height * 0.74)}" fill="${accent}" opacity="0.85"/>
             <polygon points="${cx},${Math.round(height * 0.16)} ${cx + Math.round(r * 1.35)},${Math.round(height * 0.74)} ${cx},${Math.round(height * 0.60)}" fill="#000" opacity="0.24"/>`
          : shape === 'portrait'
            ? `<rect x="${cx - r * 0.9}" y="${Math.round(height * 0.12)}" width="${r * 1.8}" height="${Math.round(height * 0.52)}" rx="${Math.round(r * 0.9)}" fill="${accent}" opacity="0.86"/>
               <circle cx="${cx}" cy="${Math.round(height * 0.33)}" r="${Math.round(r * 0.44)}" fill="#fff" opacity="0.26"/>
               <rect x="${cx - r * 0.9}" y="${Math.round(height * 0.69)}" width="${r * 1.8}" height="${Math.round(height * 0.16)}" rx="20" fill="#fff" opacity="0.14"/>`
            : `<rect x="${cx - r * 1.25}" y="${cy - r * 1.1}" width="${r * 1.12}" height="${r * 1.12}" rx="18" fill="${accent}" opacity="0.9"/>
               <rect x="${cx + r * 0.13}" y="${cy - r * 1.1}" width="${r * 1.12}" height="${r * 1.12}" rx="${Math.round(r * 0.56)}" fill="#fff" opacity="0.25"/>
               <rect x="${cx - r * 1.25}" y="${cy + r * 0.2}" width="${r * 2.5}" height="${Math.round(r * 0.78)}" rx="18" fill="${accent}" opacity="0.52"/>`

  // Fine architectural hairline optics shown only in the high-res original layer
  // so progressive Lightbox cross-fade reveals genuine optical clarity without jarring shifts.
  const crispLayer = highResDetail
    ? `<g stroke="#ffffff" stroke-opacity="0.14" stroke-width="1" fill="none">
         <line x1="28" y1="28" x2="${width - 28}" y2="28"/>
         <line x1="28" y1="${height - 28}" x2="${width - 28}" y2="${height - 28}"/>
         <circle cx="${cx}" cy="${cy - 12}" r="${Math.round(r * 1.42)}" stroke-dasharray="3 5"/>
         <line x1="${cx}" y1="28" x2="${cx}" y2="${height - 28}" stroke-opacity="0.08"/>
       </g>
       <circle cx="${cx - Math.round(r * 0.72)}" cy="${cy - Math.round(r * 0.68)}" r="3.5" fill="#ffffff" fill-opacity="0.72"/>`
    : ''

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
    <defs>
      <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="${bgStart}"/>
        <stop offset="100%" stop-color="${bgEnd}"/>
      </linearGradient>
    </defs>
    <rect width="${width}" height="${height}" fill="url(#g)"/>
    ${motif}
    ${crispLayer}
    <text x="36" y="${height - 40}" fill="#ffffff" fill-opacity="0.72" font-family="monospace" font-size="${Math.round(Math.max(14, minDim * 0.022))}">${title}</text>
  </svg>`
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
}

/** Kinetic animated SVG simulating a looping GIF artwork (no static thumbnail generated). */
function animatedGifArtwork(): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600" viewBox="0 0 800 600">
    <defs>
      <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="#131B36"/>
        <stop offset="100%" stop-color="#090D19"/>
      </linearGradient>
      <radialGradient id="orb" cx="50%" cy="50%" r="50%">
        <stop offset="0%" stop-color="#B6C4FF" stop-opacity="0.95"/>
        <stop offset="55%" stop-color="#3B6BFF" stop-opacity="0.55"/>
        <stop offset="100%" stop-color="#3B6BFF" stop-opacity="0"/>
      </radialGradient>
      <radialGradient id="amber" cx="50%" cy="50%" r="50%">
        <stop offset="0%" stop-color="#FFDCC2" stop-opacity="0.9"/>
        <stop offset="55%" stop-color="#FF9F43" stop-opacity="0.45"/>
        <stop offset="100%" stop-color="#FF9F43" stop-opacity="0"/>
      </radialGradient>
    </defs>
    <rect width="800" height="600" fill="url(#bg)"/>
    <g stroke="#B6C4FF" stroke-opacity="0.14" fill="none">
      <circle cx="400" cy="290" r="185"/>
      <circle cx="400" cy="290" r="128" stroke-dasharray="6 8"/>
      <circle cx="400" cy="290" r="72"/>
    </g>
    <g>
      <animateTransform attributeName="transform" type="rotate" from="0 400 290" to="360 400 290" dur="9s" repeatCount="indefinite"/>
      <circle cx="400" cy="105" r="78" fill="url(#orb)"/>
      <circle cx="400" cy="105" r="14" fill="#E8EEFF"/>
    </g>
    <g>
      <animateTransform attributeName="transform" type="rotate" from="360 400 290" to="0 400 290" dur="6.5s" repeatCount="indefinite"/>
      <circle cx="528" cy="290" r="64" fill="url(#amber)"/>
      <circle cx="528" cy="290" r="10" fill="#FFE6D0"/>
    </g>
    <circle cx="400" cy="290" r="40" fill="#2754E6" opacity="0.9">
      <animate attributeName="r" values="36;45;36" dur="3.2s" repeatCount="indefinite"/>
    </circle>
    <circle cx="400" cy="290" r="18" fill="#DCE2FF" opacity="0.92"/>
    <text x="32" y="562" fill="#E3E5EC" fill-opacity="0.76" font-family="monospace" font-size="14">KINETIC ORBIT · LOOPING GIF · 800 × 600</text>
  </svg>`
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
}

export const MOCK_ARTWORKS = {
  single: '/studio-still-life.webp',
  singleThumb: '/studio-still-life.webp',
  heroLandscapeOriginal: svgArtwork({
    title: 'ATRIUM DAYLIGHT · 2560 × 1440 ORIGINAL',
    bgStart: '#1A274A',
    bgEnd: '#0D1322',
    accent: '#6D93FF',
    shape: 'arch',
    width: 1600,
    height: 900,
    highResDetail: true,
  }),
  heroLandscapeThumb: svgArtwork({
    title: 'ATRIUM DAYLIGHT · 16:9 STUDY',
    bgStart: '#1A274A',
    bgEnd: '#0D1322',
    accent: '#6D93FF',
    shape: 'arch',
    width: 1280,
    height: 720,
    highResDetail: false,
  }),
  portraitOriginal: svgArtwork({
    title: 'COBALT MONOLITH · 1536 × 2304 ORIGINAL',
    bgStart: '#1B223C',
    bgEnd: '#0E1220',
    accent: '#8BA6FF',
    shape: 'portrait',
    width: 1024,
    height: 1536,
    highResDetail: true,
  }),
  portraitThumb: svgArtwork({
    title: 'COBALT MONOLITH · 2:3 POSTER',
    bgStart: '#1B223C',
    bgEnd: '#0E1220',
    accent: '#8BA6FF',
    shape: 'portrait',
    width: 854,
    height: 1280,
    highResDetail: false,
  }),
  frame1: svgArtwork({
    title: 'FRAME 01 · ARCHITECTURAL STUDY',
    bgStart: '#192647',
    bgEnd: '#0D1322',
    accent: '#6D93FF',
    shape: 'arch',
    width: 1024,
    height: 1024,
    highResDetail: true,
  }),
  frame1Thumb: svgArtwork({
    title: 'FRAME 01 · ARCHITECTURAL STUDY',
    bgStart: '#192647',
    bgEnd: '#0D1322',
    accent: '#6D93FF',
    shape: 'arch',
    width: 1024,
    height: 1024,
    highResDetail: false,
  }),
  frame2: svgArtwork({
    title: 'FRAME 02 · PRISM REFRACTION',
    bgStart: '#1E2A38',
    bgEnd: '#11161E',
    accent: '#F5B73B',
    shape: 'prism',
    width: 1024,
    height: 1024,
    highResDetail: true,
  }),
  frame2Thumb: svgArtwork({
    title: 'FRAME 02 · PRISM REFRACTION',
    bgStart: '#1E2A38',
    bgEnd: '#11161E',
    accent: '#F5B73B',
    shape: 'prism',
    width: 1024,
    height: 1024,
    highResDetail: false,
  }),
  frame3: svgArtwork({
    title: 'FRAME 03 · SOLAR ECLIPSE',
    bgStart: '#2C1814',
    bgEnd: '#140D0B',
    accent: '#FF6B47',
    shape: 'circle',
    width: 1024,
    height: 1024,
    highResDetail: true,
  }),
  frame3Thumb: svgArtwork({
    title: 'FRAME 03 · SOLAR ECLIPSE',
    bgStart: '#2C1814',
    bgEnd: '#140D0B',
    accent: '#FF6B47',
    shape: 'circle',
    width: 1024,
    height: 1024,
    highResDetail: false,
  }),
  frame4: svgArtwork({
    title: 'FRAME 04 · MODULAR FORM',
    bgStart: '#172824',
    bgEnd: '#0C1412',
    accent: '#34D399',
    shape: 'grid',
    width: 1024,
    height: 1024,
    highResDetail: true,
  }),
  frame4Thumb: svgArtwork({
    title: 'FRAME 04 · MODULAR FORM',
    bgStart: '#172824',
    bgEnd: '#0C1412',
    accent: '#34D399',
    shape: 'grid',
    width: 1024,
    height: 1024,
    highResDetail: false,
  }),
  mismatchOriginal: svgArtwork({
    title: 'UPSTREAM SQUARE RETURN · 1024 × 1024',
    bgStart: '#262038',
    bgEnd: '#12101D',
    accent: '#FFB780',
    shape: 'prism',
    width: 1024,
    height: 1024,
    highResDetail: true,
  }),
  mismatchThumb: svgArtwork({
    title: 'UPSTREAM SQUARE RETURN · 1:1',
    bgStart: '#262038',
    bgEnd: '#12101D',
    accent: '#FFB780',
    shape: 'prism',
    width: 1024,
    height: 1024,
    highResDetail: false,
  }),
  animatedGif: animatedGifArtwork(),
  legacy: svgArtwork({
    title: 'ARCHIVE · CERAMIC STILL LIFE (PRE-V7)',
    bgStart: '#211D38',
    bgEnd: '#100E1B',
    accent: '#A78BFA',
    shape: 'arch',
    width: 1360,
    height: 1024,
    highResDetail: true,
  }),
}

export const MOCK_CHANNELS: Channel[] = [
  {
    id: 'ch-shared-openai',
    name: 'OpenAI Studio 官方镜像',
    provider: 'openai-compatible',
    scope: 'shared',
    baseUrl: 'https://api.studio.internal/v1',
    enabled: true,
    hasApiKey: true,
    canManage: false,
    enabledModels: ['gpt-image-2.5-flare', 'gpt-image-1.5', 'gpt-image-1'],
  },
  {
    id: 'ch-shared-gemini',
    name: 'Gemini Banana 集群',
    provider: 'gemini-compatible',
    scope: 'shared',
    baseUrl: 'https://gemini.studio.internal/v1beta',
    enabled: true,
    hasApiKey: true,
    canManage: false,
    enabledModels: ['gemini-nano-banana-2.1', 'gemini-2.5-flash-image'],
  },
  {
    id: 'ch-private-openai',
    name: '我的私有中转站',
    provider: 'openai-compatible',
    scope: 'private',
    baseUrl: 'https://my-relay.example.com/v1',
    enabled: true,
    hasApiKey: true,
    canManage: true,
    enabledModels: ['gpt-image-1.5'],
  },
]

export const MOCK_CATALOG_BY_CHANNEL: Record<string, ModelCatalog> = {
  'ch-shared-openai': {
    models: [
      { id: 'gpt-image-2.5-flare', name: 'GPT Image 2.5 Flare · 推荐' },
      { id: 'gpt-image-1.5', name: 'GPT Image 1.5' },
      { id: 'gpt-image-1', name: 'GPT Image 1' },
    ],
    enabledModels: ['gpt-image-2.5-flare', 'gpt-image-1.5', 'gpt-image-1'],
    updatedAt: '2026-11-18T00:10:00Z',
    error: null,
    stale: false,
    canManage: false,
  },
  'ch-shared-gemini': {
    models: [
      { id: 'gemini-nano-banana-2.1', name: 'Nano Banana 2.1 · 推荐' },
      { id: 'gemini-2.5-flash-image', name: 'Gemini 2.5 Flash Image' },
    ],
    enabledModels: ['gemini-nano-banana-2.1', 'gemini-2.5-flash-image'],
    updatedAt: '2026-11-18T00:10:00Z',
    error: null,
    stale: false,
    canManage: false,
  },
  'ch-private-openai': {
    models: [
      { id: 'gpt-image-1.5', name: 'GPT Image 1.5' },
    ],
    enabledModels: ['gpt-image-1.5'],
    updatedAt: '2026-11-18T00:05:00Z',
    error: null,
    stale: false,
    canManage: true,
  },
}

export const MOCK_TEMPLATES: Template[] = [
  {
    id: 'tpl-editorial',
    name: '建筑摄影 · 16:9 高清',
    provider: 'openai-compatible',
    params: { size: '1536x1024', quality: 'high', outputFormat: 'png', n: 1 },
  },
  {
    id: 'tpl-batch',
    name: '多方案草图 · 4 张 1:1',
    provider: 'openai-compatible',
    params: { size: '1024x1024', quality: 'medium', outputFormat: 'webp', n: 4 },
  },
  {
    id: 'tpl-gemini-poster',
    name: '竖版海报 · 9:16 2K',
    provider: 'gemini-compatible',
    params: { aspectRatio: '9:16', imageSize: '2K', thinkingLevel: 'medium', imageOnly: true },
  },
]

export const MOCK_QUOTA: Quota = {
  date: '2026-11-19',
  limit: 50,
  used: 12,
  remaining: 38,
  configured: true,
  unlimited: false,
}

export interface LabGeneratedImage extends GeneratedImage {
  id: string
  bytes: number
  thumbnailUrl: string | null
  thumbnailBytes?: number | null
  width: number | null
  height: number | null
  retentionDays?: number | null
  expiresAt?: string | null
  mediaCategory?: LabMediaCategory
}

export interface LabGenerateImageResult extends Omit<GenerateImageResult, 'images'> {
  images: LabGeneratedImage[]
}

export interface LabGenerationTask extends Omit<GenerationTask, 'result'> {
  result?: LabGenerateImageResult
}

const EXPIRES_7D_SOON = isoOffset(18 * HOURS)
const EXPIRES_7D_FRESH = isoOffset(6 * DAYS + 15 * HOURS)
const EXPIRES_30D = isoOffset(28 * DAYS)

export const MOCK_TASKS: LabGenerationTask[] = [
  {
    id: 'task-8f2a1c40',
    status: 'succeeded',
    provider: 'gemini-compatible',
    model: 'gemini-nano-banana-2.1',
    prompt: '极简建筑美术馆中庭，清晨低角度阳光穿透磨砂玻璃天窗，地面形成几何光影，中画幅 2K 胶片质感',
    createdAt: isoOffset(-6 * DAYS - 6 * HOURS),
    updatedAt: isoOffset(-6 * DAYS - 6 * HOURS),
    expectedImageCount: 1,
    expectedAspectRatio: '16:9',
    referenceImageCount: 0,
    result: {
      provider: 'gemini-compatible',
      model: 'gemini-nano-banana-2.1',
      createdAt: isoOffset(-6 * DAYS - 6 * HOURS),
      images: [
        {
          id: 'img-hero-2560',
          mimeType: 'image/png',
          url: MOCK_ARTWORKS.heroLandscapeOriginal,
          thumbnailUrl: MOCK_ARTWORKS.heroLandscapeThumb,
          width: 2560,
          height: 1440,
          bytes: Math.round(4.8 * 1024 * 1024),
          thumbnailBytes: 148 * 1024,
          retentionDays: 7,
          expiresAt: EXPIRES_7D_SOON,
          mediaCategory: 'standard',
        },
      ],
    },
  },
  {
    id: 'task-5c9e0b12',
    status: 'succeeded',
    provider: 'openai-compatible',
    model: 'gpt-image-2.5-flare',
    prompt: '四组现代工业设计材质探索：阳极氧化铝、磨砂玻璃与暖白陶瓷的光影构成',
    createdAt: isoOffset(-2 * DAYS),
    updatedAt: isoOffset(-2 * DAYS),
    expectedImageCount: 4,
    expectedAspectRatio: '1:1',
    requestedSize: '1024x1024',
    referenceImageCount: 1,
    result: {
      provider: 'openai-compatible',
      model: 'gpt-image-2.5-flare',
      createdAt: isoOffset(-2 * DAYS),
      images: [
        {
          id: 'img-batch-1',
          mimeType: 'image/png',
          url: MOCK_ARTWORKS.frame1,
          thumbnailUrl: MOCK_ARTWORKS.frame1Thumb,
          width: 1024,
          height: 1024,
          bytes: Math.round(2.42 * 1024 * 1024),
          thumbnailBytes: 112 * 1024,
          retentionDays: 30,
          expiresAt: EXPIRES_30D,
          mediaCategory: 'square',
        },
        {
          id: 'img-batch-2',
          mimeType: 'image/png',
          url: MOCK_ARTWORKS.frame2,
          thumbnailUrl: MOCK_ARTWORKS.frame2Thumb,
          width: 1024,
          height: 1024,
          bytes: Math.round(2.18 * 1024 * 1024),
          thumbnailBytes: 98 * 1024,
          retentionDays: 30,
          expiresAt: EXPIRES_30D,
          mediaCategory: 'square',
        },
        {
          id: 'img-batch-3',
          mimeType: 'image/png',
          url: MOCK_ARTWORKS.frame3,
          thumbnailUrl: MOCK_ARTWORKS.frame3Thumb,
          width: 1024,
          height: 1024,
          bytes: Math.round(2.35 * 1024 * 1024),
          thumbnailBytes: 106 * 1024,
          retentionDays: 30,
          expiresAt: EXPIRES_30D,
          mediaCategory: 'square',
        },
        {
          id: 'img-batch-4',
          mimeType: 'image/png',
          url: MOCK_ARTWORKS.frame4,
          thumbnailUrl: MOCK_ARTWORKS.frame4Thumb,
          width: 1024,
          height: 1024,
          bytes: Math.round(2.09 * 1024 * 1024),
          thumbnailBytes: 94 * 1024,
          retentionDays: 30,
          expiresAt: EXPIRES_30D,
          mediaCategory: 'square',
        },
      ],
    },
  },
  {
    id: 'task-size-warn-01',
    status: 'succeeded',
    provider: 'openai-compatible',
    model: 'gpt-image-1.5',
    prompt: '玻璃棱镜在暗房中折射出暖琥珀与钴蓝光斑（请求 1536×1024，上游实际返回 1024×1024）',
    createdAt: isoOffset(-9 * HOURS),
    updatedAt: isoOffset(-9 * HOURS),
    expectedImageCount: 1,
    expectedAspectRatio: '4:3',
    requestedSize: '1536x1024',
    referenceImageCount: 0,
    result: {
      provider: 'openai-compatible',
      model: 'gpt-image-1.5',
      createdAt: isoOffset(-9 * HOURS),
      images: [
        {
          id: 'img-size-mismatch',
          mimeType: 'image/png',
          url: MOCK_ARTWORKS.mismatchOriginal,
          thumbnailUrl: MOCK_ARTWORKS.mismatchThumb,
          width: 1024,
          height: 1024,
          bytes: Math.round(3.15 * 1024 * 1024),
          thumbnailBytes: 116 * 1024,
          retentionDays: 7,
          expiresAt: EXPIRES_7D_FRESH,
          mediaCategory: 'mismatch',
        },
      ],
    },
  },
  {
    id: 'task-gif-loop-01',
    status: 'succeeded',
    provider: 'gemini-compatible',
    model: 'gemini-nano-banana-2.1',
    prompt: '深蓝展厅中的动态光轨装置，双星环绕缓慢旋转的极简动效循环（GIF 动图直出）',
    createdAt: isoOffset(-5 * HOURS),
    updatedAt: isoOffset(-5 * HOURS),
    expectedImageCount: 1,
    expectedAspectRatio: '4:3',
    referenceImageCount: 0,
    result: {
      provider: 'gemini-compatible',
      model: 'gemini-nano-banana-2.1',
      createdAt: isoOffset(-5 * HOURS),
      images: [
        {
          id: 'img-gif-loop',
          mimeType: 'image/gif',
          url: MOCK_ARTWORKS.animatedGif,
          thumbnailUrl: null,
          thumbnailBytes: null,
          width: 800,
          height: 600,
          bytes: Math.round(2.12 * 1024 * 1024),
          retentionDays: 30,
          expiresAt: EXPIRES_30D,
          mediaCategory: 'animated',
        },
      ],
    },
  },
  {
    id: 'task-legacy-01',
    status: 'succeeded',
    provider: 'gemini-compatible',
    model: 'gemini-nano-banana-2.1',
    prompt: '宋代青瓷茶具与粗陶托盘静物研究，柔和窗侧光（升级前存量旧图，无缩略图与宽高元数据）',
    createdAt: isoOffset(-45 * DAYS),
    updatedAt: isoOffset(-45 * DAYS),
    expectedImageCount: 1,
    expectedAspectRatio: '4:3',
    referenceImageCount: 0,
    result: {
      provider: 'gemini-compatible',
      model: 'gemini-nano-banana-2.1',
      createdAt: isoOffset(-45 * DAYS),
      // Deliberately omit retentionDays/expiresAt and set thumbnailUrl/width/height to null
      images: [
        {
          id: 'img-legacy-01',
          mimeType: 'image/png',
          url: MOCK_ARTWORKS.legacy,
          thumbnailUrl: null,
          thumbnailBytes: null,
          width: null,
          height: null,
          bytes: Math.round(1.62 * 1024 * 1024),
          mediaCategory: 'legacy',
        },
      ],
    },
  },
  {
    id: 'task-3d71a904',
    status: 'running',
    provider: 'gemini-compatible',
    model: 'gemini-nano-banana-2.1',
    prompt: '雨夜东京街角书店橱窗，暖色台灯与湿润沥青地面反光，35mm 纪实摄影',
    createdAt: isoOffset(-1 * HOURS),
    updatedAt: isoOffset(-1 * HOURS),
    expectedImageCount: 2,
    expectedAspectRatio: '3:4',
    referenceImageCount: 0,
  },
  {
    id: 'task-1a04f881',
    status: 'failed',
    provider: 'openai-compatible',
    model: 'gpt-image-1',
    prompt: '高饱和度赛博霓虹商业海报设计',
    createdAt: isoOffset(-3 * HOURS),
    updatedAt: isoOffset(-3 * HOURS),
    expectedImageCount: 1,
    expectedAspectRatio: '9:16',
    requestedSize: '1024x1792',
    error: {
      code: 'RATE_LIMIT',
      message: '上游渠道并发或额度暂时受限（HTTP 429）',
      retryable: true,
    },
  },
]

export const MOCK_PROMPT_PRESETS = [
  {
    label: '建筑光影静物',
    prompt: '极简建筑美术馆中庭，清晨低角度阳光穿透磨砂玻璃天窗，地面形成几何光影，中画幅胶片质感',
  },
  {
    label: '工业材质构成',
    prompt: '四组现代工业设计材质探索：拉丝阳极氧化铝、半透磨砂亚克力与温润陶瓷在柔和棚拍光下的构图',
  },
  {
    label: '微缩生态装置',
    prompt: '透明玻璃容器内的微缩苔藓森林与微型悬浮步道，微距景深，冷暖对比工作室照明',
  },
]

/** Top-level default retention policy returned by GET /api/gallery */
export const MOCK_GALLERY_RETENTION_DAYS: number | null = 7

/** Public gallery item contract (no bucket / local / fallback source exposed to regular users). */
export interface MockGalleryItem {
  key: string
  taskId: string
  url: string
  thumbnailUrl: string | null
  width: number | null
  height: number | null
  mimeType: string
  prompt: string
  model: string
  createdAt: string
  bytes: number
  /** Internal lab reference for demonstrating thumbnail byte savings; never exposed in user stats. */
  thumbnailBytes?: number | null
  dimensions?: string
  groupCount: number
  retentionDays?: number | null
  expiresAt?: string | null
  mediaCategory: LabMediaCategory
}

export const MOCK_GALLERY_ITEMS: MockGalleryItem[] = [
  {
    key: 'srv-1',
    taskId: 'task-8f2a1c40',
    url: MOCK_ARTWORKS.heroLandscapeOriginal,
    thumbnailUrl: MOCK_ARTWORKS.heroLandscapeThumb,
    width: 2560,
    height: 1440,
    mimeType: 'image/png',
    prompt: '极简建筑美术馆中庭，清晨低角度阳光穿透磨砂玻璃天窗，地面形成几何光影，中画幅 2K 胶片质感',
    model: 'gemini-nano-banana-2.1',
    createdAt: isoOffset(-6 * DAYS - 6 * HOURS),
    bytes: Math.round(4.8 * 1024 * 1024),
    thumbnailBytes: 148 * 1024,
    dimensions: '2560 × 1440',
    groupCount: 1,
    retentionDays: 7,
    expiresAt: EXPIRES_7D_SOON,
    mediaCategory: 'standard',
  },
  {
    key: 'srv-photo',
    taskId: 'task-photo-02',
    url: MOCK_ARTWORKS.single,
    thumbnailUrl: MOCK_ARTWORKS.singleThumb,
    width: 1536,
    height: 1024,
    mimeType: 'image/webp',
    prompt: '薰衣草紫圆柱底座上的雕塑感剥皮香蕉静物摄影，柔和工作室斜侧光与细腻阴影',
    model: 'gpt-image-2.5-flare',
    createdAt: isoOffset(-1 * DAYS - 3 * HOURS),
    bytes: Math.round(3.42 * 1024 * 1024),
    thumbnailBytes: 128 * 1024,
    dimensions: '1536 × 1024',
    groupCount: 1,
    retentionDays: 7,
    expiresAt: EXPIRES_7D_FRESH,
    mediaCategory: 'standard',
  },
  {
    key: 'srv-portrait',
    taskId: 'task-portrait-09',
    url: MOCK_ARTWORKS.portraitOriginal,
    thumbnailUrl: MOCK_ARTWORKS.portraitThumb,
    width: 1536,
    height: 2304,
    mimeType: 'image/png',
    prompt: '钴蓝石材雕塑立柱与柔和漫反射工作室布光，竖版展览海报构图',
    model: 'gemini-nano-banana-2.1',
    createdAt: isoOffset(-14 * HOURS),
    bytes: Math.round(4.18 * 1024 * 1024),
    thumbnailBytes: 136 * 1024,
    dimensions: '1536 × 2304',
    groupCount: 1,
    retentionDays: 30,
    expiresAt: EXPIRES_30D,
    mediaCategory: 'portrait',
  },
  {
    key: 'srv-gif',
    taskId: 'task-gif-loop-01',
    url: MOCK_ARTWORKS.animatedGif,
    thumbnailUrl: null,
    width: 800,
    height: 600,
    mimeType: 'image/gif',
    prompt: '深蓝展厅中的动态光轨装置，双星环绕缓慢旋转的极简动效循环',
    model: 'gemini-nano-banana-2.1',
    createdAt: isoOffset(-5 * HOURS),
    bytes: Math.round(2.12 * 1024 * 1024),
    thumbnailBytes: null,
    dimensions: '800 × 600',
    groupCount: 1,
    retentionDays: 30,
    expiresAt: EXPIRES_30D,
    mediaCategory: 'animated',
  },
  {
    key: 'srv-2',
    taskId: 'task-5c9e0b12',
    url: MOCK_ARTWORKS.frame1,
    thumbnailUrl: MOCK_ARTWORKS.frame1Thumb,
    width: 1024,
    height: 1024,
    mimeType: 'image/png',
    prompt: '四组现代工业设计材质探索：阳极氧化铝、磨砂玻璃与暖白陶瓷的光影构成',
    model: 'gpt-image-2.5-flare',
    createdAt: isoOffset(-2 * DAYS),
    bytes: Math.round(2.42 * 1024 * 1024),
    thumbnailBytes: 112 * 1024,
    dimensions: '1024 × 1024',
    groupCount: 4,
    retentionDays: 30,
    expiresAt: EXPIRES_30D,
    mediaCategory: 'square',
  },
  {
    key: 'srv-3',
    taskId: 'task-5c9e0b12',
    url: MOCK_ARTWORKS.frame2,
    thumbnailUrl: MOCK_ARTWORKS.frame2Thumb,
    width: 1024,
    height: 1024,
    mimeType: 'image/png',
    prompt: '四组现代工业设计材质探索：阳极氧化铝、磨砂玻璃与暖白陶瓷的光影构成',
    model: 'gpt-image-2.5-flare',
    createdAt: isoOffset(-2 * DAYS),
    bytes: Math.round(2.18 * 1024 * 1024),
    thumbnailBytes: 98 * 1024,
    dimensions: '1024 × 1024',
    groupCount: 4,
    retentionDays: 30,
    expiresAt: EXPIRES_30D,
    mediaCategory: 'square',
  },
  {
    key: 'srv-4',
    taskId: 'task-5c9e0b12',
    url: MOCK_ARTWORKS.frame3,
    thumbnailUrl: MOCK_ARTWORKS.frame3Thumb,
    width: 1024,
    height: 1024,
    mimeType: 'image/png',
    prompt: '四组现代工业设计材质探索：阳极氧化铝、磨砂玻璃与暖白陶瓷的光影构成',
    model: 'gpt-image-2.5-flare',
    createdAt: isoOffset(-2 * DAYS),
    bytes: Math.round(2.35 * 1024 * 1024),
    thumbnailBytes: 106 * 1024,
    dimensions: '1024 × 1024',
    groupCount: 4,
    retentionDays: 30,
    expiresAt: EXPIRES_30D,
    mediaCategory: 'square',
  },
  {
    key: 'srv-5',
    taskId: 'task-5c9e0b12',
    url: MOCK_ARTWORKS.frame4,
    thumbnailUrl: MOCK_ARTWORKS.frame4Thumb,
    width: 1024,
    height: 1024,
    mimeType: 'image/png',
    prompt: '四组现代工业设计材质探索：阳极氧化铝、磨砂玻璃与暖白陶瓷的光影构成',
    model: 'gpt-image-2.5-flare',
    createdAt: isoOffset(-2 * DAYS),
    bytes: Math.round(2.09 * 1024 * 1024),
    thumbnailBytes: 94 * 1024,
    dimensions: '1024 × 1024',
    groupCount: 4,
    retentionDays: 30,
    expiresAt: EXPIRES_30D,
    mediaCategory: 'square',
  },
  {
    key: 'srv-6',
    taskId: 'task-legacy-01',
    url: MOCK_ARTWORKS.legacy,
    thumbnailUrl: null,
    width: null,
    height: null,
    mimeType: 'image/png',
    prompt: '宋代青瓷茶具与粗陶托盘静物研究，柔和窗侧光（升级前存量作品，无缩略图与宽高元数据）',
    model: 'gemini-nano-banana-2.1',
    createdAt: isoOffset(-45 * DAYS),
    bytes: Math.round(1.62 * 1024 * 1024),
    thumbnailBytes: null,
    groupCount: 1,
    retentionDays: null,
    expiresAt: null,
    mediaCategory: 'legacy',
  },
]

export const MOCK_ADMIN_USERS: AdminUser[] = [
  { id: 'u-admin', username: 'leon', role: 'ADMIN', mustChangePassword: false, enabled: true, dailyLimit: -1, createdAt: '2026-11-01T08:00:00Z' },
  { id: 'u-2', username: 'designer.mei', role: 'USER', mustChangePassword: false, enabled: true, dailyLimit: 80, createdAt: '2026-11-04T11:30:00Z' },
  { id: 'u-3', username: 'studio.guest', role: 'USER', mustChangePassword: true, enabled: true, dailyLimit: null, createdAt: '2026-11-12T09:15:00Z' },
  { id: 'u-4', username: 'archived.user', role: 'USER', mustChangePassword: false, enabled: false, dailyLimit: 0, createdAt: '2026-10-20T16:40:00Z' },
]

export const MOCK_INVITES: Invite[] = [
  { id: 'inv-1', code: 'STUDIO-2026-OPEN', enabled: true, createdAt: '2026-11-01T08:00:00Z', registrationCount: 14 },
  { id: 'inv-2', code: 'BETA-DESIGN-TEAM', enabled: true, createdAt: '2026-11-10T10:00:00Z', registrationCount: 6 },
  { id: 'inv-3', code: 'OLD-TEMP-ACCESS', enabled: false, createdAt: '2026-10-15T12:00:00Z', registrationCount: 3 },
]

export const MOCK_ADMIN_SETTINGS: Settings = {
  defaultDailyLimit: 50,
  globalConcurrency: 2,
  perUserConcurrency: 1,
  queueLimit: 100,
}

export const MOCK_ADMIN_USAGE: Usage = {
  users: [
    { userId: 'u-admin', username: 'leon', total: 64, succeeded: 60, failed: 3, active: 1 },
    { userId: 'u-2', username: 'designer.mei', total: 42, succeeded: 39, failed: 3, active: 0 },
    { userId: 'u-3', username: 'studio.guest', total: 9, succeeded: 8, failed: 1, active: 0 },
  ],
  channels: [
    { channelId: 'ch-shared-openai', name: 'OpenAI Studio 官方镜像', total: 78, succeeded: 74, failed: 4, active: 0 },
    { channelId: 'ch-shared-gemini', name: 'Gemini Banana 集群', total: 37, succeeded: 33, failed: 3, active: 1 },
  ],
  tasks: [
    { id: 'task-3d71a904', userId: 'u-admin', username: 'leon', channelId: 'ch-shared-gemini', status: 'running', createdAt: '2026-11-18T00:25:00Z' },
    { id: 'task-8f2a1c40', userId: 'u-admin', username: 'leon', channelId: 'ch-shared-openai', status: 'succeeded', createdAt: '2026-11-18T00:18:00Z' },
    { id: 'task-5c9e0b12', userId: 'u-2', username: 'designer.mei', channelId: 'ch-shared-openai', status: 'succeeded', createdAt: '2026-11-18T00:12:00Z' },
    { id: 'task-1a04f881', userId: 'u-3', username: 'studio.guest', channelId: 'ch-shared-openai', status: 'failed', createdAt: '2026-11-17T23:52:00Z' },
  ],
}

/* ==========================================================================
   ADMIN STORAGE & CLOUDFLARE R2 BUCKETS (/api/admin/storage/*)
   ========================================================================== */

export type {
  BucketJurisdiction,
  CloudflareUsageStatus,
  R2BucketInfo,
  StorageSettings as StorageSettingsContract,
  BucketUsage as BucketUsageContract,
}

export const MOCK_STORAGE_SETTINGS: StorageSettings = {
  activeBucketId: 'bkt-00000001-4a2b-4c3d-8e1f-000000000001',
  retentionDays: 7,
}

export const MOCK_R2_BUCKETS: R2BucketInfo[] = [
  {
    id: 'bkt-00000001-4a2b-4c3d-8e1f-000000000001',
    accountId: '9f8e7d6c5b4a3210fedcba9876543210',
    bucketName: 'nanobanana-prod-media',
    jurisdiction: 'default',
    hasAccessKeyId: true,
    hasSecretAccessKey: true,
    hasAnalyticsToken: true,
  },
  {
    id: 'bkt-00000002-4a2b-4c3d-8e1f-000000000002',
    accountId: '9f8e7d6c5b4a3210fedcba9876543210',
    bucketName: 'studio-eu-archive',
    jurisdiction: 'eu',
    hasAccessKeyId: true,
    hasSecretAccessKey: true,
    hasAnalyticsToken: false,
  },
  {
    id: 'bkt-00000003-4a2b-4c3d-8e1f-000000000003',
    accountId: '11223344556677889900aabbccddeeff',
    bucketName: 'r2-staging-verify',
    jurisdiction: 'default',
    hasAccessKeyId: true,
    hasSecretAccessKey: true,
    hasAnalyticsToken: true,
  },
  {
    id: 'bkt-00000004-4a2b-4c3d-8e1f-000000000004',
    accountId: 'a1b2c3d4e5f60718293a4b5c6d7e8f90',
    bucketName: 'nanobanana-cold-spare',
    jurisdiction: 'fedramp',
    hasAccessKeyId: true,
    hasSecretAccessKey: true,
    hasAnalyticsToken: true,
  },
]

export const MOCK_BUCKET_USAGE: Record<string, BucketUsage> = {
  'bkt-00000001-4a2b-4c3d-8e1f-000000000001': {
    // application.totalBytes includes originals + .thumb.webp; imageCount counts original artworks only
    application: { imageCount: 48, totalBytes: 129_640_000 },
    cloudflare: {
      status: 'available',
      payloadBytes: 132_450_000,
      metadataBytes: 612_400,
      objectCount: 92,
      sampledAt: isoOffset(-3 * HOURS),
    },
  },
  'bkt-00000002-4a2b-4c3d-8e1f-000000000002': {
    application: { imageCount: 12, totalBytes: 32_580_000 },
    cloudflare: {
      status: 'not_configured',
      payloadBytes: null,
      metadataBytes: null,
      objectCount: null,
      sampledAt: null,
    },
  },
  'bkt-00000003-4a2b-4c3d-8e1f-000000000003': {
    application: { imageCount: 0, totalBytes: 0 },
    cloudflare: {
      status: 'forbidden',
      payloadBytes: null,
      metadataBytes: null,
      objectCount: null,
      sampledAt: null,
    },
  },
  'bkt-00000004-4a2b-4c3d-8e1f-000000000004': {
    application: { imageCount: 0, totalBytes: 0 },
    cloudflare: {
      status: 'no_data',
      payloadBytes: null,
      metadataBytes: null,
      objectCount: null,
      sampledAt: null,
    },
  },
}

/**
 * Even when `application.imageCount === 0` (see bkt-00000003), the backend can
 * still reject DELETE with HTTP 409 because of pending deletions or in-flight
 * uncertain writes waiting for a ~1-day re-verification pass.
 */
export const MOCK_BUCKET_DELETE_BLOCK_REASONS: Record<string, string> = {
  'bkt-00000002-4a2b-4c3d-8e1f-000000000002':
    '这个桶里还有 12 张未过期图片（含缩略图），暂时不能删。',
  'bkt-00000003-4a2b-4c3d-8e1f-000000000003':
    '虽然有效图片数为 0，但还有待清理的旧文件或未确认任务（含缩略图复删记录），暂时不能删。',
}

/* ==========================================================================
   ADMIN OPERATIONAL ISSUES (/api/admin/issues/*)
   ========================================================================== */

export type {
  AdminIssueKind,
  AdminIssueStatus,
  AdminIssueErrorCode,
  AdminIssue as AdminIssueRecord,
}

export const MOCK_ADMIN_ISSUES: AdminIssue[] = [
  {
    id: 'iss-10000000-4a2b-4c3d-8e1f-000000000000',
    kind: 'THUMBNAIL_FAILED',
    taskId: '8f2a1c40-7b30-4e92-910a-000000000099',
    ownerId: 'u-2',
    channelId: 'ch-shared-gemini',
    bucketId: 'bkt-00000001-4a2b-4c3d-8e1f-000000000001',
    errorCode: 'STORAGE',
    status: 'open',
    occurrences: 3,
    firstSeen: LAB_NOW_MS - 50 * 60_000,
    lastSeen: LAB_NOW_MS - 6 * 60_000,
    impact: '缩略图生成或保存失败，图库将显示原图。',
    advice: '检查 WebP 编码工具、资源限制及存储可用性。',
  },
  {
    id: 'iss-10000001-4a2b-4c3d-8e1f-000000000001',
    kind: 'R2_FALLBACK',
    taskId: '8f2a1c40-7b30-4e92-910a-000000000101',
    ownerId: 'u-2',
    channelId: 'ch-shared-openai',
    bucketId: 'bkt-00000001-4a2b-4c3d-8e1f-000000000001',
    errorCode: 'NETWORK',
    status: 'open',
    occurrences: 4,
    firstSeen: LAB_NOW_MS - 3 * HOURS,
    lastSeen: LAB_NOW_MS - 14 * 60_000,
    impact: '对象存储不可用，已尝试使用备用存储。',
    advice: '检查对象存储配置和可用性，确认备用存储容量。',
  },
  {
    id: 'iss-10000002-4a2b-4c3d-8e1f-000000000002',
    kind: 'IMAGE_DELETE_FAILED',
    taskId: null,
    ownerId: 'u-3',
    channelId: null,
    bucketId: 'bkt-00000003-4a2b-4c3d-8e1f-000000000003',
    errorCode: 'AUTH',
    status: 'open',
    occurrences: 11,
    firstSeen: LAB_NOW_MS - 2 * DAYS,
    lastSeen: LAB_NOW_MS - 42 * 60_000,
    impact: '图片清理未完成，可能残留存储数据。',
    advice: '检查存储权限和连接，保留并重试清理任务。',
  },
  {
    id: 'iss-10000003-4a2b-4c3d-8e1f-000000000003',
    kind: 'GENERATION_FAILED',
    taskId: '1a04f881-2d11-4099-a2bc-000000000202',
    ownerId: 'u-3',
    channelId: 'ch-shared-openai',
    bucketId: null,
    errorCode: 'RATE_LIMIT',
    status: 'open',
    occurrences: 3,
    firstSeen: LAB_NOW_MS - 5 * HOURS,
    lastSeen: LAB_NOW_MS - 1 * HOURS,
    impact: '生成任务未完成，可能已经产生上游费用。',
    advice: '检查渠道及任务状态，确认费用后再手动重试。',
  },
  {
    id: 'iss-10000004-4a2b-4c3d-8e1f-000000000004',
    kind: 'IMAGE_READ_FAILED',
    taskId: '5c9e0b12-901a-4b11-8011-000000000303',
    ownerId: 'u-2',
    channelId: 'ch-shared-gemini',
    bucketId: 'bkt-00000002-4a2b-4c3d-8e1f-000000000002',
    errorCode: 'STORAGE',
    status: 'resolved',
    occurrences: 2,
    firstSeen: LAB_NOW_MS - 6 * DAYS,
    lastSeen: LAB_NOW_MS - 5 * DAYS,
    impact: '已保存图片暂时无法读取。',
    advice: '检查存储连接、权限和文件完整性。',
  },
  {
    id: 'iss-10000005-4a2b-4c3d-8e1f-000000000005',
    kind: 'IMAGE_WRITE_FAILED',
    taskId: '9c1e3a77-5541-4c22-9100-000000000404',
    ownerId: 'u-admin',
    channelId: 'ch-shared-openai',
    bucketId: 'bkt-00000001-4a2b-4c3d-8e1f-000000000001',
    errorCode: 'STORAGE',
    status: 'resolved',
    occurrences: 1,
    firstSeen: LAB_NOW_MS - 12 * DAYS,
    lastSeen: LAB_NOW_MS - 12 * DAYS,
    impact: '生成图片未能完整保存。',
    advice: '检查存储空间、权限和连接，确认费用后再手动重试。',
  },
]
