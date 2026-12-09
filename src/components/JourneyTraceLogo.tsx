import { useId } from 'react';
import type { SiteThemeId } from '@/lib/theme/site-themes';

interface JourneyTraceLogoProps {
  size?: number;
  className?: string;
  title?: string;
  siteTheme?: SiteThemeId;
}

interface LogoPalette {
  bg: [string, string, string];
  trace: [string, string, string];
  glow: string;
  haloBg: string;
  entryStroke: string;
  diamondFill: string;
  outcomeFill: string;
  outcomeRing: string;
}

const LOGO_PALETTES: Record<SiteThemeId, LogoPalette> = {
  classic: {
    bg: ['#0F172A', '#1E3A8A', '#2563EB'],
    trace: ['#38BDF8', '#22D3EE', '#34D399'],
    glow: '#34D399',
    haloBg: '#38BDF8',
    entryStroke: '#38BDF8',
    diamondFill: '#1E3A8A',
    outcomeFill: '#10B981',
    outcomeRing: '#34D399',
  },
  christmas: {
    bg: ['#052E16', '#065F46', '#047857'],
    trace: ['#FDE68A', '#FBBF24', '#F87171'],
    glow: '#FBBF24',
    haloBg: '#DC2626',
    entryStroke: '#FDE68A',
    diamondFill: '#065F46',
    outcomeFill: '#DC2626',
    outcomeRing: '#FBBF24',
  },
  new_years_2027: {
    bg: ['#090D1F', '#1E1B4B', '#312E81'],
    trace: ['#E0F2FE', '#FCD34D', '#F59E0B'],
    glow: '#FCD34D',
    haloBg: '#F59E0B',
    entryStroke: '#93C5FD',
    diamondFill: '#1E1B4B',
    outcomeFill: '#F59E0B',
    outcomeRing: '#FDE68A',
  },
  halloween: {
    bg: ['#0F0720', '#3B0764', '#581C87'],
    trace: ['#FB923C', '#F97316', '#A3E635'],
    glow: '#F97316',
    haloBg: '#A855F7',
    entryStroke: '#FB923C',
    diamondFill: '#3B0764',
    outcomeFill: '#84CC16',
    outcomeRing: '#F97316',
  },
  thanksgiving: {
    bg: ['#270E05', '#7C2D12', '#B45309'],
    trace: ['#FDE68A', '#FBBF24', '#FB923C'],
    glow: '#FBBF24',
    haloBg: '#EA580C',
    entryStroke: '#FDE68A',
    diamondFill: '#7C2D12',
    outcomeFill: '#EA580C',
    outcomeRing: '#FBBF24',
  },
};

/**
 * Custom JourneyTrace vector brand mark depicting a branching authentication-journey
 * trace with optional seasonal palette overrides (Classic, Christmas, New Year's 2027,
 * Halloween, Thanksgiving).
 */
export function JourneyTraceLogo({
  size = 32,
  className,
  title,
  siteTheme = 'classic',
}: JourneyTraceLogoProps) {
  const rawId = useId();
  const uid = rawId.replace(/[^a-zA-Z0-9_-]/g, '');
  const bgGradId = `jt-bg-${uid}`;
  const traceGradId = `jt-trace-${uid}`;
  const glowGradId = `jt-glow-${uid}`;
  const palette = LOGO_PALETTES[siteTheme] ?? LOGO_PALETTES.classic;

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 48 48"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      role={title ? 'img' : undefined}
      aria-hidden={title ? undefined : true}
      aria-label={title || undefined}
    >
      {title ? <title>{title}</title> : null}
      <defs>
        <linearGradient id={bgGradId} x1="4" y1="4" x2="44" y2="44" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor={palette.bg[0]} />
          <stop offset="55%" stopColor={palette.bg[1]} />
          <stop offset="100%" stopColor={palette.bg[2]} />
        </linearGradient>
        <linearGradient id={traceGradId} x1="10" y1="25" x2="38" y2="15" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor={palette.trace[0]} />
          <stop offset="55%" stopColor={palette.trace[1]} />
          <stop offset="100%" stopColor={palette.trace[2]} />
        </linearGradient>
        <radialGradient
          id={glowGradId}
          cx="0"
          cy="0"
          r="1"
          gradientUnits="userSpaceOnUse"
          gradientTransform="translate(36 15) scale(13)"
        >
          <stop offset="0%" stopColor={palette.glow} stopOpacity="0.45" />
          <stop offset="60%" stopColor={palette.haloBg} stopOpacity="0.16" />
          <stop offset="100%" stopColor={palette.bg[0]} stopOpacity="0" />
        </radialGradient>
      </defs>

      {/* Squircle Badge */}
      <rect width="48" height="48" rx="12" fill={`url(#${bgGradId})`} />
      <rect
        x="0.75"
        y="0.75"
        width="46.5"
        height="46.5"
        rx="11.25"
        stroke="rgba(255,255,255,0.2)"
        strokeWidth="1.5"
      />

      {/* Ambient outcome glow */}
      <rect width="48" height="48" rx="12" fill={`url(#${glowGradId})`} />

      {/* Subtle canvas dot-grid accents */}
      <circle cx="10" cy="11" r="1" fill="rgba(255,255,255,0.16)" />
      <circle cx="18" cy="11" r="1" fill="rgba(255,255,255,0.12)" />
      <circle cx="10" cy="37" r="1" fill="rgba(255,255,255,0.12)" />
      <circle cx="18" cy="37" r="1" fill="rgba(255,255,255,0.12)" />
      <circle cx="26" cy="37" r="1" fill="rgba(255,255,255,0.12)" />

      {/* Seasonal corner glint */}
      {siteTheme === 'christmas' ? (
        <path
          d="M 11 7 V 13 M 8 10 H 14 M 9 8 L 13 12 M 13 8 L 9 12"
          stroke="#FDE68A"
          strokeOpacity="0.75"
          strokeWidth="1.15"
          strokeLinecap="round"
        />
      ) : null}
      {siteTheme === 'new_years_2027' ? (
        <path
          d="M 11 7.2 L 12 10 L 14.8 11 L 12 12 L 11 14.8 L 10 12 L 7.2 11 L 10 10 Z"
          fill="#FDE68A"
          fillOpacity="0.82"
        />
      ) : null}

      {/* Dim dashed alternate unvisited branch */}
      <path
        d="M 23 25 C 28.5 25, 29.5 33, 36 33"
        stroke="rgba(226,232,240,0.4)"
        strokeWidth="2.1"
        strokeLinecap="round"
        strokeDasharray="2.5 2.5"
      />
      <circle
        cx="36"
        cy="33"
        r="3"
        fill={palette.bg[0]}
        stroke="rgba(226,232,240,0.5)"
        strokeWidth="1.75"
      />

      {/* Soft trace halo along active execution path */}
      <path
        d="M 11 25 L 23 25 C 28.5 25, 29.5 15, 36 15"
        stroke={palette.glow}
        strokeOpacity="0.28"
        strokeWidth="6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />

      {/* Crisp active trace path */}
      <path
        d="M 11 25 L 23 25 C 28.5 25, 29.5 15, 36 15"
        stroke={`url(#${traceGradId})`}
        strokeWidth="2.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      />

      {/* Entry node */}
      <circle
        cx="11"
        cy="25"
        r="3.4"
        fill="#FFFFFF"
        stroke={palette.entryStroke}
        strokeWidth="1.75"
      />

      {/* Decision diamond node */}
      <rect
        x="19.6"
        y="21.6"
        width="6.8"
        height="6.8"
        rx="1.35"
        transform="rotate(45 23 25)"
        fill={palette.diamondFill}
        stroke="#FFFFFF"
        strokeWidth="2"
      />

      {/* Verified outcome node with halo ring */}
      <circle
        cx="36"
        cy="15"
        r="6.25"
        stroke={palette.outcomeRing}
        strokeOpacity="0.55"
        strokeWidth="1.25"
      />
      <circle
        cx="36"
        cy="15"
        r="4"
        fill={palette.outcomeFill}
        stroke="#FFFFFF"
        strokeWidth="1.75"
      />
    </svg>
  );
}
