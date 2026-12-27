import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { UI_COPY } from "../lib/i18n";
import { formatINR } from "../lib/languages";
import type { DashboardData, LanguageCode } from "../lib/types";

interface GullakWidgetProps {
  dashboard: DashboardData;
  language: LanguageCode;
  loading: boolean;
  coinFlipTrigger: number;
}

const EASE_OUT_STRONG = [0.23, 1, 0.32, 1] as const;

export function GullakWidget({
  dashboard,
  language,
  loading,
  coinFlipTrigger,
}: GullakWidgetProps) {
  const prefersReduced = Boolean(useReducedMotion());
  const copy = UI_COPY[language] ?? UI_COPY["en-IN"];

  // Fill ratio based on remaining_budget / monthly_budget (0..1)
  const rawFill =
    dashboard.monthly_budget > 0
      ? dashboard.remaining_budget / dashboard.monthly_budget
      : 0;
  const fillRatio = Math.max(0, Math.min(1, rawFill));
  const fillPct = Math.round(fillRatio * 100);

  // Real-data month-end pace projection
  const now = new Date();
  const currentDay = Math.max(1, now.getDate());
  const daysInMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  const currentMonthName =
    copy.monthsFull[now.getMonth()] ?? copy.monthsShort[now.getMonth()] ?? "";
  const dailyAvg = dashboard.total_spent / currentDay;
  const projectedLeft = Math.max(
    0,
    Math.round(dashboard.monthly_budget - dailyAvg * daysInMonth)
  );

  // SVG belly vertical bounds: top y=24, bottom y=72 (height=48)
  const fillHeight = 48 * fillRatio;
  const fillY = 72 - fillHeight;

  const paceMessage =
    projectedLeft > 0
      ? copy.paceProjectedLeft(currentMonthName, formatINR(projectedLeft))
      : copy.paceProjectedZero(currentMonthName);

  return (
    <div
      className="mt-4 flex items-center gap-4 rounded-[18px] border border-[var(--border-hairline)] bg-[var(--bg-surface)]/80 px-4 py-3 backdrop-blur-sm"
      style={{ boxShadow: "var(--shadow-card)" }}
    >
      {/* Interactive 3D Clay Gullak (Terracotta + ₹ Rupee Coin Flip) */}
      <div
        className="relative flex h-[76px] w-[78px] shrink-0 items-center justify-center"
        role="img"
        aria-label={copy.gullakAria(fillPct)}
      >
        {/* Metallic ₹ Coin Flipping Out of Slot on Expense Save */}
        <AnimatePresence>
          {coinFlipTrigger > 0 && !prefersReduced && (
            <motion.div
              key={`rupee-coin-${coinFlipTrigger}`}
              initial={{ opacity: 0, y: 12, scale: 0.72, rotateY: 0 }}
              animate={{
                opacity: [0, 1, 1, 0],
                y: [12, -26, -34, -18],
                scale: [0.72, 1.06, 1, 0.82],
                rotateY: [0, 220, 440, 600],
              }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.78, ease: EASE_OUT_STRONG }}
              style={{ transformStyle: "preserve-3d" }}
              className="pointer-events-none absolute top-0 left-1/2 z-20 -ml-[13px] flex h-[26px] w-[26px] items-center justify-center rounded-full border border-[#F5D37E] bg-gradient-to-br from-[#F7DC94] via-[#D99B29] to-[#8F5B0B] text-[13px] font-bold text-[#2A1903] shadow-[0_6px_14px_-2px_rgba(229,169,60,0.65)]"
              aria-hidden="true"
            >
              ₹
            </motion.div>
          )}
        </AnimatePresence>

        {/* 3D Clay Gullak Pot SVG with Spring Bob & Dynamic Remaining-Budget Fill */}
        <motion.svg
          key={prefersReduced ? "static" : `bob-${coinFlipTrigger}`}
          initial={false}
          animate={
            coinFlipTrigger > 0 && !prefersReduced
              ? { y: [0, 2.5, -1, 0], scaleY: [1, 0.95, 1.02, 1] }
              : { y: 0, scaleY: 1 }
          }
          transition={{ duration: 0.42, ease: EASE_OUT_STRONG }}
          viewBox="0 0 88 84"
          className="h-[74px] w-[76px] overflow-visible"
          aria-hidden="true"
        >
          <defs>
            {/* Warm 3D terracotta clay radial lighting */}
            <radialGradient id="gullakClayBody" cx="35%" cy="30%" r="68%">
              <stop offset="0%" stopColor="#E48B6A" />
              <stop offset="48%" stopColor="#C25937" />
              <stop offset="86%" stopColor="#8E381E" />
              <stop offset="100%" stopColor="#692613" />
            </radialGradient>

            {/* Inner dark clay hollow behind fill level */}
            <linearGradient id="gullakInnerHollow" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#4A1A0D" stopOpacity="0.88" />
              <stop offset="100%" stopColor="#2B0E06" stopOpacity="0.94" />
            </linearGradient>

            {/* Luminous remaining-budget fill (warm sage-gold mineral blend) */}
            <linearGradient id="gullakFillGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#F2CA6B" />
              <stop offset="42%" stopColor="#52B788" />
              <stop offset="100%" stopColor="#1F5E4B" />
            </linearGradient>

            {/* Soft specular clay rim highlight */}
            <linearGradient id="gullakHighlight" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#FFF4EA" stopOpacity="0.52" />
              <stop offset="55%" stopColor="#FFF4EA" stopOpacity="0.06" />
              <stop offset="100%" stopColor="#FFF4EA" stopOpacity="0" />
            </linearGradient>

            {/* Clip path for inner belly fill window */}
            <clipPath id="gullakBellyWindowClip">
              <ellipse cx="44" cy="48" rx="22" ry="20.5" />
            </clipPath>
          </defs>

          {/* Ground contact shadow */}
          <ellipse
            cx="44"
            cy="77"
            rx="24"
            ry="4.2"
            fill="currentColor"
            opacity="0.22"
          />

          {/* Rounded 3D Clay Gullak Pot Body */}
          <path
            d="M31 19 C22 23, 12 34, 12 49 C12 65, 25 74, 44 74 C63 74, 76 65, 76 49 C76 34, 66 23, 57 19 C55 15, 51 12, 44 12 C37 12, 33 15, 31 19 Z"
            fill="url(#gullakClayBody)"
          />

          {/* Subtle traditional painted mineral collar bands */}
          <path
            d="M27.5 23.5 Q44 27.5 60.5 23.5"
            fill="none"
            stroke="#F5D37E"
            strokeWidth="1.2"
            strokeOpacity="0.45"
            strokeLinecap="round"
          />

          {/* Top Recessed Coin Slot with Clay Rim */}
          <ellipse cx="44" cy="17.5" rx="11.5" ry="3.2" fill="#7B2D17" />
          <rect
            x="35.5"
            y="16.1"
            width="17"
            height="2.7"
            rx="1.35"
            fill="#1D0904"
          />
          <path
            d="M36 16.4 H52"
            stroke="#F5D37E"
            strokeWidth="0.65"
            strokeOpacity="0.55"
            strokeLinecap="round"
          />

          {/* Recessed Front Gauge Window showing Dynamic Fill Level */}
          <ellipse
            cx="44"
            cy="48"
            rx="22.8"
            ry="21.3"
            fill="none"
            stroke="#F5D37E"
            strokeOpacity="0.34"
            strokeWidth="1.15"
          />
          <ellipse cx="44" cy="48" rx="22" ry="20.5" fill="url(#gullakInnerHollow)" />

          {/* Spring-Animated Remaining Budget Fill */}
          <g clipPath="url(#gullakBellyWindowClip)">
            <motion.rect
              x="20"
              width="48"
              initial={false}
              animate={{ y: fillY, height: Math.max(0, fillHeight + 2) }}
              transition={
                prefersReduced
                  ? { duration: 0 }
                  : { type: "spring", bounce: 0, duration: 0.58 }
              }
              fill="url(#gullakFillGrad)"
            />
            {/* Crisp golden surface meniscus line */}
            {fillRatio > 0.03 && (
              <motion.ellipse
                cx="44"
                rx="22"
                ry="2.2"
                initial={false}
                animate={{ cy: fillY }}
                transition={
                  prefersReduced
                    ? { duration: 0 }
                    : { type: "spring", bounce: 0, duration: 0.58 }
                }
                fill="#FCE3A1"
                opacity="0.72"
              />
            )}
          </g>

          {/* Subtle embossed ₹ Rupee Emblem centered on the Gullak */}
          <text
            x="44"
            y="54.5"
            textAnchor="middle"
            fontSize="18"
            fontWeight="700"
            fontFamily="var(--font-serif)"
            fill="#FAF7F2"
            opacity="0.92"
            style={{
              textShadow: "0 1px 4px rgba(0,0,0,0.45)",
              userSelect: "none",
            }}
          >
            ₹
          </text>

          {/* Curved 3D specular clay sheen along top-left shoulder */}
          <path
            d="M21 36 C20 29, 25 23, 32 20.5"
            fill="none"
            stroke="url(#gullakHighlight)"
            strokeWidth="3.2"
            strokeLinecap="round"
          />
        </motion.svg>
      </div>

      {/* Real-Data Month-End Pace Tip */}
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[12px] font-semibold tracking-[-0.01em] text-[var(--text-primary)]">
            {copy.gullakTitle}
          </span>
          <span className="tabular-nums-strict rounded-full border border-[var(--accent-sage-border)] bg-[var(--accent-sage-soft)] px-2 py-0.5 font-mono text-[10.5px] font-semibold text-[var(--accent-sage)]">
            {copy.gullakFullPct(fillPct)}
          </span>
        </div>

        <p className="tabular-nums-strict mt-1 text-[13px] leading-[1.52] text-[var(--text-secondary)]">
          {loading ? (
            <span className="inline-block h-4 w-56 animate-pulse rounded bg-[var(--bg-subtle)]" />
          ) : (
            paceMessage
          )}
        </p>
      </div>
    </div>
  );
}
