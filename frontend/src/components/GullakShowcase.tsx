import {
  Component,
  Suspense,
  lazy,
  useEffect,
  useRef,
  useState,
  type ErrorInfo,
  type ReactNode,
} from "react";
import { SlidersHorizontal } from "lucide-react";
import { UI_COPY } from "../lib/i18n";
import { formatINR } from "../lib/languages";
import {
  FINISH_SWATCHES,
  maskMoney,
  type GullakFinish,
} from "../lib/preferences";
import type { ResolvedTheme } from "../lib/theme";
import type { BudgetStatus, DashboardData, LanguageCode } from "../lib/types";
import type { GullakReactionKind } from "./Gullak3DCanvas";

const Gullak3DCanvas = lazy(() => import("./Gullak3DCanvas"));

interface GullakShowcaseProps {
  dashboard: DashboardData;
  language: LanguageCode;
  theme: ResolvedTheme;
  finish: GullakFinish;
  privacyMode: boolean;
  reducedMotion: boolean;
  loading: boolean;
  reactionKey: number;
  reactionKind: GullakReactionKind;
  onOpenPersonalize: (trigger: HTMLButtonElement | null) => void;
}

function detectWebGLSupport(): boolean {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return false;
  }
  try {
    const canvas = document.createElement("canvas");
    const gl =
      canvas.getContext("webgl2", { failIfMajorPerformanceCaveat: false }) ||
      canvas.getContext("webgl", { failIfMajorPerformanceCaveat: false });
    if (!gl) return false;
    const loseExt = gl.getExtension("WEBGL_lose_context");
    loseExt?.loseContext();
    return true;
  } catch {
    return false;
  }
}

interface ErrorBoundaryProps {
  fallback: ReactNode;
  onError?: () => void;
  children: ReactNode;
}
interface ErrorBoundaryState {
  hasError: boolean;
}

class WebGLErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(_err: Error, _info: ErrorInfo) {
    this.props.onError?.();
  }

  render() {
    if (this.state.hasError) {
      return this.props.fallback;
    }
    return this.props.children;
  }
}

/**
 * Handcrafted static SVG Gullak matching all 5 finishes + integrated stone plinth & budget arc.
 * Serves as zero-CLS placeholder before Three.js mounts AND full fallback when WebGL is disabled.
 */
function GullakStaticFallback({
  finish,
  fillRatio,
  budgetStatus,
  theme,
}: {
  finish: GullakFinish;
  fillRatio: number;
  budgetStatus: BudgetStatus;
  theme: ResolvedTheme;
}) {
  const sw = FINISH_SWATCHES[finish] ?? FINISH_SWATCHES.terracotta;
  const ringColor =
    budgetStatus === "over_budget" || budgetStatus === "exhausted"
      ? theme === "dark"
        ? "#D26950"
        : "#B64D2A"
      : budgetStatus === "watch_pace" || budgetStatus === "low_headroom"
      ? theme === "dark"
        ? "#D69E39"
        : "#9E700A"
      : theme === "dark"
      ? "#4EA67C"
      : "#1F5E4B";

  const plinthFill = theme === "dark" ? "#25211D" : "#E5DFD2";
  const plinthEdge = theme === "dark" ? "#38322B" : "#D1C8B6";
  const circumference = 2 * Math.PI * 66;
  const dashOffset = circumference * (1 - Math.max(0, Math.min(1, fillRatio)));
  const uid = `gullak-fb-${finish}`;

  return (
    <svg
      viewBox="0 0 220 216"
      className="h-full w-full max-w-[238px] select-none overflow-visible"
      aria-hidden="true"
    >
      <defs>
        <radialGradient id={`${uid}-body`} cx="35%" cy="28%" r="68%">
          <stop offset="0%" stopColor={sw.swatchLight} />
          <stop offset="55%" stopColor={sw.swatchMid} />
          <stop offset="100%" stopColor={sw.swatchDark} />
        </radialGradient>
        <radialGradient id={`${uid}-shadow`} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#0D0805" stopOpacity={theme === "dark" ? "0.58" : "0.26"} />
          <stop offset="100%" stopColor="#0D0805" stopOpacity="0" />
        </radialGradient>
      </defs>

      {/* Plinth ground shadow */}
      <ellipse cx="110" cy="184" rx="82" ry="18" fill={`url(#${uid}-shadow)`} />

      {/* Integrated ceramic/stone display plinth */}
      <ellipse cx="110" cy="176" rx="76" ry="20" fill={plinthEdge} />
      <ellipse cx="110" cy="171" rx="75" ry="19" fill={plinthFill} stroke={plinthEdge} strokeWidth="1" />

      {/* Recessed remaining-budget arc inlaid on plinth */}
      <g transform="translate(110 171) scale(1 0.26)">
        <circle
          cx="0"
          cy="0"
          r="66"
          fill="none"
          stroke={theme === "dark" ? "#161411" : "#D2C9B8"}
          strokeWidth="12"
        />
        <circle
          cx="0"
          cy="0"
          r="66"
          fill="none"
          stroke={ringColor}
          strokeWidth="10"
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={dashOffset}
          transform="rotate(-90)"
        />
      </g>

      {/* Foot contact shadow on plinth */}
      <ellipse cx="110" cy="166" rx="40" ry="8" fill="#0B0704" opacity={theme === "dark" ? "0.52" : "0.24"} />

      {/* Hand-thrown Gullak silhouette */}
      <path
        d="M84 44 C78 44, 75 49, 77 54 C62 63, 44 84, 44 114 C44 146, 67 167, 110 167 C153 167, 176 146, 176 114 C176 84, 158 63, 143 54 C145 49, 142 44, 136 44 C128 38, 120 35, 110 35 C100 35, 92 38, 84 44 Z"
        fill={`url(#${uid}-body)`}
      />
      <path
        d="M68 68 Q110 78 152 68"
        fill="none"
        stroke={sw.emblemColor}
        strokeWidth="1.5"
        strokeOpacity="0.38"
      />
      <ellipse cx="110" cy="43" rx="22" ry="5.5" fill={sw.swatchDark} opacity="0.78" />
      <rect x="93" y="40.5" width="34" height="4.8" rx="2.4" fill="#0F0906" />

      {/* Embossed metallic ₹ medallion */}
      <circle
        cx="110"
        cy="112"
        r="22"
        fill={sw.emblemColor}
        fillOpacity="0.94"
        stroke={sw.swatchDark}
        strokeOpacity="0.34"
        strokeWidth="2.5"
      />
      <text
        x="110"
        y="120"
        textAnchor="middle"
        fontSize="24"
        fontWeight="700"
        fontFamily="var(--font-serif)"
        fill={sw.swatchDark}
      >
        ₹
      </text>
    </svg>
  );
}

export function GullakShowcase({
  dashboard,
  language,
  theme,
  finish,
  privacyMode,
  reducedMotion,
  loading,
  reactionKey,
  reactionKind,
  onOpenPersonalize,
}: GullakShowcaseProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const customizeBtnRef = useRef<HTMLButtonElement | null>(null);
  const [webglReady, setWebglReady] = useState<boolean>(() => detectWebGLSupport());
  const [isVisible, setIsVisible] = useState<boolean>(true);
  const [isDragging, setIsDragging] = useState<boolean>(false);

  const dragTargetRef = useRef<{ yaw: number; pitch: number; dragging: boolean }>({
    yaw: 0,
    pitch: 0,
    dragging: false,
  });
  const wakeCanvasRef = useRef<(() => void) | null>(null);
  const dragOriginRef = useRef<{
    x: number;
    y: number;
    startYaw: number;
    startPitch: number;
  } | null>(null);

  const copy = UI_COPY[language] ?? UI_COPY["en-IN"];
  const fillPct = Math.round(Math.max(0, Math.min(100, dashboard.gullak_fill_percent)));
  const fillRatio = Math.max(0, Math.min(1, dashboard.gullak_fill_percent / 100));

  const monthIndex = Math.max(0, Math.min(11, (dashboard.period?.month ?? 1) - 1));
  const currentMonthName =
    copy.monthsFull[monthIndex] ?? copy.monthsShort[monthIndex] ?? "";
  const projectedLeft = Math.max(0, Math.round(dashboard.projected_month_end_left));

  const paceMessage =
    dashboard.budget_status === "over_budget"
      ? copy.overBudgetBy(
          maskMoney(formatINR(Math.abs(dashboard.remaining_budget)), privacyMode)
        )
      : dashboard.budget_status === "exhausted"
      ? copy.budgetExhaustedPace
      : dashboard.transaction_count === 0
      ? copy.paceInsufficientData
      : projectedLeft > 0
      ? copy.paceProjectedLeft(
          currentMonthName,
          maskMoney(formatINR(projectedLeft), privacyMode)
        )
      : copy.paceProjectedZero(currentMonthName);

  const accessibleDescription = `${copy.gullakAria(fillPct)} — ${copy.gullakBudgetCaption}: ${maskMoney(
    formatINR(dashboard.remaining_budget),
    privacyMode
  )} / ${maskMoney(formatINR(dashboard.monthly_budget), privacyMode)}`;

  const statusTextTone =
    dashboard.budget_status === "over_budget" || dashboard.budget_status === "exhausted"
      ? "text-[var(--accent-terracotta-text)]"
      : dashboard.budget_status === "watch_pace" || dashboard.budget_status === "low_headroom"
      ? "text-[var(--accent-ochre-text)]"
      : "text-[var(--accent-sage)]";

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    let inView = true;
    let tabVisible = !document.hidden;

    const sync = () => setIsVisible(inView && tabVisible);
    const onVis = () => {
      tabVisible = !document.hidden;
      sync();
    };
    document.addEventListener("visibilitychange", onVis);

    let obs: IntersectionObserver | null = null;
    if (typeof IntersectionObserver !== "undefined") {
      obs = new IntersectionObserver(
        (entries) => {
          inView = entries.some((entry) => entry.isIntersecting);
          sync();
        },
        { threshold: 0.05 }
      );
      obs.observe(el);
    }

    return () => {
      document.removeEventListener("visibilitychange", onVis);
      obs?.disconnect();
    };
  }, []);

  function handlePointerDown(e: React.PointerEvent<HTMLDivElement>) {
    if (reducedMotion || !webglReady) return;
    if (e.button !== 0 && e.pointerType === "mouse") return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragTargetRef.current.dragging = true;
    setIsDragging(true);
    dragOriginRef.current = {
      x: e.clientX,
      y: e.clientY,
      startYaw: dragTargetRef.current.yaw,
      startPitch: dragTargetRef.current.pitch,
    };
    wakeCanvasRef.current?.();
  }

  function handlePointerMove(e: React.PointerEvent<HTMLDivElement>) {
    if (reducedMotion || !webglReady) return;
    const el = containerRef.current;
    if (!el) return;

    if (dragOriginRef.current && dragTargetRef.current.dragging) {
      const dx = e.clientX - dragOriginRef.current.x;
      const dy = e.clientY - dragOriginRef.current.y;
      const rawYaw = dragOriginRef.current.startYaw + dx * 0.0085;
      const rawPitch = dragOriginRef.current.startPitch + dy * 0.0045;
      dragTargetRef.current.yaw = Math.max(-0.78, Math.min(0.78, rawYaw));
      dragTargetRef.current.pitch = Math.max(-0.24, Math.min(0.24, rawPitch));
      wakeCanvasRef.current?.();
      return;
    }

    if (e.pointerType === "mouse") {
      const rect = el.getBoundingClientRect();
      const nx = ((e.clientX - rect.left) / Math.max(1, rect.width) - 0.5) * 2;
      const ny = ((e.clientY - rect.top) / Math.max(1, rect.height) - 0.5) * 2;
      dragTargetRef.current.yaw = nx * 0.16;
      dragTargetRef.current.pitch = ny * 0.07;
      wakeCanvasRef.current?.();
    }
  }

  function releaseDrag() {
    dragOriginRef.current = null;
    dragTargetRef.current.dragging = false;
    dragTargetRef.current.yaw = 0;
    dragTargetRef.current.pitch = 0;
    setIsDragging(false);
    wakeCanvasRef.current?.();
  }

  const fallbackArtwork = (
    <div
      data-gullak-fallback="svg"
      className="flex h-full w-full items-center justify-center p-1"
    >
      <GullakStaticFallback
        finish={finish}
        fillRatio={fillRatio}
        budgetStatus={dashboard.budget_status}
        theme={theme}
      />
    </div>
  );

  return (
    <div className="relative flex h-full flex-col justify-between border-t border-[var(--border-hairline)] pt-4 lg:border-t-0 lg:border-l lg:pt-0 lg:pl-8">
      {/* Top Meta Line — Open Editorial Studio Header (No Boxed Card Walls, No Extra Pills) */}
      <div className="relative z-10 flex items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <span className="text-[14px] font-semibold tracking-[-0.01em] text-[var(--text-primary)]">
            {copy.gullakTitle}
          </span>
          <span className="text-[var(--text-tertiary)]" aria-hidden="true">
            ·
          </span>
          <span
            className={`tabular-nums-strict font-mono text-[13px] font-semibold ${statusTextTone}`}
          >
            {copy.gullakFullPct(fillPct)}
          </span>
        </div>

        <button
          ref={customizeBtnRef}
          type="button"
          onClick={() => onOpenPersonalize(customizeBtnRef.current)}
          className="pressable inline-flex h-8 shrink-0 items-center gap-1.5 rounded-[9px] px-2.5 text-[13px] font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
        >
          <SlidersHorizontal className="h-3.5 w-3.5 shrink-0" strokeWidth={1.9} aria-hidden="true" />
          <span>{copy.customizeGullak}</span>
        </button>
      </div>

      {/* Open Studio 3D Gullak Stage — Compact Responsive Height on Mobile, Monumental on Desktop */}
      <div
        ref={containerRef}
        role="img"
        aria-label={accessibleDescription}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={releaseDrag}
        onPointerCancel={releaseDrag}
        onPointerLeave={() => {
          if (!dragTargetRef.current.dragging) {
            dragTargetRef.current.yaw = 0;
            dragTargetRef.current.pitch = 0;
            wakeCanvasRef.current?.();
          }
        }}
        style={{ touchAction: "pan-y" }}
        className={`relative mx-auto my-0.5 flex h-[184px] w-full max-w-[360px] select-none items-center justify-center sm:h-[246px] lg:h-[296px] ${
          webglReady && !reducedMotion
            ? isDragging
              ? "cursor-grabbing"
              : "cursor-grab"
            : ""
        }`}
      >
        {/* Subtle Ambient Studio Halo Directly on Open Canvas */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 rounded-full opacity-85"
          style={{
            background:
              theme === "dark"
                ? "radial-gradient(ellipse 68% 60% at 50% 52%, rgba(235, 185, 128, 0.085), transparent 72%)"
                : "radial-gradient(ellipse 68% 60% at 50% 52%, rgba(194, 94, 59, 0.065), transparent 74%)",
          }}
        />

        {webglReady ? (
          <WebGLErrorBoundary
            fallback={fallbackArtwork}
            onError={() => setWebglReady(false)}
          >
            <Suspense fallback={fallbackArtwork}>
              <Gullak3DCanvas
                finish={finish}
                theme={theme}
                fillRatio={fillRatio}
                budgetStatus={dashboard.budget_status}
                reducedMotion={reducedMotion}
                reactionKey={reactionKey}
                reactionKind={reactionKind}
                isVisible={isVisible}
                dragTargetRef={dragTargetRef}
                wakeCanvasRef={wakeCanvasRef}
                onContextLost={() => setWebglReady(false)}
              />
            </Suspense>
          </WebGLErrorBoundary>
        ) : (
          fallbackArtwork
        )}
      </div>

      {/* Bottom Financial Truth Strip — Readable 13–14px Hierarchy */}
      <div className="relative z-10 border-t border-[var(--border-hairline)] pt-3">
        <div className="flex flex-wrap items-center justify-between gap-2 text-[13px]">
          <span className="text-[var(--text-secondary)]">
            {copy.gullakBudgetCaption} ·{" "}
            <strong className="font-semibold text-[var(--text-primary)]">
              {copy.gullakFinishes[finish]}
            </strong>
          </span>
          {webglReady && !reducedMotion && (
            <span className="hidden text-[12px] text-[var(--text-tertiary)] sm:inline">
              {copy.gullakDragHint}
            </span>
          )}
        </div>
        <p className="tabular-nums-strict mt-1 text-[13.5px] leading-[1.52] text-[var(--text-secondary)]">
          {loading ? (
            <span className="inline-block h-4 w-full max-w-[230px] rounded bg-[var(--bg-subtle)] motion-safe:animate-pulse" />
          ) : (
            paceMessage
          )}
        </p>
      </div>
    </div>
  );
}
