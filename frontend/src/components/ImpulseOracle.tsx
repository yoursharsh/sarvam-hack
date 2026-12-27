import { useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { CheckCircle2, Clock, Loader2, ShieldAlert, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { runImpulseCheck } from "../lib/api";
import { UI_COPY } from "../lib/i18n";
import { formatINR } from "../lib/languages";
import type { ResolvedTheme } from "../lib/theme";
import type { ImpulseCheckResponse, LanguageCode } from "../lib/types";
import { SpotlightCard } from "./SpotlightCard";

interface ImpulseOracleProps {
  language: LanguageCode;
  remainingBudget: number;
  theme: ResolvedTheme;
}

const GAUGE_WAVE_DELAYS = [0.2, 0.225, 0.248, 0.268, 0.286, 0.302, 0.316, 0.328, 0.338, 0.346];
const EASE_OUT_STRONG = [0.23, 1, 0.32, 1] as const;

export function ImpulseOracle({
  language,
  remainingBudget,
  theme,
}: ImpulseOracleProps) {
  const [item, setItem] = useState("");
  const [price, setPrice] = useState("");
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<ImpulseCheckResponse | null>(null);
  const prefersReduced = Boolean(useReducedMotion());

  const copy = UI_COPY[language] ?? UI_COPY["en-IN"];
  const numericPrice = Number(price);
  const canSubmit =
    item.trim().length > 0 && Number.isFinite(numericPrice) && numericPrice > 0;

  const presets = [
    { label: copy.presetCoffee, item: "Filter Coffee & Dosa", price: 220 },
    { label: copy.presetShoes, item: "Running Shoes", price: 5499 },
    { label: copy.presetHeadphones, item: "Noise-Cancelling Headphones", price: 14999 },
  ];

  async function evaluate(nextItem: string, nextPrice: number) {
    if (!nextItem.trim() || !Number.isFinite(nextPrice) || nextPrice <= 0) return;
    setLoading(true);
    const toastId = toast.loading(copy.checking, {
      description: `${nextItem.trim()} · ${formatINR(nextPrice)}`,
    });
    try {
      const data = await runImpulseCheck(nextItem.trim(), nextPrice, language);
      setResult(data);
      const pct = Math.round(data.top_probability * 100);
      toast.success(`${data.verdict} (${pct}%)`, {
        id: toastId,
        description: `${data.score.toFixed(1)}/10 · ${formatINR(data.remaining_after)} ${copy.leftLabel}`,
      });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not evaluate purchase", {
        id: toastId,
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

  const verdictStyle =
    verdict === "BUY"
      ? {
          border: "border-[var(--accent-sage-border)]",
          tint: "bg-[var(--accent-sage-soft)]",
          glow:
            "radial-gradient(280px circle at 18% 0%, var(--accent-sage-soft), transparent 70%)",
          badge:
            "border-[var(--accent-sage-border)] bg-[var(--accent-sage-soft)] text-[var(--accent-sage)]",
          gaugeActive: "bg-[var(--accent-sage)]",
          Icon: CheckCircle2,
          tone: "sage" as const,
        }
      : verdict === "WAIT"
      ? {
          border: "border-[var(--accent-ochre-border)]",
          tint: "bg-[var(--accent-ochre-soft)]",
          glow:
            "radial-gradient(280px circle at 18% 0%, var(--accent-ochre-soft), transparent 70%)",
          badge:
            "border-[var(--accent-ochre-border)] bg-[var(--accent-ochre-soft)] text-[var(--accent-ochre-text)]",
          gaugeActive: "bg-[var(--accent-ochre)]",
          Icon: Clock,
          tone: "ochre" as const,
        }
      : {
          border: "border-[var(--accent-terracotta-border)]",
          tint: "bg-[var(--accent-terracotta-soft)]",
          glow:
            "radial-gradient(280px circle at 18% 0%, var(--accent-terracotta-soft), transparent 70%)",
          badge:
            "border-[var(--accent-terracotta-border)] bg-[var(--accent-terracotta-soft)] text-[var(--accent-terracotta-text)]",
          gaugeActive: "bg-[var(--accent-terracotta)]",
          Icon: ShieldAlert,
          tone: "terracotta" as const,
        };

  const buyPct = Math.round((result?.probabilities?.BUY ?? 0) * 100);
  const waitPct = Math.round((result?.probabilities?.WAIT ?? 0) * 100);
  const skipPct = Math.round((result?.probabilities?.SKIP ?? 0) * 100);
  const filledSegments = result ? Math.round(result.score) : 0;

  // Keeps remainingBudget used cleanly for aria context
  const budgetHint = `${formatINR(remainingBudget)} ${copy.leftLabel}`;

  return (
    <SpotlightCard
      as="section"
      ariaLabel={copy.impulseTitle}
      theme={theme}
      tiltMax={2.4}
      spotlightTone={verdict ? verdictStyle.tone : "ochre"}
      className="h-full"
      innerClassName="flex flex-col justify-between border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6"
      style={{ boxShadow: "var(--shadow-card)" }}
    >
      <div className="relative z-10 flex flex-1 flex-col">
        <div className="flex items-baseline justify-between gap-2">
          <div>
            <h2 className="font-editorial text-[23px] font-medium tracking-[-0.02em] text-[var(--text-primary)]">
              {copy.impulseTitle}
            </h2>
            <p className="mt-1 text-[13.5px] leading-[1.5] text-[var(--text-secondary)]">
              {copy.impulseSubtitle}
            </p>
          </div>
          <span className="sr-only">{budgetHint}</span>
        </div>

        {/* Input Form — Flush-Aligned Inputs, Tactile Chips, Full-Width Primary CTA */}
        <form onSubmit={handleSubmit} className="mt-5 flex flex-1 flex-col justify-between gap-3.5">
          <div className="space-y-3">
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-12">
              <div className="sm:col-span-7">
                <label htmlFor="impulse-item-input" className="sr-only">
                  {copy.itemPlaceholder}
                </label>
                <input
                  id="impulse-item-input"
                  type="text"
                  placeholder={copy.itemPlaceholder}
                  value={item}
                  onChange={(e) => setItem(e.target.value)}
                  className="h-11 w-full rounded-[12px] border border-[var(--border-input)] bg-[var(--bg-canvas)] px-3.5 text-base text-[var(--text-primary)] placeholder:text-[var(--text-tertiary)] outline-none transition-colors duration-150 focus-visible:border-[var(--accent-sage)] sm:text-[14px]"
                />
              </div>

              <div className="relative sm:col-span-5">
                <label htmlFor="impulse-price-input" className="sr-only">
                  {copy.pricePlaceholder}
                </label>
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 font-mono text-[14px] text-[var(--text-tertiary)]"
                >
                  ₹
                </span>
                <input
                  id="impulse-price-input"
                  type="number"
                  min={1}
                  step="any"
                  placeholder={copy.pricePlaceholder}
                  value={price}
                  onChange={(e) => setPrice(e.target.value)}
                  className="tabular-nums-strict h-11 w-full rounded-[12px] border border-[var(--border-input)] bg-[var(--bg-canvas)] pl-7 pr-3.5 font-mono text-base text-[var(--text-primary)] placeholder:text-[var(--text-tertiary)] outline-none transition-colors duration-150 focus-visible:border-[var(--accent-sage)] sm:text-[14px]"
                />
              </div>
            </div>

            {/* Tactile Lifted Preset Chips */}
            <div className="flex flex-wrap gap-2">
              {presets.map((p) => (
                <button
                  key={p.item}
                  type="button"
                  disabled={loading}
                  onClick={() => {
                    setItem(p.label);
                    setPrice(String(p.price));
                    evaluate(p.item, p.price);
                  }}
                  className="chip-lift pressable rounded-full border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 py-1.5 text-[12px] font-medium text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] disabled:opacity-45"
                >
                  {p.label} {formatINR(p.price)}
                </button>
              ))}
            </div>
          </div>

          {/* Flush Full-Width Evaluate Button — Eliminates Floating Void & Matches Input Geometry */}
          <button
            type="submit"
            disabled={!canSubmit || loading}
            className="pressable inline-flex h-11 w-full items-center justify-center gap-2 rounded-[12px] bg-[var(--btn-primary-bg)] px-5 text-[13.5px] font-semibold text-[var(--btn-primary-fg)] hover:bg-[var(--btn-primary-bg-hover)] disabled:cursor-not-allowed disabled:opacity-40"
          >
            {loading ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                <span>{copy.checking}</span>
              </>
            ) : (
              <>
                <Sparkles className="h-4 w-4" strokeWidth={2} />
                <span>{copy.evaluate}</span>
              </>
            )}
          </button>
        </form>
      </div>

      {/* Smooth 3D Card Flip Verdict Reveal */}
      <div className="relative z-10 [perspective:1200px]">
        <AnimatePresence mode="wait">
          {result && verdict && (
            <motion.div
              key={`${result.item}-${result.price}-${result.verdict}-${result.language}`}
              initial={
                prefersReduced
                  ? { opacity: 0 }
                  : { rotateY: -82, opacity: 0, scale: 0.96 }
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
                backgroundImage: verdictStyle.glow,
              }}
              className={`relative mt-5 overflow-hidden rounded-[16px] border p-4 ${verdictStyle.border} ${verdictStyle.tint}`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <span
                    className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[12.5px] font-semibold tracking-[0.04em] ${verdictStyle.badge}`}
                  >
                    <verdictStyle.Icon className="h-3.5 w-3.5" strokeWidth={2.2} />
                    {verdict}
                  </span>
                  <span className="tabular-nums-strict font-mono text-[13px] font-medium text-[var(--text-primary)]">
                    {Math.round(result.top_probability * 100)}% {copy.confidenceLabel}
                  </span>
                </div>

                <span className="tabular-nums-strict font-mono text-[12px] text-[var(--text-secondary)]">
                  {result.budget_percent}% {copy.ofLeftLabel}
                </span>
              </div>

              {/* Calibrated 3-way Probability Bar */}
              <div className="mt-3.5">
                <div className="flex h-2 w-full overflow-hidden rounded-full bg-[var(--bg-subtle)]">
                  <motion.div
                    initial={{ scaleX: 0 }}
                    animate={{ scaleX: 1 }}
                    transition={{ delay: 0.14, duration: 0.42, ease: EASE_OUT_STRONG }}
                    style={{ width: `${buyPct}%`, transformOrigin: "left" }}
                    className="h-full bg-[var(--accent-sage)]"
                  />
                  <motion.div
                    initial={{ scaleX: 0 }}
                    animate={{ scaleX: 1 }}
                    transition={{ delay: 0.17, duration: 0.42, ease: EASE_OUT_STRONG }}
                    style={{ width: `${waitPct}%`, transformOrigin: "left" }}
                    className="h-full bg-[var(--accent-ochre)]"
                  />
                  <motion.div
                    initial={{ scaleX: 0 }}
                    animate={{ scaleX: 1 }}
                    transition={{ delay: 0.2, duration: 0.42, ease: EASE_OUT_STRONG }}
                    style={{ width: `${skipPct}%`, transformOrigin: "left" }}
                    className="h-full bg-[var(--accent-terracotta)]"
                  />
                </div>
                <div className="tabular-nums-strict mt-1.5 flex justify-between font-mono text-[11.5px] text-[var(--text-secondary)]">
                  <span>BUY {buyPct}%</span>
                  <span>WAIT {waitPct}%</span>
                  <span>SKIP {skipPct}%</span>
                </div>
              </div>

              {/* 1-10 Budget Impact Gauge Wave */}
              <div className="mt-3.5 rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3">
                <div className="flex items-center justify-between text-[12px]">
                  <span className="text-[var(--text-secondary)]">{copy.budgetImpactLabel}</span>
                  <span className="tabular-nums-strict font-mono font-semibold text-[var(--text-primary)]">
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
                          active ? verdictStyle.gaugeActive : "bg-[var(--bg-subtle)]"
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
                <p className="mt-3 text-[13.5px] leading-[1.6] text-[var(--text-primary)]">
                  {result.reason}
                </p>
                <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-hairline)] pt-2.5 text-[12px] text-[var(--text-secondary)]">
                  <span>{copy.afterPurchaseLabel}</span>
                  <span className="tabular-nums-strict font-mono font-semibold text-[var(--text-primary)]">
                    {formatINR(result.remaining_after)} {copy.leftLabel}
                  </span>
                </div>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </SpotlightCard>
  );
}
