import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import {
  ArrowUpRight,
  Loader2,
  Mic,
  Pause,
  Play,
  RefreshCw,
  ScanLine,
  Trash2,
  Volume2,
} from "lucide-react";
import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from "recharts";
import { toast } from "sonner";
import { AnimatedINR } from "./AnimatedNumber";
import { fetchVoiceCoach } from "../lib/api";
import { UI_COPY } from "../lib/i18n";
import {
  CATEGORY_COLORS,
  LANGUAGES,
  formatINR,
  formatRelativeDate,
} from "../lib/languages";
import type { DashboardData, LanguageCode, VoiceCoachResponse } from "../lib/types";

interface BentoInsightsProps {
  dashboard: DashboardData;
  language: LanguageCode;
  dimmed?: boolean;
  onDeleteExpense: (id: number) => Promise<void>;
}

const BAR_COUNT = 26;
const IDLE_BARS = [
  0.22, 0.34, 0.48, 0.3, 0.56, 0.4, 0.26, 0.46, 0.58, 0.36, 0.24, 0.52, 0.42,
  0.32, 0.54, 0.38, 0.26, 0.5, 0.42, 0.34, 0.52, 0.38, 0.28, 0.44, 0.34, 0.22,
];

export function BentoInsights({
  dashboard,
  language,
  dimmed = false,
  onDeleteExpense,
}: BentoInsightsProps) {
  const [coachLoading, setCoachLoading] = useState(false);
  const [coach, setCoach] = useState<VoiceCoachResponse | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [showEnglish, setShowEnglish] = useState(false);
  const [deletingId, setDeletingId] = useState<number | null>(null);

  const prefersReduced = Boolean(useReducedMotion());
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioUrlRef = useRef<string | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const rafRef = useRef<number | null>(null);
  const barRefs = useRef<(HTMLSpanElement | null)[]>([]);

  const activeLang = LANGUAGES.find((l) => l.code === language) ?? LANGUAGES[0];
  const copy = UI_COPY[language] ?? UI_COPY["en-IN"];

  function resetBars(hasCoach: boolean) {
    barRefs.current.forEach((bar, i) => {
      if (!bar) return;
      const h = hasCoach ? IDLE_BARS[i] * 0.65 : 0.18;
      bar.style.transform = `scaleY(${h})`;
      bar.style.opacity = hasCoach ? "0.6" : "0.3";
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
      // Sample low-to-mid voice frequencies where speech energy lives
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
    resetBars(false);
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
    const toastId = toast.loading(
      `Preparing your ${activeLang.native} briefing...`,
      { description: "Summarizing this month's spending" }
    );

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

      // Wire real Web Audio AnalyserNode to drive waveform bars directly from Bulbul audio
      try {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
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
        resetBars(true);
      };
      audio.onended = () => {
        setIsPlaying(false);
        stopWaveformLoop();
        resetBars(true);
      };

      toast.success(`Briefing ready in ${activeLang.native}`, {
        id: toastId,
      });

      await audio.play().catch(() => {
        setIsPlaying(false);
        resetBars(true);
      });
    } catch (err) {
      toast.error("Voice coach failed", {
        id: toastId,
        description:
          err instanceof Error ? err.message : "Could not generate audio briefing",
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

  const canPlay = Boolean(coach) && !coachLoading;

  return (
    <div
      className={`grid grid-cols-1 gap-5 transition-opacity duration-300 lg:grid-cols-12 ${
        dimmed ? "opacity-55" : "opacity-100"
      }`}
    >
      {/* Voice Money Coach (5 cols — compact vertical flow, no dead gap) */}
      <section
        aria-label={copy.coachTitle}
        className="flex flex-col justify-start gap-4 rounded-[22px] border border-white/[0.08] bg-[#090b0e] p-5 sm:p-6 lg:col-span-5"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="font-display text-[19px] font-semibold tracking-[-0.02em] text-white">
              {copy.coachTitle}
            </h2>
            <p className="mt-1 text-[13.5px] leading-[1.45] text-[#a5aeb8]">
              {copy.coachSubtitle}
            </p>
          </div>
          <span className="shrink-0 rounded-full border border-white/12 bg-[#12161c] px-2.5 py-1 text-[11.5px] font-medium text-[#cfd6df]">
            {activeLang.native}
          </span>
        </div>

        {/* Real Audio-Driven Waveform Console */}
        <div className="rounded-[16px] border border-white/[0.09] bg-[#10141a] p-4">
          <div className="flex items-center gap-4">
            <button
              type="button"
              disabled={!canPlay}
              onClick={togglePlayback}
              aria-label={
                !coach
                  ? "Generate a briefing first to play audio"
                  : isPlaying
                  ? "Pause voice briefing"
                  : "Play voice briefing"
              }
              className="pressable flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-white text-black hover:bg-white/90 disabled:cursor-not-allowed disabled:bg-white/15 disabled:text-[#8b949e]"
            >
              {coachLoading ? (
                <Loader2 className="h-5 w-5 animate-spin" />
              ) : isPlaying ? (
                <Pause className="h-5 w-5 fill-current" />
              ) : (
                <Play className="ml-0.5 h-5 w-5 fill-current" />
              )}
            </button>

            {/* 26 Frequency-Driven AnalyserNode Bars */}
            <div
              className="flex h-12 flex-1 items-center justify-between gap-[3px]"
              aria-hidden="true"
            >
              {IDLE_BARS.map((val, idx) => (
                <span
                  key={idx}
                  ref={(el) => {
                    barRefs.current[idx] = el;
                  }}
                  style={{
                    transform: `scaleY(${coach ? val * 0.65 : 0.18})`,
                    opacity: coach ? 0.6 : 0.3,
                  }}
                  className={`h-full w-[3px] origin-center rounded-full transition-colors duration-200 ${
                    isPlaying ? "bg-accent-teal" : "bg-white/75"
                  }`}
                />
              ))}
            </div>
          </div>

          <div className="mt-3.5 flex items-center justify-between gap-2 border-t border-white/[0.07] pt-3">
            <div className="flex min-w-0 items-center gap-2 text-[12.5px] text-[#a5aeb8]">
              <Volume2 className="h-3.5 w-3.5 shrink-0 text-accent-teal" strokeWidth={1.85} />
              <span className="truncate">
                {coachLoading
                  ? "Generating audio..."
                  : isPlaying
                  ? `Playing · ${activeLang.native}`
                  : coach
                  ? "Ready to replay"
                  : "Generate a briefing to listen"}
              </span>
            </div>

            <button
              type="button"
              disabled={coachLoading}
              onClick={handleGenerateCoach}
              className="pressable inline-flex h-8 min-w-[98px] shrink-0 items-center justify-center gap-1.5 rounded-full bg-white px-3.5 text-[12px] font-semibold text-black hover:bg-white/90 disabled:opacity-50"
            >
              <RefreshCw
                className={`h-3 w-3 ${coachLoading ? "animate-spin" : ""}`}
                strokeWidth={2.2}
              />
              <span>{coach ? copy.refresh : copy.briefMe}</span>
            </button>
          </div>
        </div>

        {/* Briefing Script Panel */}
        <AnimatePresence mode="wait" initial={false}>
          {coach ? (
            <motion.div
              key={`${coach.language}-${showEnglish}`}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.16 }}
              className="rounded-[14px] border border-white/[0.08] bg-[#0e1217] p-4"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11.5px] font-medium text-[#54f0c5]">
                  {LANGUAGES.find((l) => l.code === coach.language)?.native ?? coach.language}
                </span>
                {coach.language !== "en-IN" && (
                  <button
                    type="button"
                    onClick={() => setShowEnglish((v) => !v)}
                    className="text-[12px] font-medium text-[#b4bcc6] underline decoration-white/30 underline-offset-4 hover:text-white"
                  >
                    {showEnglish ? "Show original" : "Show English"}
                  </button>
                )}
              </div>
              <p className="mt-2 text-[13.5px] leading-[1.68] text-white/92">
                {showEnglish ? coach.english_text : coach.text}
              </p>
            </motion.div>
          ) : (
            <div className="rounded-[14px] border border-white/[0.07] bg-[#0d1015] p-4 text-[13px] leading-[1.6] text-[#a1a9b3]">
              Tap <span className="font-medium text-white">{copy.briefMe}</span> to get a short spoken summary of your spending pace and one tip to stay under budget in{" "}
              <span className="font-medium text-white">{activeLang.native}</span>.
            </div>
          )}
        </AnimatePresence>
      </section>

      {/* Spend Mix (3 cols) */}
      <section
        aria-label={copy.spendMix}
        className="flex flex-col justify-between rounded-[22px] border border-white/[0.08] bg-[#090b0e] p-5 sm:p-6 lg:col-span-3"
      >
        <div>
          <h2 className="font-display text-[19px] font-semibold tracking-[-0.02em] text-white">
            {copy.spendMix}
          </h2>
          <p className="mt-1 text-[13.5px] text-[#a5aeb8]">{copy.byCategory}</p>
        </div>

        <div className="relative my-3 h-48 w-full">
          {dashboard.category_breakdown.length > 0 ? (
            <>
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={dashboard.category_breakdown}
                    dataKey="amount"
                    nameKey="category"
                    cx="50%"
                    cy="50%"
                    innerRadius={56}
                    outerRadius={80}
                    paddingAngle={3}
                    stroke="none"
                    isAnimationActive={!prefersReduced}
                    animationDuration={420}
                  >
                    {dashboard.category_breakdown.map((entry) => (
                      <Cell
                        key={entry.category}
                        fill={CATEGORY_COLORS[entry.category] ?? "#94a3b8"}
                      />
                    ))}
                  </Pie>
                  <Tooltip
                    formatter={(val: number) => formatINR(val)}
                    contentStyle={{
                      backgroundColor: "#13161a",
                      border: "1px solid rgba(255,255,255,0.16)",
                      borderRadius: "12px",
                      fontSize: "12.5px",
                      color: "#ffffff",
                    }}
                    itemStyle={{ color: "#ffffff" }}
                  />
                </PieChart>
              </ResponsiveContainer>
              <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
                <span className="text-[11.5px] text-[#a5aeb8]">Total</span>
                <AnimatedINR
                  value={dashboard.total_spent}
                  className="font-mono text-[15px] font-semibold text-white"
                />
              </div>
            </>
          ) : (
            <div className="flex h-full items-center justify-center text-[13px] text-[#a1a9b3]">
              No expenses yet
            </div>
          )}
        </div>

        <ul className="space-y-2.5">
          {dashboard.category_breakdown.slice(0, 5).map((cat) => (
            <li
              key={cat.category}
              className="flex items-center justify-between gap-2 text-[12.5px]"
            >
              <div className="flex min-w-0 items-center gap-2">
                <span
                  className="h-2.5 w-2.5 shrink-0 rounded-full"
                  style={{
                    backgroundColor: CATEGORY_COLORS[cat.category] ?? "#94a3b8",
                  }}
                />
                <span className="truncate text-[#d5dce4]">{cat.category}</span>
              </div>
              <div className="tabular-nums-strict flex shrink-0 items-center gap-2 font-mono">
                <span className="font-medium text-white">{formatINR(cat.amount)}</span>
                <span className="w-10 text-right text-[11.5px] text-[#9ea7b2]">
                  {cat.percent}%
                </span>
              </div>
            </li>
          ))}
        </ul>
      </section>

      {/* Recent Ledger (4 cols — relative Today/Yesterday dates + generous bottom padding so last row never clips) */}
      <section
        aria-label={copy.recentLedger}
        className="flex flex-col rounded-[22px] border border-white/[0.08] bg-[#090b0e] p-5 sm:p-6 lg:col-span-4"
      >
        <div className="flex items-start justify-between gap-2">
          <div>
            <h2 className="font-display text-[19px] font-semibold tracking-[-0.02em] text-white">
              {copy.recentLedger}
            </h2>
            <p className="mt-1 text-[13.5px] text-[#a5aeb8]">{copy.ledgerSubtitle}</p>
          </div>
          <span className="tabular-nums-strict shrink-0 rounded-full border border-white/12 bg-[#12161c] px-2.5 py-1 font-mono text-[11.5px] text-[#cfd6df]">
            {dashboard.recent_transactions.length}
          </span>
        </div>

        <div className="mt-4 max-h-[368px] flex-1 overflow-y-auto pr-1.5 pb-5 [overscroll-behavior:contain]">
          <ul className="divide-y divide-white/[0.07]">
            <AnimatePresence mode="popLayout" initial={false}>
              {dashboard.recent_transactions.map((tx) => {
                const SourceIcon =
                  tx.source === "voice"
                    ? Mic
                    : tx.source === "receipt"
                    ? ScanLine
                    : ArrowUpRight;

                const accent = CATEGORY_COLORS[tx.category] ?? "#94a3b8";
                const relativeDate = formatRelativeDate(tx.date, {
                  today: copy.today,
                  yesterday: copy.yesterday,
                });

                return (
                  <motion.li
                    key={tx.id}
                    layout="position"
                    initial={{ opacity: 0, y: -8, scale: 0.98 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, scale: 0.96 }}
                    transition={{ type: "spring", bounce: 0, duration: 0.26 }}
                    className="group flex items-center justify-between gap-3 py-3 first:pt-1"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <div
                        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[11px] border border-white/11 bg-[#12161c]"
                        style={{ color: accent }}
                      >
                        <SourceIcon className="h-4 w-4" strokeWidth={1.85} aria-hidden="true" />
                      </div>
                      <div className="min-w-0">
                        <div className="truncate text-[13.5px] font-medium text-white">
                          {tx.merchant}
                        </div>
                        <div className="mt-0.5 truncate text-[12px] text-[#a1a9b3]">
                          {tx.notes || tx.category}
                        </div>
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-2">
                      <div className="text-right">
                        <div className="tabular-nums-strict font-mono text-[13.5px] font-semibold text-white">
                          {formatINR(tx.amount)}
                        </div>
                        <div className="mt-0.5 text-[11.5px] font-medium text-[#9ea7b2]">
                          {relativeDate}
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={deletingId === tx.id}
                        onClick={() => handleDelete(tx.id)}
                        aria-label={`Delete ${tx.merchant}`}
                        className="pressable flex h-8 w-8 items-center justify-center rounded-full text-[#9ea7b2] opacity-75 transition-opacity hover:bg-accent-danger/18 hover:text-[#ff7d8a] sm:opacity-0 sm:group-hover:opacity-100 focus-visible:opacity-100"
                      >
                        <Trash2 className="h-3.5 w-3.5" strokeWidth={1.85} />
                      </button>
                    </div>
                  </motion.li>
                );
              })}
            </AnimatePresence>
          </ul>
        </div>
      </section>
    </div>
  );
}
