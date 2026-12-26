import { useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { CheckCircle2, Clock, Loader2, ShieldAlert, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { runImpulseCheck } from "../lib/api";
import { UI_COPY } from "../lib/i18n";
import { formatINR } from "../lib/languages";
import type { ImpulseCheckResponse, LanguageCode } from "../lib/types";

interface ImpulseOracleProps {
  language: LanguageCode;
  remainingBudget: number;
}

const PRESETS = [
  { label: "Filter coffee", item: "Filter Coffee & Dosa", price: 220 },
  { label: "Running shoes", item: "Running Shoes", price: 5499 },
  { label: "Headphones", item: "Noise-Cancelling Headphones", price: 14999 },
];

const GAUGE_WAVE_DELAYS = [0.2, 0.225, 0.248, 0.268, 0.286, 0.302, 0.316, 0.328, 0.338, 0.346];
const EASE_OUT_STRONG = [0.23, 1, 0.32, 1] as const;

export function ImpulseOracle({ language, remainingBudget }: ImpulseOracleProps) {
  const [item, setItem] = useState("");
  const [price, setPrice] = useState("");
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<ImpulseCheckResponse | null>(null);
  const prefersReduced = Boolean(useReducedMotion());

  const copy = UI_COPY[language] ?? UI_COPY["en-IN"];
  const numericPrice = Number(price);
  const canSubmit = item.trim().length > 0 && Number.isFinite(numericPrice) && numericPrice > 0;

  async function evaluate(nextItem: string, nextPrice: number) {
    if (!nextItem.trim() || !Number.isFinite(nextPrice) || nextPrice <= 0) return;
    setLoading(true);
    const toastId = toast.loading(`Evaluating ${nextItem.trim()}...`, {
      description: `Weighing ${formatINR(nextPrice)} against ${formatINR(remainingBudget)} left`,
    });
    try {
      const data = await runImpulseCheck(nextItem.trim(), nextPrice, language);
      setResult(data);
      const pct = Math.round(data.top_probability * 100);
      toast.success(`Verdict: ${data.verdict} (${pct}% confidence)`, {
        id: toastId,
        description: `Impact ${data.score.toFixed(1)}/10 · ${formatINR(data.remaining_after)} remaining after`,
      });
    } catch (err) {
      toast.error("Impulse check failed", {
        id: toastId,
        description: err instanceof Error ? err.message : "Could not evaluate purchase",
      });
    } finally {
      setLoading(false);
    }
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!canSubmit) return;
    evaluate(item, numericPrice);
  }

  const verdict = result?.verdict?.toUpperCase() as "BUY" | "WAIT" | "SKIP" | undefined;

  const theme =
    verdict === "BUY"
      ? {
          border: "border-accent-teal/55",
          shadow: "0 20px 44px -18px rgba(0, 168, 126, 0.45)",
          glow: "radial-gradient(circle at 86% 14%, rgba(0,168,126,0.26), transparent 60%)",
          badge: "bg-accent-teal/18 text-[#54f4c8] border-accent-teal/50",
          gaugeActive: "bg-accent-teal shadow-[0_0_8px_rgba(0,168,126,0.55)]",
          Icon: CheckCircle2,
        }
      : verdict === "WAIT"
      ? {
          border: "border-accent-warning/55",
          shadow: "0 20px 44px -18px rgba(236, 126, 0, 0.45)",
          glow: "radial-gradient(circle at 86% 14%, rgba(236,126,0,0.26), transparent 60%)",
          badge: "bg-accent-warning/18 text-[#ffc573] border-accent-warning/50",
          gaugeActive: "bg-accent-warning shadow-[0_0_8px_rgba(236,126,0,0.55)]",
          Icon: Clock,
        }
      : {
          border: "border-accent-danger/55",
          shadow: "0 20px 44px -18px rgba(226, 59, 74, 0.48)",
          glow: "radial-gradient(circle at 86% 14%, rgba(226,59,74,0.28), transparent 60%)",
          badge: "bg-accent-danger/18 text-[#ff8793] border-accent-danger/50",
          gaugeActive: "bg-accent-danger shadow-[0_0_8px_rgba(226,59,74,0.55)]",
          Icon: ShieldAlert,
        };

  const buyPct = Math.round((result?.probabilities?.BUY ?? 0) * 100);
  const waitPct = Math.round((result?.probabilities?.WAIT ?? 0) * 100);
  const skipPct = Math.round((result?.probabilities?.SKIP ?? 0) * 100);
  const filledSegments = result ? Math.round(result.score) : 0;

  return (
    <section
      aria-label={copy.impulseTitle}
      className="relative overflow-hidden rounded-[22px] border border-white/[0.08] bg-[#090b0e] p-5 sm:p-6"
    >
      <div>
        <h2 className="font-display text-[19px] font-semibold tracking-[-0.02em] text-white">
          {copy.impulseTitle}
        </h2>
        <p className="mt-1 text-[13.5px] leading-[1.45] text-[#a5aeb8]">
          {copy.impulseSubtitle}
        </p>
      </div>

      {/* Input form */}
      <form onSubmit={handleSubmit} className="mt-4 space-y-3">
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-12">
          <div className="sm:col-span-7">
            <label htmlFor="impulse-item-input" className="sr-only">
              Item name
            </label>
            <input
              id="impulse-item-input"
              type="text"
              placeholder="What are you eyeing? (e.g. AirPods)"
              value={item}
              onChange={(e) => setItem(e.target.value)}
              className="h-11 w-full rounded-[12px] border border-white/14 bg-[#11151b] px-3.5 text-[14px] text-white placeholder:text-[#8b949e] outline-none transition-colors duration-150 focus-visible:border-accent-teal"
            />
          </div>

          <div className="relative sm:col-span-5">
            <label htmlFor="impulse-price-input" className="sr-only">
              Price in rupees
            </label>
            <span
              aria-hidden="true"
              className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 font-mono text-[14px] text-[#9ea7b2]"
            >
              ₹
            </span>
            <input
              id="impulse-price-input"
              type="number"
              min={1}
              step="any"
              placeholder="Price"
              value={price}
              onChange={(e) => setPrice(e.target.value)}
              className="tabular-nums-strict h-11 w-full rounded-[12px] border border-white/14 bg-[#11151b] pl-7 pr-3.5 font-mono text-[14px] text-white placeholder:text-[#8b949e] outline-none transition-colors duration-150 focus-visible:border-accent-teal"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap gap-1.5">
            {PRESETS.map((p) => (
              <button
                key={p.item}
                type="button"
                disabled={loading}
                onClick={() => {
                  setItem(p.item);
                  setPrice(String(p.price));
                  evaluate(p.item, p.price);
                }}
                className="pressable rounded-full border border-white/12 bg-[#12161c] px-2.5 py-1 text-[11.5px] font-medium text-[#c5cdd7] hover:border-white/28 hover:text-white disabled:opacity-45"
              >
                {p.label} {formatINR(p.price)}
              </button>
            ))}
          </div>

          <button
            type="submit"
            disabled={!canSubmit || loading}
            className="pressable inline-flex h-10 min-w-[122px] items-center justify-center gap-2 rounded-full bg-white px-5 text-[13.5px] font-semibold text-black hover:bg-white/90 disabled:cursor-not-allowed disabled:bg-white/15 disabled:text-[#8b949e]"
          >
            {loading ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                <span>{copy.checking}</span>
              </>
            ) : (
              <>
                <Sparkles className="h-3.5 w-3.5" strokeWidth={2} />
                <span>{copy.evaluate}</span>
              </>
            )}
          </button>
        </div>
      </form>

      {/* Smooth 3D Card Flip Verdict Reveal */}
      <div className="[perspective:1200px]">
        <AnimatePresence mode="wait">
          {result && verdict && (
            <motion.div
              key={`${result.item}-${result.price}-${result.verdict}-${result.language}`}
              initial={
                prefersReduced
                  ? { opacity: 0 }
                  : { rotateY: -82, opacity: 0, scale: 0.95 }
              }
              animate={{ rotateY: 0, opacity: 1, scale: 1 }}
              exit={
                prefersReduced
                  ? { opacity: 0 }
                  : { rotateY: 45, opacity: 0, scale: 0.96, transition: { duration: 0.18 } }
              }
              transition={
                prefersReduced
                  ? { duration: 0.2 }
                  : { type: "spring", bounce: 0, duration: 0.54 }
              }
              style={{
                transformStyle: "preserve-3d",
                backfaceVisibility: "hidden",
                backgroundImage: theme.glow,
                boxShadow: theme.shadow,
              }}
              className={`relative mt-4 overflow-hidden rounded-[16px] border bg-[#101419] p-4 ${theme.border}`}
            >
              {/* Verdict badge & confidence */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <span
                    className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 font-display text-[13px] font-semibold tracking-[0.04em] ${theme.badge}`}
                  >
                    <theme.Icon className="h-3.5 w-3.5" strokeWidth={2.2} />
                    {verdict}
                  </span>
                  <span className="tabular-nums-strict font-mono text-[13px] font-medium text-white">
                    {Math.round(result.top_probability * 100)}% confidence
                  </span>
                </div>

                <span className="tabular-nums-strict font-mono text-[12px] text-[#b0b8c3]">
                  {result.budget_percent}% of left
                </span>
              </div>

              {/* Calibrated 3-way Probability Bar */}
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={{ delay: 0.12, duration: 0.2 }}
                className="mt-3.5"
              >
                <div className="flex h-2 w-full overflow-hidden rounded-full bg-white/[0.09]">
                  <motion.div
                    initial={{ scaleX: 0 }}
                    animate={{ scaleX: 1 }}
                    transition={{ delay: 0.14, duration: 0.42, ease: EASE_OUT_STRONG }}
                    style={{ width: `${buyPct}%`, transformOrigin: "left" }}
                    className="h-full bg-accent-teal"
                  />
                  <motion.div
                    initial={{ scaleX: 0 }}
                    animate={{ scaleX: 1 }}
                    transition={{ delay: 0.17, duration: 0.42, ease: EASE_OUT_STRONG }}
                    style={{ width: `${waitPct}%`, transformOrigin: "left" }}
                    className="h-full bg-accent-warning"
                  />
                  <motion.div
                    initial={{ scaleX: 0 }}
                    animate={{ scaleX: 1 }}
                    transition={{ delay: 0.2, duration: 0.42, ease: EASE_OUT_STRONG }}
                    style={{ width: `${skipPct}%`, transformOrigin: "left" }}
                    className="h-full bg-accent-danger"
                  />
                </div>
                <div className="tabular-nums-strict mt-1.5 flex justify-between font-mono text-[11.5px] text-[#a5aeb8]">
                  <span>BUY {buyPct}%</span>
                  <span>WAIT {waitPct}%</span>
                  <span>SKIP {skipPct}%</span>
                </div>
              </motion.div>

              {/* 1-10 Budget Impact Gauge */}
              <div className="mt-3.5 rounded-[12px] border border-white/[0.08] bg-black/35 p-3">
                <div className="flex items-center justify-between text-[12px]">
                  <span className="text-[#b0b8c3]">Budget impact</span>
                  <span className="tabular-nums-strict font-mono font-semibold text-white">
                    {result.score.toFixed(1)} / 10
                  </span>
                </div>
                <div className="mt-2 grid grid-cols-10 gap-1">
                  {Array.from({ length: 10 }, (_, idx) => {
                    const active = idx < filledSegments;
                    return (
                      <motion.div
                        key={idx}
                        initial={{ scaleY: 0.35, opacity: 0.2 }}
                        animate={{ scaleY: 1, opacity: 1 }}
                        transition={{
                          delay: prefersReduced ? 0 : GAUGE_WAVE_DELAYS[idx],
                          duration: 0.22,
                          ease: EASE_OUT_STRONG,
                        }}
                        className={`h-2 origin-bottom rounded-[3px] ${
                          active ? theme.gaugeActive : "bg-white/[0.09]"
                        }`}
                      />
                    );
                  })}
                </div>
              </div>

              {/* Localized reason */}
              <motion.div
                initial={{ opacity: 0, y: 4 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: 0.24, duration: 0.22, ease: EASE_OUT_STRONG }}
              >
                <p className="mt-3 text-[13px] leading-[1.6] text-white/92">
                  {result.reason}
                </p>
                <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.08] pt-2.5 text-[12px] text-[#a5aeb8]">
                  <span>After this purchase</span>
                  <span className="tabular-nums-strict font-mono font-medium text-white">
                    {formatINR(result.remaining_after)} left
                  </span>
                </div>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </section>
  );
}
