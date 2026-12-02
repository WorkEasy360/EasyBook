/**
 * Inline icon set.
 *
 * Hand-drawn on a 24px grid rather than pulled from an icon package: the app
 * needs about twenty glyphs, and a dependency for that would add a barrel
 * import to every route for no benefit (root CLAUDE.md rule 8). All are
 * stroke-based so they inherit currentColor and stay legible at 16px.
 *
 * Icons are decorative here — every one is paired with a text label, so they
 * are hidden from assistive technology.
 */

interface IconProps {
  className?: string;
}

function Svg({ className, children }: IconProps & { children: React.ReactNode }) {
  return (
    <svg
      className={className ?? "size-4"}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  );
}

export const Icons = {
  dashboard: (props: IconProps) => (
    <Svg {...props}>
      <rect x="3" y="3" width="7" height="8" rx="1.5" />
      <rect x="14" y="3" width="7" height="5" rx="1.5" />
      <rect x="14" y="11" width="7" height="10" rx="1.5" />
      <rect x="3" y="14" width="7" height="7" rx="1.5" />
    </Svg>
  ),
  items: (props: IconProps) => (
    <Svg {...props}>
      <path d="M21 8.5 12 3 3 8.5v7L12 21l9-5.5v-7Z" />
      <path d="m3 8.5 9 5.5 9-5.5" />
      <path d="M12 14v7" />
    </Svg>
  ),
  sales: (props: IconProps) => (
    <Svg {...props}>
      <path d="M4 3h13l3 4v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V4a1 1 0 0 1 0-1Z" />
      <path d="M8 11h8M8 15h5" />
    </Svg>
  ),
  purchases: (props: IconProps) => (
    <Svg {...props}>
      <path d="M3 5h2l2.2 10.2a2 2 0 0 0 2 1.6h7.4a2 2 0 0 0 2-1.5L20 8H6.5" />
      <circle cx="10" cy="20" r="1.2" />
      <circle cx="17" cy="20" r="1.2" />
    </Svg>
  ),
  time: (props: IconProps) => (
    <Svg {...props}>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3.2 2" />
    </Svg>
  ),
  banking: (props: IconProps) => (
    <Svg {...props}>
      <path d="M3 9.5 12 4l9 5.5" />
      <path d="M5 10v8M10 10v8M14 10v8M19 10v8" />
      <path d="M3 21h18" />
    </Svg>
  ),
  accounting: (props: IconProps) => (
    <Svg {...props}>
      <rect x="4" y="3" width="16" height="18" rx="2" />
      <path d="M8 7h8M8 11h3M8 15h3M15 11v5M13 13.5h4" />
    </Svg>
  ),
  tax: (props: IconProps) => (
    <Svg {...props}>
      <path d="M5 3h14v18l-3.5-2-3.5 2-3.5-2L5 21Z" />
      <path d="M9.5 9.5 14.5 14.5M14.5 9.5 9.5 14.5" />
    </Svg>
  ),
  reports: (props: IconProps) => (
    <Svg {...props}>
      <path d="M4 20V10M10 20V4M16 20v-7M22 20H2" />
    </Svg>
  ),
  documents: (props: IconProps) => (
    <Svg {...props}>
      <path d="M14 3H7a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1V7Z" />
      <path d="M14 3v4h4" />
      <path d="M9 13h6M9 17h4" />
    </Svg>
  ),
  automation: (props: IconProps) => (
    <Svg {...props}>
      <path d="M13 2 4 14h7l-1 8 9-12h-7Z" />
    </Svg>
  ),
  ai: (props: IconProps) => (
    <Svg {...props}>
      <path d="M12 3a4 4 0 0 1 4 4v1a4 4 0 0 1 0 8v1a4 4 0 0 1-8 0v-1a4 4 0 0 1 0-8V7a4 4 0 0 1 4-4Z" />
      <path d="M12 3v18" />
    </Svg>
  ),
  settings: (props: IconProps) => (
    <Svg {...props}>
      <circle cx="12" cy="12" r="3" />
      <path d="M12 2v3M12 19v3M22 12h-3M5 12H2M18.4 5.6l-2.1 2.1M7.7 16.3l-2.1 2.1M18.4 18.4l-2.1-2.1M7.7 7.7 5.6 5.6" />
    </Svg>
  ),
  chevronDown: (props: IconProps) => (
    <Svg {...props}>
      <path d="m6 9 6 6 6-6" />
    </Svg>
  ),
  chevronRight: (props: IconProps) => (
    <Svg {...props}>
      <path d="m9 6 6 6-6 6" />
    </Svg>
  ),
  menu: (props: IconProps) => (
    <Svg {...props}>
      <path d="M4 6h16M4 12h16M4 18h16" />
    </Svg>
  ),
  close: (props: IconProps) => (
    <Svg {...props}>
      <path d="m6 6 12 12M18 6 6 18" />
    </Svg>
  ),
  search: (props: IconProps) => (
    <Svg {...props}>
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-3.5-3.5" />
    </Svg>
  ),
  plus: (props: IconProps) => (
    <Svg {...props}>
      <path d="M12 5v14M5 12h14" />
    </Svg>
  ),
  download: (props: IconProps) => (
    <Svg {...props}>
      <path d="M12 3v12M7 11l5 5 5-5" />
      <path d="M4 20h16" />
    </Svg>
  ),
  external: (props: IconProps) => (
    <Svg {...props}>
      <path d="M14 4h6v6" />
      <path d="M20 4 11 13" />
      <path d="M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" />
    </Svg>
  ),
  filter: (props: IconProps) => (
    <Svg {...props}>
      <path d="M3 5h18l-7 8v6l-4 2v-8Z" />
    </Svg>
  ),
  check: (props: IconProps) => (
    <Svg {...props}>
      <path d="m5 12.5 4.5 4.5L19 7" />
    </Svg>
  ),
  warning: (props: IconProps) => (
    <Svg {...props}>
      <path d="M12 4 2.5 20h19Z" />
      <path d="M12 10v4M12 17.2v.1" />
    </Svg>
  ),
  inbox: (props: IconProps) => (
    <Svg {...props}>
      <path d="M3 13h5l1.5 3h5L16 13h5" />
      <path d="M5.5 5h13l2.5 8v6a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-6Z" />
    </Svg>
  ),
  logout: (props: IconProps) => (
    <Svg {...props}>
      <path d="M10 4H6a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h4" />
      <path d="M15 8.5 18.5 12 15 15.5" />
      <path d="M18.5 12H10" />
    </Svg>
  ),
  sun: (props: IconProps) => (
    <Svg {...props}>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
    </Svg>
  ),
  moon: (props: IconProps) => (
    <Svg {...props}>
      <path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5Z" />
    </Svg>
  ),
  monitor: (props: IconProps) => (
    <Svg {...props}>
      <rect x="3" y="4" width="18" height="12" rx="1.5" />
      <path d="M8 20h8M12 16v4" />
    </Svg>
  ),
  home: (props: IconProps) => (
    <Svg {...props}>
      <path d="M3.5 10.5 12 3.5l8.5 7" />
      <path d="M5.5 9v11h13V9" />
      <path d="M10 20v-5.5h4V20" />
    </Svg>
  ),
  helpdesk: (props: IconProps) => (
    <Svg {...props}>
      <path d="M4 14v-2a8 8 0 0 1 16 0v2" />
      <rect x="3" y="13.5" width="4" height="6" rx="1.5" />
      <rect x="17" y="13.5" width="4" height="6" rx="1.5" />
      <path d="M19 19.5c0 1.2-2 2-5 2" />
    </Svg>
  ),
  bell: (props: IconProps) => (
    <Svg {...props}>
      <path d="M6 9.5a6 6 0 0 1 12 0c0 6 2 7.5 2 7.5H4s2-1.5 2-7.5" />
      <path d="M10 20.5a2.2 2.2 0 0 0 4 0" />
    </Svg>
  ),
  help: (props: IconProps) => (
    <Svg {...props}>
      <circle cx="12" cy="12" r="9" />
      <path d="M9.6 9.3a2.5 2.5 0 0 1 4.8.9c0 1.7-2.4 2.2-2.4 3.6" />
      <path d="M12 17.2h.01" />
    </Svg>
  ),
  sparkles: (props: IconProps) => (
    <Svg {...props}>
      <path d="M12 3.5 13.8 9 19.5 11 13.8 13 12 18.5 10.2 13 4.5 11 10.2 9Z" />
      <path d="M19 3v3M17.5 4.5h3M5 17v3M3.5 18.5h3" />
    </Svg>
  ),
  calendar: (props: IconProps) => (
    <Svg {...props}>
      <rect x="3.5" y="5" width="17" height="15.5" rx="2" />
      <path d="M3.5 10h17M8 3v4M16 3v4M7.5 14h2M11 14h2M14.5 14h2M7.5 17h2M11 17h2" />
    </Svg>
  ),
  building: (props: IconProps) => (
    <Svg {...props}>
      <rect x="4.5" y="3.5" width="15" height="17" rx="1" />
      <path d="M9 7.5h1.5M13.5 7.5H15M9 11h1.5M13.5 11H15M9 14.5h1.5M13.5 14.5H15M10.5 20.5v-3h3v3" />
    </Svg>
  ),
  chartBars: (props: IconProps) => (
    <Svg {...props}>
      <path d="M4 20.5h16" />
      <rect x="5" y="12" width="3" height="6" rx="0.75" />
      <rect x="10.5" y="8" width="3" height="10" rx="0.75" />
      <rect x="16" y="4" width="3" height="14" rx="0.75" />
    </Svg>
  ),
  cart: (props: IconProps) => (
    <Svg {...props}>
      <path d="M3 4h2.5l2.2 11h10.6L20.5 7.5H6.4" />
      <circle cx="9" cy="19" r="1.5" />
      <circle cx="17" cy="19" r="1.5" />
    </Svg>
  ),
  coins: (props: IconProps) => (
    <Svg {...props}>
      <ellipse cx="10" cy="6.5" rx="6" ry="2.5" />
      <path d="M4 6.5v4c0 1.4 2.7 2.5 6 2.5s6-1.1 6-2.5v-4" />
      <path d="M8 15.3v1.2c0 1.4 2.7 2.5 6 2.5s6-1.1 6-2.5v-4c0-1.2-1.9-2.2-4.6-2.4" />
    </Svg>
  ),
  users: (props: IconProps) => (
    <Svg {...props}>
      <circle cx="9" cy="8" r="3.5" />
      <path d="M2.5 20a6.5 6.5 0 0 1 13 0" />
      <path d="M16 4.6a3.5 3.5 0 0 1 0 6.8M18.5 14.5a6.5 6.5 0 0 1 3 5.5" />
    </Svg>
  ),
  handCoin: (props: IconProps) => (
    <Svg {...props}>
      <circle cx="14.5" cy="6.5" r="3.5" />
      <path d="M3 13.5h3l4 2.5h4a1.5 1.5 0 0 1 0 3H9.5M3 20h4.5l2-1M14 16.5l5-2.5a1.6 1.6 0 0 1 1.7 2.6L15 20.5H8" />
    </Svg>
  ),
  bank: (props: IconProps) => (
    <Svg {...props}>
      <path d="M3 9.5 12 4l9 5.5H3Z" />
      <path d="M5.5 10v7M10 10v7M14 10v7M18.5 10v7M3.5 20.5h17" />
    </Svg>
  ),
  fileText: (props: IconProps) => (
    <Svg {...props}>
      <path d="M14 3.5H7a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8.5Z" />
      <path d="M14 3.5v5h5M9 12.5h6M9 16h6" />
    </Svg>
  ),
  receipt: (props: IconProps) => (
    <Svg {...props}>
      <path d="M5.5 3.5h13v17l-2.2-1.5-2.1 1.5-2.2-1.5-2.2 1.5-2.1-1.5-2.2 1.5Z" />
      <path d="M9 8.5h6M9 12h6M9 15.5h3.5" />
    </Svg>
  ),
  wallet: (props: IconProps) => (
    <Svg {...props}>
      <path d="M4 7.5V18a2 2 0 0 0 2 2h13.5V9.5H6a2 2 0 0 1-2-2Zm0 0a2 2 0 0 1 2-2h11V9.5" />
      <path d="M16 14.5h.01" />
    </Svg>
  ),
  hourglass: (props: IconProps) => (
    <Svg {...props}>
      <path d="M6.5 3.5h11M6.5 20.5h11M7.5 3.5c0 5 9 5 9 8.5s-9 3.5-9 8.5M16.5 3.5c0 5-9 5-9 8.5" />
    </Svg>
  ),
  alert: (props: IconProps) => (
    <Svg {...props}>
      <path d="M10.3 4.3 2.8 17.5A2 2 0 0 0 4.5 20.5h15a2 2 0 0 0 1.7-3L13.7 4.3a2 2 0 0 0-3.4 0Z" />
      <path d="M12 9.5v4.5M12 17.2h.01" />
    </Svg>
  ),
  rocket: (props: IconProps) => (
    <Svg {...props}>
      <path d="M14.5 4.5c2.7-1 5-1 5-1s0 2.3-1 5L13 14l-3-3Z" />
      <path d="M10 11 6.5 10 4 12.5l3.5 1M13 14l1 3.5-2.5 2.5-1-3.5M7.5 16.5 4.5 19.5" />
    </Svg>
  ),
  box: (props: IconProps) => (
    <Svg {...props}>
      <path d="M12 3 20.5 7.5v9L12 21l-8.5-4.5v-9Z" />
      <path d="M3.5 7.5 12 12l8.5-4.5M12 12v9" />
    </Svg>
  ),
  layers: (props: IconProps) => (
    <Svg {...props}>
      <path d="M12 3.5 21 8l-9 4.5L3 8Z" />
      <path d="m3 12 9 4.5 9-4.5M3 16l9 4.5 9-4.5" />
    </Svg>
  ),
  percent: (props: IconProps) => (
    <Svg {...props}>
      <path d="M19 5 5 19" />
      <circle cx="7" cy="7" r="2.5" />
      <circle cx="17" cy="17" r="2.5" />
    </Svg>
  ),
  eye: (props: IconProps) => (
    <Svg {...props}>
      <path d="M2.5 12s3.5-6.5 9.5-6.5 9.5 6.5 9.5 6.5-3.5 6.5-9.5 6.5S2.5 12 2.5 12Z" />
      <circle cx="12" cy="12" r="2.8" />
    </Svg>
  ),
  eyeOff: (props: IconProps) => (
    <Svg {...props}>
      <path d="M4 4l16 16M9.9 5.8A9.6 9.6 0 0 1 12 5.5c6 0 9.5 6.5 9.5 6.5a17 17 0 0 1-3 3.8M6.3 7.3A16.6 16.6 0 0 0 2.5 12s3.5 6.5 9.5 6.5a9 9 0 0 0 4.2-1" />
      <path d="M10 10a2.8 2.8 0 0 0 4 4" />
    </Svg>
  ),
  mail: (props: IconProps) => (
    <Svg {...props}>
      <rect x="3" y="5.5" width="18" height="13" rx="2" />
      <path d="m3.5 6.5 8.5 6.5 8.5-6.5" />
    </Svg>
  ),
  lock: (props: IconProps) => (
    <Svg {...props}>
      <rect x="4.5" y="10.5" width="15" height="10" rx="2" />
      <path d="M8 10.5V7.5a4 4 0 0 1 8 0v3M12 14.5v2" />
    </Svg>
  ),
  message: (props: IconProps) => (
    <Svg {...props}>
      <path d="M4 19.5 5.3 16A8 8 0 1 1 8 18.7Z" />
      <path d="M9 11h.01M12 11h.01M15 11h.01" />
    </Svg>
  ),
  more: (props: IconProps) => (
    <Svg {...props}>
      <path d="M6 12h.01M12 12h.01M18 12h.01" />
    </Svg>
  ),
  userPlus: (props: IconProps) => (
    <Svg {...props}>
      <circle cx="10" cy="8" r="3.5" />
      <path d="M3.5 20a6.5 6.5 0 0 1 13 0M19 8v6M16 11h6" />
    </Svg>
  ),
  login: (props: IconProps) => (
    <Svg {...props}>
      <path d="M14 4h4a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-4" />
      <path d="M3.5 12h11M10.5 8l4 4-4 4" />
    </Svg>
  ),
  arrowUp: (props: IconProps) => (
    <Svg {...props}>
      <path d="M12 19V5M6 11l6-6 6 6" />
    </Svg>
  ),
  arrowDown: (props: IconProps) => (
    <Svg {...props}>
      <path d="M12 5v14M6 13l6 6 6-6" />
    </Svg>
  ),
  arrowRight: (props: IconProps) => (
    <Svg {...props}>
      <path d="M5 12h14M13 6l6 6-6 6" />
    </Svg>
  ),
  checkCircle: (props: IconProps) => (
    <Svg {...props}>
      <circle cx="12" cy="12" r="9" />
      <path d="m8 12.5 2.7 2.5L16 9.5" />
    </Svg>
  ),
  repeat: (props: IconProps) => (
    <Svg {...props}>
      <path d="M17 3.5 20 6.5l-3 3" />
      <path d="M4 11.5v-1a4 4 0 0 1 4-4h12M7 20.5l-3-3 3-3" />
      <path d="M20 12.5v1a4 4 0 0 1-4 4H4" />
    </Svg>
  ),
} as const;
