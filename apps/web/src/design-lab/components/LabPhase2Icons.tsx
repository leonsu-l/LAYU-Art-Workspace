import type { SVGProps } from 'react'

export type Phase2IconName =
  | 'branch'
  | 'maximize'
  | 'panel-close'
  | 'panel-open'
  | 'upload'
  | 'images'
  | 'chevron-left'
  | 'chevron-right'
  | 'zoom-in'
  | 'zoom-out'
  | 'fit'
  | 'reuse'
  | 'link'
  | 'shield-clock'
  | 'search'
  | 'arrow-up'
  | 'arrow-down'
  | 'ghost'
  | 'play'

interface Phase2IconProps extends SVGProps<SVGSVGElement> {
  name: Phase2IconName
  size?: number
}

const PATHS: Record<Phase2IconName, React.ReactNode> = {
  branch: (
    <>
      <circle cx="6" cy="6" r="2.5" />
      <circle cx="6" cy="18" r="2.5" />
      <circle cx="18" cy="12" r="2.5" />
      <path d="M6 8.5v7M8.5 6h2.5a4 4 0 0 1 4 4v.5a1.5 1.5 0 0 0 1.5 1.5" />
    </>
  ),
  maximize: (
    <>
      <path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7" />
    </>
  ),
  'panel-close': (
    <>
      <rect x="3" y="4" width="18" height="16" rx="3" />
      <path d="M15 4v16M9 9l3 3-3 3" />
    </>
  ),
  'panel-open': (
    <>
      <rect x="3" y="4" width="18" height="16" rx="3" />
      <path d="M15 4v16M11 9l-3 3 3 3" />
    </>
  ),
  upload: (
    <>
      <path d="M12 16V4m-5 5 5-5 5 5M4 16v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3" />
    </>
  ),
  images: (
    <>
      <rect x="3" y="5" width="14" height="14" rx="2.5" />
      <circle cx="7.5" cy="9.5" r="1.2" />
      <path d="m17 14-3.5-3.5L6.5 19" />
      <path d="M8 3h10.5A2.5 2.5 0 0 1 21 5.5V16" />
    </>
  ),
  'chevron-left': <path d="m15 6-6 6 6 6" />,
  'chevron-right': <path d="m9 6 6 6-6 6" />,
  'zoom-in': (
    <>
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-3.8-3.8M11 8v6M8 11h6" />
    </>
  ),
  'zoom-out': (
    <>
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-3.8-3.8M8 11h6" />
    </>
  ),
  fit: (
    <>
      <path d="M4 9V6a2 2 0 0 1 2-2h3M15 4h3a2 2 0 0 1 2 2v3M20 15v3a2 2 0 0 1-2 2h-3M9 20H6a2 2 0 0 1-2-2v-3" />
      <circle cx="12" cy="12" r="2" />
    </>
  ),
  reuse: (
    <>
      <path d="M4 12a8 8 0 0 1 13.7-5.6L20 8.5M20 4v4.5h-4.5" />
      <path d="M20 12a8 8 0 0 1-13.7 5.6L4 15.5M4 20v-4.5h4.5" />
    </>
  ),
  link: (
    <>
      <path d="M10 13a5 5 0 0 0 7.1.2l2.1-2.1a5 5 0 0 0-7.1-7.1L10.8 5.3" />
      <path d="M14 11a5 5 0 0 0-7.1-.2l-2.1 2.1a5 5 0 0 0 7.1 7.1l1.3-1.3" />
    </>
  ),
  'shield-clock': (
    <>
      <path d="M12 3 5 6v6c0 4.5 3.1 7.7 7 9 3.9-1.3 7-4.5 7-9V6l-7-3Z" />
      <path d="M12 8v4l2.5 1.5" />
    </>
  ),
  search: (
    <>
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-4.2-4.2" />
    </>
  ),
  'arrow-up': <path d="M12 19V5m-5 5 5-5 5 5" />,
  'arrow-down': <path d="M12 5v14m-5-5 5 5 5-5" />,
  ghost: (
    <>
      <path d="M6 19V10a6 6 0 1 1 12 0v9l-2.2-1.8-1.8 1.8-2-1.8-2 1.8-1.8-1.8L6 19Z" />
      <circle cx="10" cy="10.5" r="0.8" fill="currentColor" />
      <circle cx="14" cy="10.5" r="0.8" fill="currentColor" />
    </>
  ),
  play: <path d="m7 5 12 7-12 7V5Z" />,
}

export function Phase2Icon({ name, size = 16, ...props }: Phase2IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.65"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...props}
    >
      {PATHS[name]}
    </svg>
  )
}
