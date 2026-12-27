import { useEffect, useRef, useState } from "react";
import {
  AnimatePresence,
  motion,
  useMotionValue,
  useReducedMotion,
  useSpring,
} from "framer-motion";
import {
  Banknote,
  ChevronDown,
  ChevronUp,
  Loader2,
  Mic,
  Pause,
  Play,
  RefreshCw,
  ScanLine,
  Smartphone,
  Trash2,
  TrendingUp,
  Volume2,
} from "lucide-react";
import { Cell, Pie, PieChart, ResponsiveContainer, Sector } from "recharts";
import { toast } from "sonner";
import { AnimatedINR } from "./AnimatedNumber";
import { SpotlightCard } from "./SpotlightCard";
import { fetchVoiceCoach } from "../lib/api";
import { UI_COPY, localizeDemoNote } from "../lib/i18n";
import {
  LANGUAGES,
  formatINR,
  formatRelativeDate,
  getCategoryColor,
} from "../lib/languages";
import type { ResolvedTheme } from "../lib/theme";
import type { DashboardData, Expense, LanguageCode, VoiceCoachResponse } from "../lib/types";

interface BentoInsightsProps {
  dashboard: DashboardData;
  language: LanguageCode;
  theme: ResolvedTheme;
  dimmed?: boolean;
  ledgerPulseKey?: number;
  onDeleteExpense: (id: number) => Promise<void>;
}

const BAR_COUNT = 32;
const IDLE_BARS = [
  0.22, 0.34, 0.48, 0.3, 0.56, 0.4, 0.26, 0.46, 0.58, 0.36, 0.24, 0.52, 0.42,
  0.32, 0.54, 0.38, 0.26, 0.5, 0.42, 0.34, 0.52, 0.38, 0.28, 0.44, 0.34, 0.48,
  0.38, 0.54, 0.3, 0.42, 0.32, 0.22,
];

function getExpenseIcon(tx: Expense) {
  if (tx.source === "voice") return Mic;
  if (tx.source === "receipt") return ScanLine;
  if (/\bcash\b|नकद/i.test(tx.notes || "")) return Banknote;
  return Smartphone;
}

interface ActiveSliceProps {
  cx?: number;
  cy?: number;
  innerRadius?: number;
  outerRadius?: number;
  startAngle?: number;
  endAngle?: number;
  fill?: string;
}

function renderExpandedSlice(props: ActiveSliceProps) {
  const {
    cx = 0,
    cy = 0,
    innerRadius = 64,
    outerRadius = 90,
    startAngle = 0,
    endAngle = 0,
    fill = "#52B788",
  } = props;

  return (
    <g>
      {/* Subtle outer mineral glow arc */}
      <Sector
        cx={cx}
        cy={cy}
        innerRadius={outerRadius + 10}
        outerRadius={outerRadius + 13}
        startAngle={startAngle}
        endAngle={endAngle}
        fill={fill}
        opacity={0.42}
        cornerRadius={3}
      />
      {/* Lifted, outward-scaled slice */}
      <Sector
        cx={cx}
        cy={cy}
        innerRadius={innerRadius - 1.5}
        outerRadius={outerRadius + 8}
        startAngle={startAngle}
        endAngle={endAngle}
        fill={fill}
        cornerRadius={5}
        style={{
          filter: "drop-shadow(0 8px 14px rgba(0,0,0,0.22))",
        }}
      />
    </g>
  );
}

export function BentoInsights({
  dashboard,
  language,
  theme,
  dimmed = false,
  ledgerPulseKey = 0,
  onDeleteExpense,
}: BentoInsightsProps) {
  const [coachLoading, setCoachLoading] = useState(false);
  const [coach, setCoach] = useState<VoiceCoachResponse | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [showEnglish, setShowEnglish] = useState(false);
  const [deletingId, setDeletingId] = useState<number | null>(null);
  const [showAllLedger, setShowAllLedger] = useState(false);
  const [activeSliceIndex, setActiveSliceIndex] = useState<number | null>(null);
  const [ledgerArrived, setLedgerArrived] = useState(false);
  const [finePointer, setFinePointer] = useState(false);

  const prefersReduced = Boolean(useReducedMotion());

  // Subtle damped 3D mouse-tilt (±4deg max) on the Spend Mix donut (desktop fine pointer only)
  const donutRawRx = useMotionValue(0);
  const donutRawRy = useMotionValue(0);
  const donutRx = useSpring(donutRawRx, { stiffness: 240, damping: 24, mass: 0.6 });
  const donutRy = useSpring(donutRawRy, { stiffness: 240, damping: 24, mass: 0.6 });

  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mq = window.matchMedia("(hover: hover) and (pointer: fine)");
    const update = () => setFinePointer(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);

  useEffect(() => {
    if (ledgerPulseKey === 0) return;
    setLedgerArrived(true);
    const id = window.setTimeout(() => setLedgerArrived(false), 750);
    return () => window.clearTimeout(id);
  }, [ledgerPulseKey]);

  const canTiltDonut = finePointer && !prefersReduced;

  function handleDonutTiltMove(e: React.PointerEvent<HTMLDivElement>) {
    if (!canTiltDonut || e.pointerType !== "mouse") return;
    const rect = e.currentTarget.getBoundingClientRect();
    const px = Math.max(-1, Math.min(1, ((e.clientX - rect.left) / Math.max(1, rect.width) - 0.5) * 2));
    const py = Math.max(-1, Math.min(1, ((e.clientY - rect.top) / Math.max(1, rect.height) - 0.5) * 2));
    donutRawRx.set(-py * 4);
    donutRawRy.set(px * 4);
  }

  function handleDonutTiltLeave() {
    donutRawRx.set(0);
    donutRawRy.set(0);
    setActiveSliceIndex(null);
  }
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioUrlRef = useRef<string | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const rafRef = useRef<number | null>(null);
  const barRefs = useRef<(HTMLSpanElement | null)[]>([]);

  const activeLang = LANGUAGES.find((l) => l.code === language) ?? LANGUAGES[0];
  const copy = UI_COPY[language] ?? UI_COPY["en-IN"];

  function resetBars() {
    barRefs.current.forEach((bar, i) => {
      if (!bar) return;
      bar.style.transform = `scaleY(${IDLE_BARS[i] * 0.62})`;
      bar.style.opacity = "0.62";
    });
  }

  function stopWaveformLoop() {
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  }

  function startWaveformLoop() {
    stopWaveformLoop();
    const analyser = analyserRef.current;
    if (!analyser || prefersReduced) {
      barRefs.current.forEach((bar, i) => {
        if (!bar) return;
        bar.style.transform = `scaleY(${IDLE_BARS[i]})`;
        bar.style.opacity = "0.95";
      });
      return;
    }

    const freqData = new Uint8Array(analyser.frequencyBinCount);
    const tick = () => {
      analyser.getByteFrequencyData(freqData);
      const usableBins = Math.max(BAR_COUNT, Math.floor(freqData.length * 0.72));
      for (let i = 0; i < BAR_COUNT; i++) {
        const bar = barRefs.current[i];
        if (!bar) continue;
        const binIndex = Math.min(
          freqData.length - 1,
          Math.floor((i / BAR_COUNT) * usableBins)
        );
        const energy = freqData[binIndex] / 255;
        const scale = Math.min(1, Math.max(0.16, 0.16 + energy * 0.92));
        bar.style.transform = `scaleY(${scale.toFixed(3)})`;
        bar.style.opacity = (0.5 + energy * 0.5).toFixed(2);
      }
      rafRef.current = requestAnimationFrame(tick);
    };
    tick();
  }

  function cleanupAudio() {
    stopWaveformLoop();
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current = null;
    }
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
      analyserRef.current = null;
    }
    if (audioUrlRef.current) {
      URL.revokeObjectURL(audioUrlRef.current);
      audioUrlRef.current = null;
    }
  }

  useEffect(() => {
    return () => {
      cleanupAudio();
    };
  }, []);

  function base64ToBlobUrl(b64: string, mime = "audio/wav"): string {
    const binary = atob(b64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    const blob = new Blob([bytes], { type: mime });
    return URL.createObjectURL(blob);
  }

  async function handleGenerateCoach() {
    setCoachLoading(true);
    setShowEnglish(false);
    const toastId = toast.loading(copy.synthesizingSummary, {
      description: activeLang.native,
    });

    try {
      cleanupAudio();
      setIsPlaying(false);

      const data = await fetchVoiceCoach(language);
      setCoach(data);

      const nextUrl = base64ToBlobUrl(data.audio_base64, data.mime_type || "audio/wav");
      audioUrlRef.current = nextUrl;

      const audio = new Audio(nextUrl);
      audio.crossOrigin = "anonymous";
      audioRef.current = audio;

      try {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext })
            .webkitAudioContext;
        const ctx = new AudioCtx();
        const source = ctx.createMediaElementSource(audio);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 128;
        analyser.smoothingTimeConstant = 0.72;
        source.connect(analyser);
        analyser.connect(ctx.destination);
        audioCtxRef.current = ctx;
        analyserRef.current = analyser;
      } catch {
        analyserRef.current = null;
      }

      audio.onplay = () => {
        if (audioCtxRef.current?.state === "suspended") {
          audioCtxRef.current.resume().catch(() => {});
        }
        setIsPlaying(true);
        startWaveformLoop();
      };
      audio.onpause = () => {
        setIsPlaying(false);
        stopWaveformLoop();
        resetBars();
      };
      audio.onended = () => {
        setIsPlaying(false);
        stopWaveformLoop();
        resetBars();
      };

      toast.success(copy.readyToReplay, { id: toastId, description: activeLang.native });

      await audio.play().catch(() => {
        setIsPlaying(false);
        resetBars();
      });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not generate audio briefing", {
        id: toastId,
      });
    } finally {
      setCoachLoading(false);
    }
  }

  function togglePlayback() {
    const audio = audioRef.current;
    if (!audio || !coach) return;
    if (isPlaying) {
      audio.pause();
    } else {
      if (audioCtxRef.current?.state === "suspended") {
        audioCtxRef.current.resume().catch(() => {});
      }
      if (audio.ended) audio.currentTime = 0;
      audio.play().catch(() => {});
    }
  }

  async function handleDelete(id: number) {
    setDeletingId(id);
    try {
      await onDeleteExpense(id);
    } finally {
      setDeletingId(null);
    }
  }

  const totalTxns = dashboard.recent_transactions.length;
  const visibleTransactions = showAllLedger
    ? dashboard.recent_transactions
    : dashboard.recent_transactions.slice(0, 5);

  const categories = dashboard.category_breakdown;
  const activeCategory =
    activeSliceIndex !== null ? categories[activeSliceIndex] ?? null : null;
  const topCategory = categories[0] ?? null;

  return (
    <section
      aria-label={copy.coachTitle}
      className={`space-y-6 transition-opacity duration-300 ${
        dimmed ? "opacity-55" : "opacity-100"
      }`}
    >
      {/* Full-Width Inline Spoken Financial Summary Bar — Single Primary Control Before Generation */}
      <div
        className="overflow-hidden rounded-[20px] border border-[var(--border-hairline)] bg-[var(--bg-surface)]"
        style={{ boxShadow: "var(--shadow-card)" }}
      >
        <div className="flex flex-wrap items-center justify-between gap-4 px-5 py-4">
          <div className="flex min-w-0 items-center gap-3.5">
            <AnimatePresence initial={false}>
              {coach && (
                <motion.button
                  key="coach-play-btn"
                  type="button"
                  initial={{ opacity: 0, scale: 0.85 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.85 }}
                  transition={{ type: "spring", bounce: 0, duration: 0.24 }}
                  onClick={togglePlayback}
                  aria-label={isPlaying ? copy.stop : copy.replay}
                  className="pressable flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[var(--accent-sage)] text-[#FAF7F2] hover:opacity-92"
                >
                  {isPlaying ? (
                    <Pause className="h-4.5 w-4.5 fill-current" />
                  ) : (
                    <Play className="ml-0.5 h-4.5 w-4.5 fill-current" />
                  )}
                </motion.button>
              )}
            </AnimatePresence>

            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="font-editorial text-[20px] font-medium tracking-[-0.015em] text-[var(--text-primary)]">
                  {copy.coachTitle}
                </h2>
                <span className="rounded-full border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--text-secondary)]">
                  {activeLang.native}
                </span>
              </div>
              <p className="mt-0.5 flex items-start gap-1.5 text-[13px] leading-[1.45] text-[var(--text-secondary)]">
                <Volume2
                  className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--accent-sage)]"
                  strokeWidth={1.85}
                />
                <span>
                  {coachLoading
                    ? copy.synthesizingSummary
                    : isPlaying
                    ? copy.speakingSummary
                    : coach
                    ? copy.readyToReplay
                    : copy.coachSubtitle}
                </span>
              </p>
            </div>
          </div>

          {coach && (
            <div
              className="hidden h-9 flex-1 max-w-[280px] items-center justify-between gap-[3px] md:flex"
              aria-hidden="true"
            >
              {IDLE_BARS.map((val, idx) => (
                <span
                  key={idx}
                  ref={(el) => {
                    barRefs.current[idx] = el;
                  }}
                  style={{
                    transform: `scaleY(${val * 0.62})`,
                    opacity: 0.62,
                  }}
                  className={`h-full w-[3px] origin-center rounded-full transition-colors duration-200 ${
                    isPlaying ? "bg-[var(--accent-sage)]" : "bg-[var(--text-tertiary)]"
                  }`}
                />
              ))}
            </div>
          )}

          <button
            type="button"
            disabled={coachLoading}
            onClick={handleGenerateCoach}
            className="chip-lift pressable inline-flex h-10 min-w-[124px] shrink-0 items-center justify-center gap-2 rounded-full bg-[var(--btn-primary-bg)] px-4.5 text-[13px] font-semibold text-[var(--btn-primary-fg)] hover:bg-[var(--btn-primary-bg-hover)] disabled:opacity-50"
          >
            {coachLoading ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={2.2} />
            ) : coach ? (
              <RefreshCw className="h-3.5 w-3.5" strokeWidth={2.1} />
            ) : (
              <Volume2 className="h-4 w-4" strokeWidth={2} />
            )}
            <span>{coach ? copy.refresh : copy.briefMe}</span>
          </button>
        </div>

        <AnimatePresence initial={false}>
          {coach && (
            <motion.div
              key={`${coach.language}-${showEnglish}`}
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: "auto" }}
              exit={{ opacity: 0, height: 0 }}
              transition={{ type: "spring", bounce: 0, duration: 0.3 }}
              className="overflow-hidden border-t border-[var(--border-hairline)] bg-[var(--bg-subtle)]/55"
            >
              <div className="px-5 py-3.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11.5px] font-semibold text-[var(--accent-sage)]">
                    {LANGUAGES.find((l) => l.code === coach.language)?.native ??
                      coach.language}
                  </span>
                  {coach.language !== "en-IN" && (
                    <button
                      type="button"
                      onClick={() => setShowEnglish((v) => !v)}
                      className="text-[12px] font-medium text-[var(--text-secondary)] underline decoration-[var(--border-strong)] underline-offset-4 hover:text-[var(--text-primary)]"
                    >
                      {showEnglish ? copy.showOriginal : copy.showEnglish}
                    </button>
                  )}
                </div>
                <p className="mt-1.5 max-w-[75ch] text-[14px] leading-[1.68] text-[var(--text-primary)]">
                  {showEnglish ? coach.english_text : coach.text}
                </p>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* Bottom 2-Column Editorial Split — Equal-Height Balanced Cards */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-stretch">
        {/* Spend Mix (5 cols) — Interactive 3D Morphing Donut + Top Insight Callout */}
        <SpotlightCard
          theme={theme}
          tiltMax={2.4}
          spotlightTone="sage"
          className="h-full lg:col-span-5"
          innerClassName="flex flex-col justify-between border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6"
          style={{ boxShadow: "var(--shadow-card)" }}
        >
          <div
            className="relative z-10 flex flex-1 flex-col"
            onMouseLeave={() => setActiveSliceIndex(null)}
          >
            <div className="flex items-baseline justify-between gap-2">
              <div>
                <h2 className="font-editorial text-[23px] font-medium tracking-[-0.02em] text-[var(--text-primary)]">
                  {copy.spendMix}
                </h2>
                <p className="mt-0.5 text-[13px] text-[var(--text-secondary)]">
                  {copy.byCategory}
                </p>
              </div>
              <span className="tabular-nums-strict font-mono text-[12.5px] font-medium text-[var(--text-tertiary)]">
                {copy.categoriesCount(categories.length)}
              </span>
            </div>

            {/* Generously Centered Interactive 3D Morphing Donut + Damped ±4deg Desktop Tilt */}
            <div
              className="relative my-2 flex h-[232px] min-h-[232px] w-full shrink-0 items-center justify-center"
              style={{ perspective: canTiltDonut ? 900 : undefined }}
              onPointerMove={handleDonutTiltMove}
              onPointerLeave={handleDonutTiltLeave}
            >
              {categories.length > 0 ? (
                <motion.div
                  style={{
                    rotateX: canTiltDonut ? donutRx : 0,
                    rotateY: canTiltDonut ? donutRy : 0,
                    transformStyle: canTiltDonut ? "preserve-3d" : undefined,
                  }}
                  className="relative flex h-full w-full items-center justify-center"
                >
                  <ResponsiveContainer width="100%" height={232}>
                    <PieChart>
                      <Pie
                        data={categories}
                        dataKey="amount"
                        nameKey="category"
                        cx="50%"
                        cy="50%"
                        innerRadius={62}
                        outerRadius={86}
                        paddingAngle={3}
                        stroke="none"
                        activeIndex={activeSliceIndex ?? undefined}
                        activeShape={renderExpandedSlice}
                        onMouseEnter={(_, index) => setActiveSliceIndex(index)}
                        onMouseLeave={() => setActiveSliceIndex(null)}
                        isAnimationActive={!prefersReduced}
                        animationDuration={420}
                      >
                        {categories.map((entry, idx) => (
                          <Cell
                            key={entry.category}
                            fill={getCategoryColor(entry.category, theme)}
                            fillOpacity={
                              activeSliceIndex === null || activeSliceIndex === idx
                                ? 1
                                : 0.36
                            }
                            style={{
                              cursor: "pointer",
                              transition: "fill-opacity 180ms ease",
                            }}
                          />
                        ))}
                      </Pie>
                    </PieChart>
                  </ResponsiveContainer>

                  {/* Spring-Morphing Center Readout (Total Spent <-> Hovered Category) */}
                  <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center px-10 text-center">
                    <AnimatePresence mode="wait" initial={false}>
                      {activeCategory ? (
                        <motion.div
                          key={`center-${activeCategory.category}`}
                          initial={
                            prefersReduced
                              ? { opacity: 0 }
                              : { opacity: 0, scale: 0.94 }
                          }
                          animate={{ opacity: 1, scale: 1 }}
                          exit={
                            prefersReduced
                              ? { opacity: 0 }
                              : { opacity: 0, scale: 0.94 }
                          }
                          transition={{ duration: 0.16, ease: [0.23, 1, 0.32, 1] }}
                          className="flex flex-col items-center"
                        >
                          <span className="inline-flex max-w-[116px] items-center gap-1.5 text-[11px] font-semibold text-[var(--text-secondary)]">
                            <span
                              className="h-2 w-2 shrink-0 rounded-full"
                              style={{
                                backgroundColor: getCategoryColor(
                                  activeCategory.category,
                                  theme
                                ),
                              }}
                            />
                            <span className="truncate">
                              {copy.categories[activeCategory.category] ??
                                activeCategory.category}
                            </span>
                          </span>
                          <AnimatedINR
                            value={activeCategory.amount}
                            className="font-editorial mt-0.5 text-[23px] font-medium leading-tight text-[var(--text-primary)]"
                          />
                          <span className="tabular-nums-strict mt-0.5 rounded-full bg-[var(--bg-subtle)] px-2 py-0.5 font-mono text-[11px] font-semibold text-[var(--text-secondary)]">
                            {activeCategory.percent}%
                          </span>
                        </motion.div>
                      ) : (
                        <motion.div
                          key="center-total"
                          initial={
                            prefersReduced
                              ? { opacity: 0 }
                              : { opacity: 0, scale: 0.94 }
                          }
                          animate={{ opacity: 1, scale: 1 }}
                          exit={
                            prefersReduced
                              ? { opacity: 0 }
                              : { opacity: 0, scale: 0.94 }
                          }
                          transition={{ duration: 0.16, ease: [0.23, 1, 0.32, 1] }}
                          className="flex flex-col items-center"
                        >
                          <span className="text-[11.5px] font-medium text-[var(--text-tertiary)]">
                            {copy.totalSpent}
                          </span>
                          <AnimatedINR
                            value={dashboard.total_spent}
                            className="font-editorial mt-0.5 text-[24px] font-medium leading-tight text-[var(--text-primary)]"
                          />
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>
                </motion.div>
              ) : (
                <div className="flex h-full items-center justify-center text-[13.5px] text-[var(--text-tertiary)]">
                  {copy.noExpensesYet}
                </div>
              )}
            </div>

            {/* Interactive Legend Rows Synced to Donut Slices — Straight Crisp Dividers */}
            <ul
              onMouseLeave={() => setActiveSliceIndex(null)}
            >
              {categories.slice(0, 6).map((cat, idx) => {
                const isActive = activeSliceIndex === idx;
                const isDimmed = activeSliceIndex !== null && !isActive;
                return (
                  <li
                    key={cat.category}
                    className="border-t border-[var(--border-hairline)] first:border-t-0"
                  >
                    <div
                      onMouseEnter={() => setActiveSliceIndex(idx)}
                      onFocus={() => setActiveSliceIndex(idx)}
                      onBlur={() => setActiveSliceIndex(null)}
                      tabIndex={0}
                      className={`-mx-2 my-0.5 flex cursor-pointer items-center justify-between gap-2 rounded-[10px] px-2 py-2 text-[13px] transition-[background-color,opacity] duration-150 outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-sage)] ${
                        isActive ? "bg-[var(--bg-subtle)]" : ""
                      } ${isDimmed ? "opacity-55" : "opacity-100"}`}
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <span
                          className={`h-2.5 w-2.5 shrink-0 rounded-full transition-transform duration-150 ${
                            isActive ? "scale-125" : ""
                          }`}
                          style={{ backgroundColor: getCategoryColor(cat.category, theme) }}
                        />
                        <span className="truncate font-medium text-[var(--text-primary)]">
                          {copy.categories[cat.category] ?? cat.category}
                        </span>
                      </div>
                      <div className="tabular-nums-strict flex shrink-0 items-center gap-2.5 font-mono">
                        <span className="font-medium text-[var(--text-primary)]">
                          {formatINR(cat.amount)}
                        </span>
                        <span className="w-11 text-right text-[12px] text-[var(--text-tertiary)]">
                          {cat.percent}%
                        </span>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>

          {/* Compact Top Insight / Biggest Category Callout Pill — Balances Card Bottom Edge */}
          {topCategory && (
            <div className="relative z-10 mt-4 flex items-center justify-between gap-3 rounded-[14px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)]/75 px-3.5 py-2.5">
              <div className="flex min-w-0 items-center gap-2.5">
                <span
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[var(--bg-surface)]"
                  style={{ color: getCategoryColor(topCategory.category, theme) }}
                >
                  <TrendingUp className="h-3.5 w-3.5" strokeWidth={2} />
                </span>
                <div className="min-w-0">
                  <div className="text-[11px] font-medium text-[var(--text-tertiary)]">
                    {copy.topCategoryLabel}
                  </div>
                  <div className="truncate text-[13px] font-semibold text-[var(--text-primary)]">
                    {copy.categories[topCategory.category] ?? topCategory.category}
                  </div>
                </div>
              </div>
              <div className="tabular-nums-strict shrink-0 text-right font-mono">
                <div className="text-[13.5px] font-semibold text-[var(--text-primary)]">
                  {formatINR(topCategory.amount)}
                </div>
                <div className="text-[11px] text-[var(--text-tertiary)]">
                  {topCategory.percent}%
                </div>
              </div>
            </div>
          )}
        </SpotlightCard>

        {/* Recent Ledger (7 cols) — Straight Dividers + Tight View All Spacing */}
        <SpotlightCard
          id="recent-ledger-card"
          theme={theme}
          tiltMax={1.8}
          spotlightTone="neutral"
          className="h-full lg:col-span-7"
          innerClassName={`flex flex-col border bg-[var(--bg-surface)] p-6 transition-colors duration-300 ${
            ledgerArrived
              ? "border-[var(--accent-sage)]"
              : "border-[var(--border-hairline)]"
          }`}
          style={{ boxShadow: "var(--shadow-card)" }}
        >
          <div className="relative z-10">
            <div className="flex items-baseline justify-between gap-2">
              <div>
                <h2 className="font-editorial text-[23px] font-medium tracking-[-0.02em] text-[var(--text-primary)]">
                  {copy.recentLedger}
                </h2>
                <p className="mt-0.5 text-[13px] text-[var(--text-secondary)]">
                  {copy.ledgerSubtitle}
                </p>
              </div>
              <span className="tabular-nums-strict rounded-full border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 py-0.5 font-mono text-[11.5px] text-[var(--text-secondary)]">
                {totalTxns}
              </span>
            </div>

            <ul className="mt-4">
              <AnimatePresence mode="popLayout" initial={false}>
                {visibleTransactions.map((tx) => {
                  const SourceIcon = getExpenseIcon(tx);
                  const accent = getCategoryColor(tx.category, theme);
                  const relativeDate = formatRelativeDate(tx.date, copy);
                  const localizedCat = copy.categories[tx.category] ?? tx.category;

                  return (
                    <motion.li
                      key={tx.id}
                      layout="position"
                      initial={{ opacity: 0, y: -6, scale: 0.99 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={{ opacity: 0, scale: 0.97 }}
                      transition={{ type: "spring", bounce: 0, duration: 0.24 }}
                      className="border-t border-[var(--border-hairline)] first:border-t-0"
                    >
                      <div className="ledger-row-interactive -mx-2 my-0.5 flex items-center justify-between gap-3 rounded-[12px] px-2 py-3.5">
                        <div className="ledger-slide flex min-w-0 items-center gap-3.5">
                          <div
                            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[var(--border-hairline)] bg-[var(--bg-subtle)]"
                            style={{ color: accent }}
                          >
                            <SourceIcon
                              className="h-4 w-4"
                              strokeWidth={1.85}
                              aria-hidden="true"
                            />
                          </div>
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <span className="truncate text-[14px] font-semibold text-[var(--text-primary)]">
                                {tx.merchant}
                              </span>
                              <span className="hidden rounded-full bg-[var(--bg-subtle)] px-2 py-0.5 text-[11px] font-medium text-[var(--text-secondary)] sm:inline-block">
                                {localizedCat}
                              </span>
                            </div>
                            <div className="mt-0.5 truncate text-[12.5px] text-[var(--text-tertiary)]">
                              {localizeDemoNote(tx.merchant, tx.notes, language) ||
                                localizedCat}
                            </div>
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-2.5">
                          <div className="text-right">
                            <div className="tabular-nums-strict font-mono text-[14px] font-semibold text-[var(--text-primary)]">
                              {formatINR(tx.amount)}
                            </div>
                            <div className="mt-0.5 text-[11.5px] font-medium text-[var(--text-tertiary)]">
                              {relativeDate}
                            </div>
                          </div>
                          <button
                            type="button"
                            disabled={deletingId === tx.id}
                            onClick={() => handleDelete(tx.id)}
                            aria-label={copy.deleteEntryAria(tx.merchant)}
                            className="pressable flex h-8 w-8 items-center justify-center rounded-full text-[var(--text-tertiary)] opacity-70 transition-opacity hover:bg-[var(--accent-terracotta-soft)] hover:text-[var(--accent-terracotta-text)] hover:opacity-100 focus-visible:opacity-100"
                          >
                            <Trash2 className="h-3.5 w-3.5" strokeWidth={1.85} />
                          </button>
                        </div>
                      </div>
                    </motion.li>
                  );
                })}
              </AnimatePresence>
            </ul>
          </div>

          {totalTxns > 5 && (
            <div className="relative z-10 mt-1 border-t border-[var(--border-hairline)] pt-3">
              <button
                type="button"
                onClick={() => setShowAllLedger((v) => !v)}
                aria-expanded={showAllLedger}
                className="chip-lift pressable inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-subtle)]/75 text-[12.5px] font-semibold text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
              >
                <span>{showAllLedger ? copy.showLess : copy.viewAll(totalTxns)}</span>
                {showAllLedger ? (
                  <ChevronUp className="h-3.5 w-3.5" strokeWidth={2} />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5" strokeWidth={2} />
                )}
              </button>
            </div>
          )}
        </SpotlightCard>
      </div>
    </section>
  );
}
