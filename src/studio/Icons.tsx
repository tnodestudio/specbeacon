// Interface glyphs for the studio chrome (stroke icons on a 16px grid, currentColor).
const base = { width: 16, height: 16, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, 'aria-hidden': true }

export const IconComponents = () => (
  <svg {...base}>
    <path d="M8 1.8 10.2 4 8 6.2 5.8 4ZM4 5.8 6.2 8 4 10.2 1.8 8ZM12 5.8 14.2 8 12 10.2 9.8 8ZM8 9.8 10.2 12 8 14.2 5.8 12Z" />
  </svg>
)
export const IconPhone = () => (
  <svg {...base}>
    <rect x="4.2" y="1.8" width="7.6" height="12.4" rx="1.8" />
    <path d="M7 12h2" />
  </svg>
)
export const IconMonitor = () => (
  <svg {...base}>
    <rect x="1.8" y="2.6" width="12.4" height="8.4" rx="1.4" />
    <path d="M5.6 13.8h4.8M8 11v2.8" />
  </svg>
)
export const IconMail = () => (
  <svg {...base}>
    <rect x="1.8" y="3.2" width="12.4" height="9.6" rx="1.4" />
    <path d="m2.4 4 5.6 4.6L13.6 4" />
  </svg>
)
export const IconSearch = () => (
  <svg {...base}>
    <circle cx="7" cy="7" r="4.4" />
    <path d="m10.4 10.4 3.4 3.4" />
  </svg>
)
export const IconChevron = ({ open }: { open: boolean }) => (
  <svg {...base} style={{ transform: `rotate(${open ? 90 : 0}deg)`, transition: 'transform var(--dur) var(--ease)' }}>
    <path d="m6 4 4 4-4 4" />
  </svg>
)
export const IconFrame = () => (
  <svg {...base}>
    <path d="M4.5 1.8v12.4M11.5 1.8v12.4M1.8 4.5h12.4M1.8 11.5h12.4" />
  </svg>
)
export const IconExternal = () => (
  <svg {...base} width={13} height={13}>
    <path d="M6 3H3.2v9.8H13V10M9 2.6h4.4V7M13.2 2.8 7.4 8.6" />
  </svg>
)
