import type { CSSProperties } from 'react';
import type { SiteThemeId } from '@/lib/theme/site-themes';

interface SeasonalAmbientEffectsProps {
  siteTheme: SiteThemeId;
  enabled: boolean;
}

interface ParticleSpec {
  leftPct: number;
  sizePx: number;
  durationSec: number;
  delaySec: number;
  driftPx: number;
  opacity: number;
  toneIdx: number;
}

const PARTICLE_COUNT = 26;

const PARTICLES: readonly ParticleSpec[] = Array.from({ length: PARTICLE_COUNT }, (_, idx) => ({
  leftPct: ((idx * 37 + 11) % 96) + 2,
  sizePx: 6 + ((idx * 5) % 8),
  durationSec: 8 + ((idx * 3) % 8),
  delaySec: -((idx * 1.4) % 10),
  driftPx: ((idx % 2 === 0 ? 1 : -1) * (16 + ((idx * 7) % 28))),
  opacity: 0.45 + ((idx % 4) * 0.13),
  toneIdx: idx % 4,
}));

function buildParticleStyle(p: ParticleSpec): CSSProperties {
  return {
    left: `${p.leftPct}%`,
    top: '-5%',
    opacity: p.opacity,
    '--jt-dur': `${p.durationSec}s`,
    '--jt-delay': `${p.delaySec}s`,
    '--jt-drift': `${p.driftPx}px`,
  } as CSSProperties;
}

/**
 * Deterministic ambient seasonal overlay (falling snow, champagne confetti,
 * rising embers, or drifting autumn leaves) rendered strictly on auth screens.
 */
export function SeasonalAmbientEffects({
  siteTheme,
  enabled,
}: SeasonalAmbientEffectsProps) {
  if (!enabled || siteTheme === 'classic') {
    return null;
  }

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 overflow-hidden select-none"
    >
      {PARTICLES.map((p, idx) => {
        const style = buildParticleStyle(p);

        if (siteTheme === 'christmas') {
          return (
            <span
              key={idx}
              style={{
                ...style,
                width: `${p.sizePx}px`,
                height: `${p.sizePx}px`,
              }}
              className="jt-ambient-snow absolute rounded-full bg-white shadow-[0_0_8px_rgba(255,255,255,0.85)] ring-1 ring-sky-200/60 dark:bg-sky-100"
            />
          );
        }

        if (siteTheme === 'new_years_2027') {
          const colors = [
            'bg-amber-300 shadow-[0_0_8px_rgba(252,211,77,0.75)]',
            'bg-yellow-200 shadow-[0_0_6px_rgba(254,240,138,0.7)]',
            'bg-sky-300 shadow-[0_0_6px_rgba(125,211,252,0.65)]',
            'bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.75)]',
          ];
          return (
            <span
              key={idx}
              style={{
                ...style,
                width: `${Math.max(5, p.sizePx - 2)}px`,
                height: `${p.sizePx + 4}px`,
              }}
              className={`jt-ambient-confetti absolute rounded-xs ${colors[p.toneIdx]}`}
            />
          );
        }

        if (siteTheme === 'halloween') {
          const colors = [
            'bg-orange-400 shadow-[0_0_10px_rgba(251,146,60,0.85)]',
            'bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.8)]',
            'bg-purple-400 shadow-[0_0_10px_rgba(192,132,252,0.75)]',
            'bg-lime-400 shadow-[0_0_8px_rgba(163,230,53,0.7)]',
          ];
          return (
            <span
              key={idx}
              style={{
                ...style,
                width: `${Math.max(5, p.sizePx - 3)}px`,
                height: `${Math.max(5, p.sizePx - 3)}px`,
              }}
              className={`jt-ambient-ember absolute rounded-full ${colors[p.toneIdx]}`}
            />
          );
        }

        // Thanksgiving falling leaves
        const leafColors = [
          'fill-amber-500/85 dark:fill-amber-400/80',
          'fill-orange-600/85 dark:fill-orange-500/80',
          'fill-red-600/75 dark:fill-red-500/75',
          'fill-yellow-500/85 dark:fill-yellow-400/80',
        ];
        return (
          <svg
            key={idx}
            viewBox="0 0 16 16"
            style={{
              ...style,
              width: `${p.sizePx + 5}px`,
              height: `${p.sizePx + 5}px`,
            }}
            className="jt-ambient-leaf absolute"
          >
            <path
              d="M8 1C5 4 2.5 7 3 10.5C3.5 13.5 6 14.5 8 15C10 14.5 12.5 13.5 13 10.5C13.5 7 11 4 8 1Z"
              className={leafColors[p.toneIdx]}
            />
          </svg>
        );
      })}
    </div>
  );
}
