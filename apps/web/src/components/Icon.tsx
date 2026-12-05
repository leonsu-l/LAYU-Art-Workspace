import type { SVGProps } from 'react'

type IconName =
  | 'sparkles'
  | 'grid'
  | 'arrow-up-right'
  | 'arrow-right'
  | 'chevron-down'
  | 'chevron-left'
  | 'chevron-right'
  | 'settings'
  | 'image'
  | 'images'
  | 'upload'
  | 'download'
  | 'trash'
  | 'close'
  | 'check'
  | 'copy'
  | 'eye'
  | 'eye-off'
  | 'plus'
  | 'arrow-left'
  | 'arrow-up'
  | 'arrow-down'
  | 'folder'
  | 'loader'
  | 'shield'
  | 'shield-clock'
  | 'sliders'
  | 'banana'
  | 'film'
  | 'sun'
  | 'moon'
  | 'monitor'
  | 'alert-circle'
  | 'branch'
  | 'maximize'
  | 'panel-close'
  | 'panel-open'
  | 'zoom-in'
  | 'zoom-out'
  | 'fit'
  | 'reuse'
  | 'search'
  | 'ghost'

interface IconProps extends SVGProps<SVGSVGElement> {
  name: IconName
  size?: number
}

const paths: Record<IconName, React.ReactNode> = {
  sparkles: <><path d="m12 3 2.4 6.6L21 12l-6.6 2.4L12 21l-2.4-6.6L3 12l6.6-2.4L12 3Z" /><path d="M20 2v4M18 4h4" /></>,
  grid: <><rect x="3.5" y="3.5" width="6" height="6" rx="1.5" /><rect x="14.5" y="3.5" width="6" height="6" rx="1.5" /><rect x="3.5" y="14.5" width="6" height="6" rx="1.5" /><rect x="14.5" y="14.5" width="6" height="6" rx="1.5" /></>,
  'arrow-up-right': <path d="M6 18 18 6M6 6h12v12" />,
  'arrow-right': <path d="M4 12h16m-6-6 6 6-6 6" />,
  'arrow-left': <path d="M20 12H4m6-6-6 6 6 6" />,
  'chevron-down': <path d="m6 9 6 6 6-6" />,
  'chevron-left': <path d="m15 6-6 6 6 6" />,
  'chevron-right': <path d="m9 6 6 6-6 6" />,
  settings: <><path d="m9 3-.5 3-2.5 1-2.5-1.5L1.5 9l2.5 2v2l-2.5 2 2 3.5L6 17l2.5 1 .5 3h4l.5-3 2.5-1 2.5 1.5 2-3.5-2.5-2v-2l2.5-2-2-3.5L16 7l-2.5-1-.5-3Z" /><circle cx="11" cy="12" r="3" /></>,
  image: <><rect x="3" y="3" width="18" height="18" rx="3" /><circle cx="8.5" cy="8.5" r="1.5" /><path d="m21 15-5-5L5 21" /></>,
  images: <><rect x="3" y="5" width="14" height="14" rx="2.5" /><circle cx="7.5" cy="9.5" r="1.2" /><path d="m17 14-3.5-3.5L6.5 19" /><path d="M8 3h10.5A2.5 2.5 0 0 1 21 5.5V16" /></>,
  upload: <path d="M12 16V4m-5 5 5-5 5 5M4 16v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3" />,
  download: <><path d="M12 3v12m-5-5 5 5 5-5M4 16v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4" /></>,
  trash: <><path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7" /></>,
  close: <path d="m6 6 12 12M6 18 18 6" />,
  check: <path d="m5 12 4 4L19 6" />,
  copy: <><rect x="8" y="8" width="12" height="13" rx="2" /><path d="M16 8V3H3v13h5" /></>,
  eye: <><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z" /><circle cx="12" cy="12" r="3" /></>,
  'eye-off': <><path d="m3 3 18 18M10 5.2a13 13 0 0 1 2-.2c6.5 0 10 7 10 7a18 18 0 0 1-3 4M6 6C3.5 8.3 2 12 2 12s3.5 7 10 7c1.8 0 3.4-.5 4.7-1.2" /></>,
  plus: <path d="M12 5v14M5 12h14" />,
  'arrow-up': <path d="M12 19V5m-5 5 5-5 5 5" />,
  'arrow-down': <path d="M12 5v14m-5-5 5 5 5-5" />,
  folder: <path d="M3 7V5a2 2 0 0 1 2-2h5l3 3h6a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z" />,
  loader: <path d="M21 12a9 9 0 1 1-9-9" />,
  shield: <><path d="m12 3 8 3v6c0 5-8 9-8 9s-8-4-8-9V6l8-3Z" /><path d="m8 12 3 3 5-6" /></>,
  'shield-clock': <><path d="M12 3 5 6v6c0 4.5 3.1 7.7 7 9 3.9-1.3 7-4.5 7-9V6l-7-3Z" /><path d="M12 8v4l2.5 1.5" /></>,
  sliders: <><path d="M4 7h7m4 0h5M4 17h3m4 0h9" /><circle cx="13" cy="7" r="2" /><circle cx="9" cy="17" r="2" /></>,
  banana: <><path d="M18 3c2 8-3 15-12 14C11 23 23 17 21 7l-1-4Z" /><path d="M18 3c0 6-5 10-12 10l-2 2 2 2M17 5l-1-2" /></>,
  film: <><rect x="2.5" y="4.5" width="19" height="15" rx="2" /><path d="M7 4.5v15M17 4.5v15" /><path d="M4.5 8.5h.01M4.5 12h.01M4.5 15.5h.01M19.5 8.5h.01M19.5 12h.01M19.5 15.5h.01" /></>,
  sun: <><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" /></>,
  moon: <path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" />,
  monitor: <><rect x="2" y="3" width="20" height="14" rx="2" /><path d="M8 21h8M12 17v4" /></>,
  'alert-circle': <><circle cx="12" cy="12" r="9" /><path d="M12 8v4M12 16h.01" /></>,
  branch: <><circle cx="6" cy="6" r="2.5" /><circle cx="6" cy="18" r="2.5" /><circle cx="18" cy="12" r="2.5" /><path d="M6 8.5v7M8.5 6h2.5a4 4 0 0 1 4 4v.5a1.5 1.5 0 0 0 1.5 1.5" /></>,
  maximize: <path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7" />,
  'panel-close': <><rect x="3" y="4" width="18" height="16" rx="3" /><path d="M15 4v16M9 9l3 3-3 3" /></>,
  'panel-open': <><rect x="3" y="4" width="18" height="16" rx="3" /><path d="M15 4v16M11 9l-3 3 3 3" /></>,
  'zoom-in': <><circle cx="11" cy="11" r="7" /><path d="m20 20-3.8-3.8M11 8v6M8 11h6" /></>,
  'zoom-out': <><circle cx="11" cy="11" r="7" /><path d="m20 20-3.8-3.8M8 11h6" /></>,
  fit: <><path d="M4 9V6a2 2 0 0 1 2-2h3M15 4h3a2 2 0 0 1 2 2v3M20 15v3a2 2 0 0 1-2 2h-3M9 20H6a2 2 0 0 1-2-2v-3" /><circle cx="12" cy="12" r="2" /></>,
  reuse: <><path d="M4 12a8 8 0 0 1 13.7-5.6L20 8.5M20 4v4.5h-4.5" /><path d="M20 12a8 8 0 0 1-13.7 5.6L4 15.5M4 20v-4.5h4.5" /></>,
  search: <><circle cx="11" cy="11" r="7" /><path d="m20 20-4.2-4.2" /></>,
  ghost: <><path d="M6 19V10a6 6 0 1 1 12 0v9l-2.2-1.8-1.8 1.8-2-1.8-2 1.8-1.8-1.8L6 19Z" /><circle cx="10" cy="10.5" r="0.8" fill="currentColor" /><circle cx="14" cy="10.5" r="0.8" fill="currentColor" /></>,
}

export function Icon({ name, size = 20, ...props }: IconProps) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...props}>{paths[name]}</svg>
}
