import { useId } from 'react';

interface JourneyTraceLogoProps {
  size?: number;
  className?: string;
  title?: string;
}

/**
 * Custom JourneyTrace vector brand mark depicting a branching authentication-journey
 * trace: entry node -> decision diamond -> glowing cyan-to-emerald active trace to a
 * verified outcome node, with a dim dashed unvisited alternate branch.
 */
export function JourneyTraceLogo({ size = 32, className, title }: JourneyTraceLogoProps) {
  const rawId = useId();
  const uid = rawId.replace(/[^a-zA-Z0-9_-]/g, '');
  const bgGradId = `jt-bg-${uid}`;
  const traceGradId = `jt-trace-${uid}`;
  const glowGradId = `jt-glow-${uid}`;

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
          <stop offset="0%" stopColor="#0F172A" />
          <stop offset="55%" stopColor="#1E3A8A" />
          <stop offset="100%" stopColor="#2563EB" />
        </linearGradient>
        <linearGradient id={traceGradId} x1="10" y1="25" x2="38" y2="15" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#38BDF8" />
          <stop offset="55%" stopColor="#22D3EE" />
          <stop offset="100%" stopColor="#34D399" />
        </linearGradient>
        <radialGradient
          id={glowGradId}
          cx="0"
          cy="0"
          r="1"
          gradientUnits="userSpaceOnUse"
          gradientTransform="translate(36 15) scale(13)"
        >
          <stop offset="0%" stopColor="#34D399" stopOpacity="0.42" />
          <stop offset="60%" stopColor="#38BDF8" stopOpacity="0.14" />
          <stop offset="100%" stopColor="#0F172A" stopOpacity="0" />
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
        stroke="rgba(255,255,255,0.18)"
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

      {/* Dim dashed alternate unvisited branch */}
      <path
        d="M 23 25 C 28.5 25, 29.5 33, 36 33"
        stroke="rgba(148,163,184,0.45)"
        strokeWidth="2.1"
        strokeLinecap="round"
        strokeDasharray="2.5 2.5"
      />
      <circle
        cx="36"
        cy="33"
        r="3"
        fill="#0F172A"
        stroke="rgba(148,163,184,0.55)"
        strokeWidth="1.75"
      />

      {/* Soft trace halo along active execution path */}
      <path
        d="M 11 25 L 23 25 C 28.5 25, 29.5 15, 36 15"
        stroke="#38BDF8"
        strokeOpacity="0.28"
        strokeWidth="6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />

      {/* Crisp cyan-to-emerald active trace path */}
      <path
        d="M 11 25 L 23 25 C 28.5 25, 29.5 15, 36 15"
        stroke={`url(#${traceGradId})`}
        strokeWidth="2.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      />

      {/* Entry node */}
      <circle cx="11" cy="25" r="3.4" fill="#FFFFFF" stroke="#38BDF8" strokeWidth="1.75" />

      {/* Decision diamond node */}
      <rect
        x="19.6"
        y="21.6"
        width="6.8"
        height="6.8"
        rx="1.35"
        transform="rotate(45 23 25)"
        fill="#1E3A8A"
        stroke="#FFFFFF"
        strokeWidth="2"
      />

      {/* Verified outcome node with halo ring */}
      <circle
        cx="36"
        cy="15"
        r="6.25"
        stroke="#34D399"
        strokeOpacity="0.45"
        strokeWidth="1.25"
      />
      <circle cx="36" cy="15" r="4" fill="#10B981" stroke="#FFFFFF" strokeWidth="1.75" />
    </svg>
  );
}
