import type { SiteThemeId } from '@/lib/theme/site-themes';

interface AuthJourneyBackdropProps {
  siteTheme?: SiteThemeId;
  alwaysShowGraph?: boolean;
}

interface BackdropStyleSet {
  canvasWash: string;
  dotGrid: string;
  activeEdge: string;
  heroGlowEdge: string;
  heroDashEdge: string;
  activeNodeCard: string;
  activeIconBg: string;
  activeIconDot: string;
  activePort: string;
  startPill: string;
  successPill: string;
  failurePill: string;
  failureStroke: string;
  failureText: string;
  innerBtnBg: string;
  innerBtnText: string;
  centerVignette: string;
}

const BACKDROP_STYLES: Record<SiteThemeId, BackdropStyleSet> = {
  classic: {
    canvasWash: 'bg-transparent',
    dotGrid:
      'bg-[radial-gradient(#cbd5e1_1px,transparent_1px)] dark:bg-[radial-gradient(#334155_1px,transparent_1px)]',
    activeEdge: 'stroke-emerald-500/80 dark:stroke-emerald-400/75',
    heroGlowEdge: 'stroke-emerald-500/45 dark:stroke-emerald-400/40',
    heroDashEdge: 'stroke-blue-500 dark:stroke-sky-400',
    activeNodeCard:
      'fill-emerald-50/90 stroke-emerald-400/80 dark:fill-emerald-950/50 dark:stroke-emerald-500/50',
    activeIconBg: 'fill-emerald-100 dark:fill-emerald-900/80',
    activeIconDot: 'fill-emerald-600 dark:fill-emerald-400',
    activePort: 'fill-emerald-500 stroke-white dark:stroke-slate-900',
    startPill: 'fill-emerald-600 dark:fill-emerald-700',
    successPill: 'fill-emerald-600 dark:fill-emerald-700',
    failurePill:
      'fill-rose-50/90 stroke-rose-200 dark:fill-rose-950/50 dark:stroke-rose-800/70',
    failureStroke: 'stroke-rose-400 dark:stroke-rose-500',
    failureText: 'fill-rose-600 dark:fill-rose-300',
    innerBtnBg: 'fill-blue-50 stroke-blue-200 dark:fill-blue-950/60 dark:stroke-blue-800/80',
    innerBtnText: 'fill-blue-700 dark:fill-blue-300',
    centerVignette:
      'bg-[radial-gradient(ellipse_55%_62%_at_50%_50%,rgba(248,250,252,0.88)_0%,rgba(248,250,252,0.45)_60%,transparent_100%)] dark:bg-[radial-gradient(ellipse_55%_62%_at_50%_50%,rgba(11,17,32,0.84)_0%,rgba(11,17,32,0.45)_60%,transparent_100%)]',
  },
  christmas: {
    canvasWash:
      'bg-[radial-gradient(circle_at_15%_15%,rgba(16,185,129,0.14),transparent_42%),radial-gradient(circle_at_85%_20%,rgba(220,38,38,0.12),transparent_42%),radial-gradient(circle_at_50%_92%,rgba(245,158,11,0.1),transparent_45%)] dark:bg-[radial-gradient(circle_at_15%_15%,rgba(16,185,129,0.22),transparent_45%),radial-gradient(circle_at_85%_20%,rgba(220,38,38,0.18),transparent_45%),radial-gradient(circle_at_50%_92%,rgba(245,158,11,0.14),transparent_45%)]',
    dotGrid:
      'bg-[radial-gradient(#86efac_1px,transparent_1px)] dark:bg-[radial-gradient(#065f46_1px,transparent_1px)]',
    activeEdge: 'stroke-emerald-600/80 dark:stroke-emerald-400/80',
    heroGlowEdge: 'stroke-amber-400/50 dark:stroke-amber-400/45',
    heroDashEdge: 'stroke-red-600 dark:stroke-rose-400',
    activeNodeCard:
      'fill-emerald-50/95 stroke-emerald-500/75 dark:fill-emerald-950/65 dark:stroke-emerald-500/60',
    activeIconBg: 'fill-red-100 dark:fill-red-950/80',
    activeIconDot: 'fill-red-600 dark:fill-red-400',
    activePort: 'fill-red-600 stroke-white dark:fill-rose-400 dark:stroke-slate-900',
    startPill: 'fill-emerald-700 dark:fill-emerald-600',
    successPill: 'fill-red-600 dark:fill-red-700',
    failurePill:
      'fill-rose-50/90 stroke-rose-200 dark:fill-rose-950/50 dark:stroke-rose-800/70',
    failureStroke: 'stroke-rose-400 dark:stroke-rose-500',
    failureText: 'fill-rose-600 dark:fill-rose-300',
    innerBtnBg: 'fill-amber-50 stroke-amber-300 dark:fill-amber-950/50 dark:stroke-amber-700/80',
    innerBtnText: 'fill-amber-800 dark:fill-amber-300',
    centerVignette:
      'bg-[radial-gradient(ellipse_55%_62%_at_50%_50%,rgba(248,250,252,0.86)_0%,rgba(240,253,244,0.48)_60%,transparent_100%)] dark:bg-[radial-gradient(ellipse_55%_62%_at_50%_50%,rgba(6,24,18,0.85)_0%,rgba(6,24,18,0.45)_60%,transparent_100%)]',
  },
  new_years_2027: {
    canvasWash:
      'bg-[radial-gradient(circle_at_20%_15%,rgba(245,158,11,0.14),transparent_42%),radial-gradient(circle_at_82%_18%,rgba(59,130,246,0.14),transparent_42%),radial-gradient(circle_at_50%_88%,rgba(251,191,36,0.12),transparent_45%)] dark:bg-[radial-gradient(circle_at_20%_15%,rgba(245,158,11,0.2),transparent_45%),radial-gradient(circle_at_82%_18%,rgba(99,102,241,0.22),transparent_45%),radial-gradient(circle_at_50%_88%,rgba(251,191,36,0.15),transparent_45%)]',
    dotGrid:
      'bg-[radial-gradient(#fcd34d_1px,transparent_1px)] dark:bg-[radial-gradient(#312e81_1px,transparent_1px)]',
    activeEdge: 'stroke-amber-500/85 dark:stroke-amber-400/80',
    heroGlowEdge: 'stroke-amber-300/60 dark:stroke-amber-300/45',
    heroDashEdge: 'stroke-indigo-600 dark:stroke-amber-300',
    activeNodeCard:
      'fill-amber-50/85 stroke-amber-400/80 dark:fill-indigo-950/65 dark:stroke-amber-400/55',
    activeIconBg: 'fill-amber-100 dark:fill-amber-900/70',
    activeIconDot: 'fill-amber-600 dark:fill-amber-300',
    activePort: 'fill-amber-500 stroke-white dark:fill-amber-300 dark:stroke-slate-900',
    startPill: 'fill-indigo-700 dark:fill-indigo-600',
    successPill: 'fill-amber-600 dark:fill-amber-500',
    failurePill:
      'fill-rose-50/90 stroke-rose-200 dark:fill-rose-950/50 dark:stroke-rose-800/70',
    failureStroke: 'stroke-rose-400 dark:stroke-rose-500',
    failureText: 'fill-rose-600 dark:fill-rose-300',
    innerBtnBg: 'fill-indigo-50 stroke-indigo-200 dark:fill-indigo-950/70 dark:stroke-indigo-700',
    innerBtnText: 'fill-indigo-700 dark:fill-amber-200',
    centerVignette:
      'bg-[radial-gradient(ellipse_55%_62%_at_50%_50%,rgba(248,250,252,0.86)_0%,rgba(238,242,255,0.45)_60%,transparent_100%)] dark:bg-[radial-gradient(ellipse_55%_62%_at_50%_50%,rgba(12,15,36,0.86)_0%,rgba(12,15,36,0.48)_60%,transparent_100%)]',
  },
  halloween: {
    canvasWash:
      'bg-[radial-gradient(circle_at_16%_18%,rgba(139,92,246,0.16),transparent_42%),radial-gradient(circle_at_84%_20%,rgba(249,115,22,0.14),transparent_42%),radial-gradient(circle_at_50%_88%,rgba(132,204,22,0.1),transparent_45%)] dark:bg-[radial-gradient(circle_at_16%_18%,rgba(124,58,237,0.25),transparent_45%),radial-gradient(circle_at_84%_20%,rgba(249,115,22,0.22),transparent_45%),radial-gradient(circle_at_50%_88%,rgba(132,204,22,0.12),transparent_45%)]',
    dotGrid:
      'bg-[radial-gradient(#c4b5fd_1px,transparent_1px)] dark:bg-[radial-gradient(#4c1d95_1px,transparent_1px)]',
    activeEdge: 'stroke-orange-500/85 dark:stroke-orange-400/80',
    heroGlowEdge: 'stroke-purple-500/45 dark:stroke-purple-400/45',
    heroDashEdge: 'stroke-orange-600 dark:stroke-lime-400',
    activeNodeCard:
      'fill-orange-50/90 stroke-orange-400/80 dark:fill-purple-950/65 dark:stroke-orange-500/55',
    activeIconBg: 'fill-purple-100 dark:fill-purple-900/80',
    activeIconDot: 'fill-orange-600 dark:fill-orange-400',
    activePort: 'fill-orange-500 stroke-white dark:fill-lime-400 dark:stroke-slate-900',
    startPill: 'fill-purple-700 dark:fill-purple-600',
    successPill: 'fill-orange-600 dark:fill-orange-500',
    failurePill:
      'fill-rose-50/90 stroke-rose-200 dark:fill-rose-950/50 dark:stroke-rose-800/70',
    failureStroke: 'stroke-rose-400 dark:stroke-rose-500',
    failureText: 'fill-rose-600 dark:fill-rose-300',
    innerBtnBg: 'fill-purple-50 stroke-purple-200 dark:fill-purple-950/80 dark:stroke-purple-700',
    innerBtnText: 'fill-purple-800 dark:fill-orange-300',
    centerVignette:
      'bg-[radial-gradient(ellipse_55%_62%_at_50%_50%,rgba(248,250,252,0.86)_0%,rgba(245,243,255,0.45)_60%,transparent_100%)] dark:bg-[radial-gradient(ellipse_55%_62%_at_50%_50%,rgba(17,10,34,0.86)_0%,rgba(17,10,34,0.48)_60%,transparent_100%)]',
  },
  thanksgiving: {
    canvasWash:
      'bg-[radial-gradient(circle_at_18%_16%,rgba(217,119,6,0.15),transparent_42%),radial-gradient(circle_at_84%_18%,rgba(180,83,9,0.14),transparent_42%),radial-gradient(circle_at_50%_88%,rgba(245,158,11,0.12),transparent_45%)] dark:bg-[radial-gradient(circle_at_18%_16%,rgba(217,119,6,0.22),transparent_45%),radial-gradient(circle_at_84%_18%,rgba(154,52,18,0.24),transparent_45%),radial-gradient(circle_at_50%_88%,rgba(245,158,11,0.15),transparent_45%)]',
    dotGrid:
      'bg-[radial-gradient(#fdba74_1px,transparent_1px)] dark:bg-[radial-gradient(#7c2d12_1px,transparent_1px)]',
    activeEdge: 'stroke-amber-600/85 dark:stroke-amber-400/80',
    heroGlowEdge: 'stroke-orange-500/45 dark:stroke-orange-400/40',
    heroDashEdge: 'stroke-amber-600 dark:stroke-amber-300',
    activeNodeCard:
      'fill-amber-50/95 stroke-amber-500/75 dark:fill-orange-950/55 dark:stroke-amber-500/55',
    activeIconBg: 'fill-orange-100 dark:fill-orange-900/80',
    activeIconDot: 'fill-orange-600 dark:fill-amber-400',
    activePort: 'fill-amber-600 stroke-white dark:fill-amber-400 dark:stroke-slate-900',
    startPill: 'fill-amber-700 dark:fill-amber-600',
    successPill: 'fill-orange-600 dark:fill-orange-600',
    failurePill:
      'fill-rose-50/90 stroke-rose-200 dark:fill-rose-950/50 dark:stroke-rose-800/70',
    failureStroke: 'stroke-rose-400 dark:stroke-rose-500',
    failureText: 'fill-rose-600 dark:fill-rose-300',
    innerBtnBg: 'fill-orange-50 stroke-orange-200 dark:fill-orange-950/70 dark:stroke-amber-800',
    innerBtnText: 'fill-orange-800 dark:fill-amber-300',
    centerVignette:
      'bg-[radial-gradient(ellipse_55%_62%_at_50%_50%,rgba(255,251,235,0.88)_0%,rgba(255,247,237,0.48)_60%,transparent_100%)] dark:bg-[radial-gradient(ellipse_55%_62%_at_50%_50%,rgba(28,15,8,0.86)_0%,rgba(28,15,8,0.48)_60%,transparent_100%)]',
  },
};

/**
 * Decorative authentication-journey canvas backdrop for login, setup, and invite pages.
 * Renders a light/dark-aware React Flow style graph around the centered card so the login
 * card visually sits as the active node in a JourneyTrace authentication flow.
 */
export function AuthJourneyBackdrop({
  siteTheme = 'classic',
  alwaysShowGraph = false,
}: AuthJourneyBackdropProps) {
  const styles = BACKDROP_STYLES[siteTheme] ?? BACKDROP_STYLES.classic;
  const graphVisibilityClass = alwaysShowGraph ? 'block' : 'hidden md:block';

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 overflow-hidden select-none"
    >
      {/* Subtle seasonal atmospheric radial tint */}
      <div className={`absolute inset-0 ${styles.canvasWash}`} />

      {/* Subtle 24px React Flow style dot grid */}
      <div
        className={`absolute inset-0 [background-size:24px_24px] opacity-65 dark:opacity-55 ${styles.dotGrid}`}
      />

      {/* Journey Flow SVG Canvas framing the centered login card */}
      <svg
        viewBox="0 0 1600 900"
        preserveAspectRatio="xMidYMid slice"
        className={`${graphVisibilityClass} h-full w-full opacity-65 dark:opacity-55`}
        xmlns="http://www.w3.org/2000/svg"
      >
        {/* Subtle Theme-Specific Top Accent Flourish */}
        {siteTheme === 'christmas' ? (
          <g opacity="0.72">
            <path
              d="M 0 28 Q 200 62 400 28 T 800 28 T 1200 28 T 1600 28"
              fill="none"
              className="stroke-emerald-700/45 dark:stroke-emerald-400/45"
              strokeWidth="2"
            />
            {[
              { x: 110, y: 42, fill: 'fill-red-500' },
              { x: 240, y: 45, fill: 'fill-amber-400' },
              { x: 370, y: 31, fill: 'fill-emerald-500' },
              { x: 520, y: 12, fill: 'fill-red-500' },
              { x: 670, y: 12, fill: 'fill-amber-400' },
              { x: 930, y: 43, fill: 'fill-emerald-500' },
              { x: 1080, y: 44, fill: 'fill-red-500' },
              { x: 1230, y: 24, fill: 'fill-amber-400' },
              { x: 1380, y: 12, fill: 'fill-red-500' },
              { x: 1510, y: 16, fill: 'fill-emerald-500' },
            ].map((bulb, i) => (
              <circle key={i} cx={bulb.x} cy={bulb.y} r="4.5" className={bulb.fill} />
            ))}
          </g>
        ) : null}

        {siteTheme === 'new_years_2027' ? (
          <g opacity="0.38">
            <text
              x="800"
              y="120"
              textAnchor="middle"
              className="fill-amber-500/45 text-[88px] font-bold tracking-[0.22em] dark:fill-amber-300/35"
              fontFamily="system-ui, sans-serif"
            >
              2027
            </text>
            {[
              { cx: 180, cy: 130, r: 22 },
              { cx: 1410, cy: 120, r: 26 },
            ].map((burst, i) => (
              <g key={i} className="stroke-amber-400 dark:stroke-amber-300" strokeWidth="1.5">
                <line x1={burst.cx - burst.r} y1={burst.cy} x2={burst.cx + burst.r} y2={burst.cy} />
                <line x1={burst.cx} y1={burst.cy - burst.r} x2={burst.cx} y2={burst.cy + burst.r} />
                <line
                  x1={burst.cx - burst.r * 0.7}
                  y1={burst.cy - burst.r * 0.7}
                  x2={burst.cx + burst.r * 0.7}
                  y2={burst.cy + burst.r * 0.7}
                />
                <line
                  x1={burst.cx + burst.r * 0.7}
                  y1={burst.cy - burst.r * 0.7}
                  x2={burst.cx - burst.r * 0.7}
                  y2={burst.cy + burst.r * 0.7}
                />
              </g>
            ))}
          </g>
        ) : null}

        {siteTheme === 'halloween' ? (
          <g opacity="0.5">
            <circle
              cx="1440"
              cy="115"
              r="38"
              className="fill-amber-200/60 dark:fill-amber-300/35"
            />
            <path
              d="M 105 90 Q 140 65 175 90 M 140 90 Q 170 72 200 92"
              fill="none"
              className="stroke-purple-500/50 dark:stroke-purple-300/45"
              strokeWidth="1.5"
              strokeLinecap="round"
            />
          </g>
        ) : null}

        {siteTheme === 'thanksgiving' ? (
          <g opacity="0.45">
            <circle
              cx="165"
              cy="115"
              r="34"
              className="fill-amber-300/55 dark:fill-amber-500/25"
            />
            <circle
              cx="1435"
              cy="125"
              r="28"
              className="fill-orange-300/50 dark:fill-orange-500/25"
            />
          </g>
        ) : null}

        {/* Subtle left-to-center & center-to-right Bezier edges */}
        <g fill="none" strokeLinecap="round" strokeLinejoin="round">
          {/* Start -> Welcome */}
          <path
            d="M 112 468 C 132 468, 134 422, 152 422"
            className={styles.activeEdge}
            strokeWidth="2.25"
          />

          {/* Welcome -> Identify Existing User (active path) */}
          <path
            d="M 324 388 C 348 388, 344 282, 368 282"
            className={styles.activeEdge}
            strokeWidth="2.25"
          />

          {/* Welcome -> Social Provider Handler (muted alternate branch) */}
          <path
            d="M 324 460 C 348 460, 344 616, 368 616"
            className="stroke-slate-300 dark:stroke-slate-700"
            strokeWidth="1.75"
          />

          {/* Social Provider Handler -> subtle background link */}
          <path
            d="M 548 632 C 620 632, 600 660, 665 650"
            className="stroke-slate-300/80 dark:stroke-slate-700/80"
            strokeWidth="1.5"
            strokeDasharray="4 4"
          />

          {/* Hero Active Incoming Edge: Identify Existing User -> Login Card */}
          <path
            d="M 548 306 C 600 306, 595 505, 645 505"
            className={styles.heroGlowEdge}
            strokeWidth="4.5"
          />
          <path
            d="M 548 306 C 600 306, 595 505, 645 505"
            className={`jt-trace-flow ${styles.heroDashEdge}`}
            strokeWidth="2.4"
            strokeDasharray="8 6"
          />

          {/* Outgoing Success Preview Edge: Login Card -> Capture Activity */}
          <path
            d="M 955 465 C 1005 465, 1000 272, 1052 272"
            className={styles.activeEdge}
            strokeWidth="2.25"
          />

          {/* Outgoing Alternate Edge: Login Card -> Onboarding (muted) */}
          <path
            d="M 955 575 C 1005 575, 1005 600, 1052 600"
            className="stroke-slate-300 dark:stroke-slate-700"
            strokeWidth="1.75"
          />

          {/* Identify Existing User false -> Onboarding */}
          <path
            d="M 548 326 C 690 326, 860 580, 1052 580"
            className="stroke-slate-300/75 dark:stroke-slate-700/70"
            strokeWidth="1.5"
          />

          {/* Capture Activity -> Progressive Profile */}
          <path
            d="M 1234 274 C 1258 274, 1254 490, 1278 490"
            className={styles.activeEdge}
            strokeWidth="2.25"
          />

          {/* Onboarding -> Failure */}
          <path
            d="M 1224 624 C 1252 624, 1250 698, 1278 698"
            className="stroke-slate-300 dark:stroke-slate-700"
            strokeWidth="1.75"
          />

          {/* Progressive Profile -> Success */}
          <path
            d="M 1448 488 C 1465 488, 1465 488, 1482 488"
            className={styles.activeEdge}
            strokeWidth="2.4"
          />
        </g>

        {/* ================= LEFT WING NODES ================= */}

        {/* Start Pill */}
        <g>
          <rect x="36" y="454" width="76" height="28" rx="14" className={styles.startPill} />
          <polygon points="55,463 55,473 63,468" fill="#ffffff" />
          <text
            x="69"
            y="472"
            className="fill-white text-[11px] font-semibold"
            fontFamily="system-ui, sans-serif"
          >
            Start
          </text>
        </g>

        {/* Welcome (PageNode) */}
        <g>
          <rect
            x="152"
            y="354"
            width="172"
            height="136"
            rx="12"
            className={styles.activeNodeCard}
            strokeWidth="1.5"
          />
          <rect x="166" y="368" width="24" height="24" rx="6" className={styles.activeIconBg} />
          <circle cx="178" cy="380" r="4" className={styles.activeIconDot} />
          <text
            x="198"
            y="379"
            className="fill-slate-900 text-[12px] font-semibold dark:fill-slate-100"
            fontFamily="system-ui, sans-serif"
          >
            Welcome
          </text>
          <text
            x="198"
            y="392"
            className="fill-slate-500 text-[10px] dark:fill-slate-400"
            fontFamily="system-ui, sans-serif"
          >
            Page Node
          </text>

          <rect
            x="166"
            y="402"
            width="26"
            height="16"
            rx="4"
            className="fill-slate-900 dark:fill-slate-800"
          />
          <text
            x="172"
            y="413"
            className="fill-white text-[9px] font-semibold"
            fontFamily="ui-monospace, monospace"
          >
            #1
          </text>
          <rect
            x="197"
            y="402"
            width="36"
            height="16"
            rx="4"
            className="fill-white stroke-slate-200 dark:fill-slate-900 dark:stroke-slate-700"
          />
          <text
            x="203"
            y="413"
            className="fill-slate-600 text-[9px] dark:fill-slate-300"
            fontFamily="ui-monospace, monospace"
          >
            14ms
          </text>

          <rect
            x="166"
            y="428"
            width="144"
            height="22"
            rx="5"
            className="fill-slate-100 dark:fill-slate-800/80"
          />
          <text
            x="174"
            y="442"
            className="fill-slate-600 text-[9.5px] dark:fill-slate-300"
            fontFamily="system-ui, sans-serif"
          >
            Attribute Collector · Validated
          </text>
          <text
            x="275"
            y="472"
            className="fill-slate-600 text-[9.5px] font-medium dark:fill-slate-300"
            fontFamily="ui-monospace, monospace"
          >
            outcome
          </text>
          <circle cx="324" cy="388" r="3.5" className={styles.activePort} strokeWidth="1.5" />
          <circle
            cx="324"
            cy="460"
            r="3.5"
            className="fill-slate-300 stroke-white dark:fill-slate-600 dark:stroke-slate-900"
            strokeWidth="1.5"
          />
        </g>

        {/* Identify Existing User */}
        <g>
          <rect
            x="368"
            y="224"
            width="180"
            height="114"
            rx="12"
            className={styles.activeNodeCard}
            strokeWidth="1.5"
          />
          <rect x="382" y="238" width="24" height="24" rx="6" className={styles.activeIconBg} />
          <rect
            x="390"
            y="246"
            width="8"
            height="8"
            rx="2"
            transform="rotate(45 394 250)"
            className={styles.activeIconDot}
          />
          <text
            x="414"
            y="248"
            className="fill-slate-900 text-[11.5px] font-semibold dark:fill-slate-100"
            fontFamily="system-ui, sans-serif"
          >
            Identify Existing User
          </text>
          <text
            x="414"
            y="261"
            className="fill-slate-500 text-[9.5px] dark:fill-slate-400"
            fontFamily="system-ui, sans-serif"
          >
            IdentifyExistingUserNode
          </text>

          <rect
            x="382"
            y="272"
            width="26"
            height="16"
            rx="4"
            className="fill-slate-900 dark:fill-slate-800"
          />
          <text
            x="388"
            y="283"
            className="fill-white text-[9px] font-semibold"
            fontFamily="ui-monospace, monospace"
          >
            #2
          </text>
          <rect
            x="413"
            y="272"
            width="36"
            height="16"
            rx="4"
            className="fill-white stroke-slate-200 dark:fill-slate-900 dark:stroke-slate-700"
          />
          <text
            x="419"
            y="283"
            className="fill-slate-600 text-[9px] dark:fill-slate-300"
            fontFamily="ui-monospace, monospace"
          >
            21ms
          </text>

          <text
            x="512"
            y="309"
            className="fill-slate-700 text-[9.5px] font-semibold dark:fill-slate-200"
            fontFamily="ui-monospace, monospace"
          >
            true
          </text>
          <text
            x="509"
            y="328"
            className="fill-slate-400 text-[9.5px] dark:fill-slate-500"
            fontFamily="ui-monospace, monospace"
          >
            false
          </text>
          <circle cx="548" cy="306" r="4" className={styles.activePort} strokeWidth="1.5" />
          <circle
            cx="548"
            cy="326"
            r="3.2"
            className="fill-slate-300 stroke-white dark:fill-slate-600 dark:stroke-slate-900"
            strokeWidth="1.5"
          />
        </g>

        {/* Social Provider Handler (muted unvisited node) */}
        <g>
          <rect
            x="368"
            y="564"
            width="180"
            height="106"
            rx="12"
            className="fill-white/85 stroke-slate-300/90 dark:fill-slate-900/75 dark:stroke-slate-700/80"
            strokeWidth="1.5"
          />
          <rect
            x="382"
            y="578"
            width="24"
            height="24"
            rx="6"
            className="fill-slate-100 dark:fill-slate-800"
          />
          <circle cx="394" cy="590" r="4" className="fill-slate-400 dark:fill-slate-500" />
          <text
            x="414"
            y="589"
            className="fill-slate-700 text-[11px] font-semibold dark:fill-slate-300"
            fontFamily="system-ui, sans-serif"
          >
            Social Provider
          </text>
          <text
            x="414"
            y="602"
            className="fill-slate-400 text-[9.5px] dark:fill-slate-500"
            fontFamily="system-ui, sans-serif"
          >
            SocialProviderHandlerNode
          </text>
          <text
            x="472"
            y="632"
            className="fill-slate-400 text-[9px] dark:fill-slate-500"
            fontFamily="ui-monospace, monospace"
          >
            NO_ACCOUNT
          </text>
          <text
            x="470"
            y="650"
            className="fill-slate-400 text-[9px] dark:fill-slate-500"
            fontFamily="ui-monospace, monospace"
          >
            ACCOUNT_EXISTS
          </text>
          <circle
            cx="548"
            cy="632"
            r="3.2"
            className="fill-slate-300 stroke-white dark:fill-slate-600 dark:stroke-slate-900"
            strokeWidth="1.5"
          />
        </g>

        {/* ================= RIGHT WING NODES ================= */}

        {/* Capture Activity (InnerTreeEvaluatorNode) */}
        <g>
          <rect
            x="1052"
            y="206"
            width="182"
            height="134"
            rx="12"
            className={styles.activeNodeCard}
            strokeWidth="1.5"
          />
          <rect x="1066" y="220" width="24" height="24" rx="6" className={styles.activeIconBg} />
          <circle cx="1078" cy="232" r="4" className={styles.activeIconDot} />
          <text
            x="1098"
            y="231"
            className="fill-slate-900 text-[11.5px] font-semibold dark:fill-slate-100"
            fontFamily="system-ui, sans-serif"
          >
            Capture Activity
          </text>
          <text
            x="1098"
            y="244"
            className="fill-slate-500 text-[9.5px] dark:fill-slate-400"
            fontFamily="system-ui, sans-serif"
          >
            InnerTreeEvaluatorNode
          </text>

          <rect
            x="1066"
            y="254"
            width="26"
            height="16"
            rx="4"
            className="fill-slate-900 dark:fill-slate-800"
          />
          <text
            x="1072"
            y="265"
            className="fill-white text-[9px] font-semibold"
            fontFamily="ui-monospace, monospace"
          >
            #4
          </text>
          <rect
            x="1097"
            y="254"
            width="36"
            height="16"
            rx="4"
            className="fill-white stroke-slate-200 dark:fill-slate-900 dark:stroke-slate-700"
          />
          <text
            x="1103"
            y="265"
            className="fill-slate-600 text-[9px] dark:fill-slate-300"
            fontFamily="ui-monospace, monospace"
          >
            38ms
          </text>

          <rect x="1066" y="280" width="154" height="24" rx="6" className={styles.innerBtnBg} />
          <text
            x="1102"
            y="296"
            className={`text-[10px] font-semibold ${styles.innerBtnText}`}
            fontFamily="system-ui, sans-serif"
          >
            Open Inner Tree
          </text>

          <text
            x="1196"
            y="324"
            className="fill-slate-700 text-[9.5px] font-semibold dark:fill-slate-200"
            fontFamily="ui-monospace, monospace"
          >
            true
          </text>
          <circle cx="1052" cy="272" r="3.5" className={styles.activePort} strokeWidth="1.5" />
          <circle cx="1234" cy="274" r="3.5" className={styles.activePort} strokeWidth="1.5" />
        </g>

        {/* Onboarding (muted unvisited InnerTree) */}
        <g>
          <rect
            x="1052"
            y="544"
            width="172"
            height="114"
            rx="12"
            className="fill-white/85 stroke-slate-300/90 dark:fill-slate-900/75 dark:stroke-slate-700/80"
            strokeWidth="1.5"
          />
          <rect
            x="1066"
            y="558"
            width="24"
            height="24"
            rx="6"
            className="fill-slate-100 dark:fill-slate-800"
          />
          <circle cx="1078" cy="570" r="4" className="fill-slate-400 dark:fill-slate-500" />
          <text
            x="1098"
            y="569"
            className="fill-slate-700 text-[11.5px] font-semibold dark:fill-slate-300"
            fontFamily="system-ui, sans-serif"
          >
            Onboarding
          </text>
          <text
            x="1098"
            y="582"
            className="fill-slate-400 text-[9.5px] dark:fill-slate-500"
            fontFamily="system-ui, sans-serif"
          >
            InnerTreeEvaluatorNode
          </text>
          <rect
            x="1066"
            y="596"
            width="144"
            height="22"
            rx="6"
            className="fill-slate-50 stroke-slate-200 dark:fill-slate-800/80 dark:stroke-slate-700"
          />
          <text
            x="1100"
            y="610"
            className="fill-slate-500 text-[9.5px] font-medium dark:fill-slate-400"
            fontFamily="system-ui, sans-serif"
          >
            Open Inner Tree
          </text>
          <text
            x="1184"
            y="642"
            className="fill-slate-400 text-[9px] dark:fill-slate-500"
            fontFamily="ui-monospace, monospace"
          >
            false
          </text>
          <circle
            cx="1052"
            cy="600"
            r="3.2"
            className="fill-slate-300 stroke-white dark:fill-slate-600 dark:stroke-slate-900"
            strokeWidth="1.5"
          />
          <circle
            cx="1224"
            cy="624"
            r="3.2"
            className="fill-slate-300 stroke-white dark:fill-slate-600 dark:stroke-slate-900"
            strokeWidth="1.5"
          />
        </g>

        {/* Progressive Profile (InnerTreeEvaluatorNode) */}
        <g>
          <rect
            x="1278"
            y="428"
            width="170"
            height="124"
            rx="12"
            className={styles.activeNodeCard}
            strokeWidth="1.5"
          />
          <rect x="1292" y="442" width="24" height="24" rx="6" className={styles.activeIconBg} />
          <circle cx="1304" cy="454" r="4" className={styles.activeIconDot} />
          <text
            x="1322"
            y="453"
            className="fill-slate-900 text-[11px] font-semibold dark:fill-slate-100"
            fontFamily="system-ui, sans-serif"
          >
            Progressive Profile
          </text>
          <text
            x="1322"
            y="466"
            className="fill-slate-500 text-[9.5px] dark:fill-slate-400"
            fontFamily="system-ui, sans-serif"
          >
            InnerTreeEvaluatorNode
          </text>
          <rect
            x="1292"
            y="476"
            width="26"
            height="16"
            rx="4"
            className="fill-slate-900 dark:fill-slate-800"
          />
          <text
            x="1298"
            y="487"
            className="fill-white text-[9px] font-semibold"
            fontFamily="ui-monospace, monospace"
          >
            #5
          </text>
          <rect
            x="1323"
            y="476"
            width="36"
            height="16"
            rx="4"
            className="fill-white stroke-slate-200 dark:fill-slate-900 dark:stroke-slate-700"
          />
          <text
            x="1329"
            y="487"
            className="fill-slate-600 text-[9px] dark:fill-slate-300"
            fontFamily="ui-monospace, monospace"
          >
            19ms
          </text>
          <rect x="1292" y="502" width="142" height="24" rx="6" className={styles.innerBtnBg} />
          <text
            x="1324"
            y="518"
            className={`text-[10px] font-semibold ${styles.innerBtnText}`}
            fontFamily="system-ui, sans-serif"
          >
            Open Inner Tree
          </text>
          <circle cx="1278" cy="490" r="3.5" className={styles.activePort} strokeWidth="1.5" />
          <circle cx="1448" cy="488" r="3.5" className={styles.activePort} strokeWidth="1.5" />
        </g>

        {/* Failure Pill (muted branch outcome) */}
        <g>
          <rect x="1278" y="684" width="84" height="28" rx="14" className={styles.failurePill} strokeWidth="1.25" />
          <circle cx="1294" cy="698" r="5" className={styles.failureStroke} strokeWidth="1.25" fill="none" />
          <text
            x="1305"
            y="702"
            className={`text-[11px] font-medium ${styles.failureText}`}
            fontFamily="system-ui, sans-serif"
          >
            Failure
          </text>
        </g>

        {/* Success Pill (final active trace destination) */}
        <g>
          <rect x="1482" y="474" width="84" height="28" rx="14" className={styles.successPill} />
          <path
            d="M 1495 488 L 1498.5 491.5 L 1504.5 484.5"
            stroke="#ffffff"
            strokeWidth="1.75"
            strokeLinecap="round"
            strokeLinejoin="round"
            fill="none"
          />
          <text
            x="1510"
            y="492"
            className="fill-white text-[11px] font-semibold"
            fontFamily="system-ui, sans-serif"
          >
            Success
          </text>
        </g>
      </svg>

      {/* Soft radial center wash so the centered Login card stays razor-sharp */}
      <div className={`absolute inset-0 ${styles.centerVignette}`} />
    </div>
  );
}
