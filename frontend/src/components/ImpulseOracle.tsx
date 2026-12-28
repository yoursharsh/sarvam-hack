import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { CheckCircle2, Clock, Loader2, RefreshCw, ShieldAlert, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { formatClientError, runImpulseCheck } from "../lib/api";
import { UI_COPY } from "../lib/i18n";
import { LANGUAGES, formatINR, parseLocalizedNumber } from "../lib/languages";
import type { ResolvedTheme } from "../lib/theme";
import type { ImpulseCheckResponse, LanguageCode } from "../lib/types";
import { PipelineDisclosure } from "./PipelineDisclosure";
import { SpotlightCard } from "./SpotlightCard";

interface ImpulseOracleProps {
  language: LanguageCode;
  remainingBudget: number;
  daysRemaining?: number;
  theme: ResolvedTheme;
  dataRevision: number;
  resetKey?: number;
}

const GAUGE_WAVE_DELAYS = [0.2, 0.225, 0.248, 0.268, 0.286, 0.302, 0.316, 0.328, 0.338, 0.346];
const EASE_OUT_STRONG = [0.23, 1, 0.32, 1] as const;

export function ImpulseOracle({
  language,
  remainingBudget,
  daysRemaining = 1,
  theme,
  dataRevision,
  resetKey = 0,
}: ImpulseOracleProps) {
  const [item, setItem] = useState("");
  const [price, setPrice] = useState("");
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<ImpulseCheckResponse | null>(null);
  const [resultRevision, setResultRevision] = useState<number>(dataRevision);
  const inFlightRef = useRef(false);
  const prefersReduced = Boolean(useReducedMotion());

  useEffect(() => {
    if (resetKey === 0) return;
    setResult(null);
    setItem("");
    setPrice("");
  }, [resetKey]);

  const copy = UI_COPY[language] ?? UI_COPY["en-IN"];
  const numericPrice = parseLocalizedNumber(price);
  const canSubmit =
    item.trim().length > 0 && Number.isFinite(numericPrice) && numericPrice > 0;
  const isStale = result !== null && resultRevision !== dataRevision;
  const isPriorLanguage = result !== null && result.language !== language;
  const priorLangNative =
    LANGUAGES.find((l) => l.code === result?.language)?.native ?? result?.language ?? "";

  // Localized item labels used for both visible input and actual submitted request
  const presets = [
    { key: "coffee", label: copy.presetCoffee, price: 220 },
    { key: "shoes", label: copy.presetShoes, price: 5499 },
    { key: "headphones", label: copy.presetHeadphones, price: 14999 },
  ];

  async function evaluate(nextItem: string, nextPrice: number) {
    if (inFlightRef.current || !nextItem.trim() || !Number.isFinite(nextPrice) || nextPrice <= 0) {
      return;
    }
    inFlightRef.current = true;
    setLoading(true);
    const snapshotRevision = dataRevision;
    const toastId = toast.loading(copy.checking, {
      description: `${nextItem.trim()} · ${formatINR(nextPrice)}`,
    });
    try {
      const data = await runImpulseCheck(nextItem.trim(), nextPrice, language);
      setResult(data);
      setResultRevision(snapshotRevision);
      const pct = Math.round(data.top_probability * 100);
      const verdictKey = data.verdict.toUpperCase() as "BUY" | "WAIT" | "SKIP";
      const localizedVerdict = copy.verdicts[verdictKey] ?? data.verdict;
      toast.success(`${localizedVerdict} (${pct}%)`, {
        id: toastId,
        description: `${data.score.toFixed(1)}/10 · ${formatINR(data.remaining_after)} ${copy.leftLabel}`,
      });
    } catch (err) {
      toast.error(formatClientError(err, language), {
        id: toastId,
      });
    } finally {
      setLoading(false);
      inFlightRef.current = false;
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

  // Explicit semantic status label — zero artificial 999% values
  const budgetShareLabel = result
    ? result.budget_percent !== null && result.budget_percent !== undefined
      ? `${result.budget_percent}% ${copy.ofLeftLabel}`
      : result.budget_share_status === "budget_exhausted"
      ? copy.budgetExhausted
      : copy.alreadyOverBudget
    : "";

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
                  type="text"
                  inputMode="decimal"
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
                  key={p.key}
                  type="button"
                  disabled={loading}
                  onClick={() => {
                    setItem(p.label);
                    setPrice(String(p.price));
                    evaluate(p.label, p.price);
                  }}
                  className="chip-lift pressable rounded-full border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 py-1.5 text-[12px] font-medium text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] disabled:opacity-45"
                >
                  {p.label} {formatINR(p.price)}
                </button>
              ))}
            </div>
          </div>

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
      <div className="relative z-10 [perspective:1200px]" aria-live="polite">
        <AnimatePresence mode="wait">
          {result && verdict && (
            <motion.div
              key={`${result.item}-${result.price}-${result.verdict}-${result.language}-${resultRevision}`}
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
              {/* Outdated or Prior-Language Verdict Notice */}
              {(isStale || isPriorLanguage) && (
                <div className="mb-3 flex items-center justify-between gap-2 rounded-[10px] border border-[var(--accent-ochre-border)] bg-[var(--bg-surface)]/85 px-3 py-1.5 text-[11.5px] font-medium text-[var(--accent-ochre-text)]">
                  <span>
                    {isStale
                      ? copy.staleVerdictTag
                      : copy.generatedInLanguage(priorLangNative)}
                  </span>
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => evaluate(result.item, result.price)}
                    className="pressable inline-flex items-center gap-1 rounded-full bg-[var(--accent-ochre-soft)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--accent-ochre-text)] hover:opacity-85 disabled:opacity-45"
                  >
                    <RefreshCw className="h-3 w-3" strokeWidth={2.2} />
                    <span>{copy.evaluate}</span>
                  </button>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                  <span
                    className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[12.5px] font-semibold tracking-[0.02em] ${verdictStyle.badge}`}
                  >
                    <verdictStyle.Icon className="h-3.5 w-3.5" strokeWidth={2.2} aria-hidden="true" />
                    {copy.verdicts[verdict] ?? verdict}
                  </span>
                  <span className="tabular-nums-strict font-mono text-[12.5px] font-medium text-[var(--text-primary)]">
                    {Math.round(result.top_probability * 100)}% {copy.probabilityLabel}
                  </span>
                  {typeof result.confidence === "number" && Number.isFinite(result.confidence) && (
                    <span className="tabular-nums-strict font-mono text-[11.5px] text-[var(--text-secondary)]">
                      · {Math.round(result.confidence * 100)}% {copy.confidenceLabel}
                    </span>
                  )}
                </div>

                <span className="tabular-nums-strict font-mono text-[12px] text-[var(--text-secondary)]">
                  {budgetShareLabel}
                </span>
              </div>

              {/* Calibrated 3-way Probability Bar (color + icon cues for WCAG 1.4.1) */}
              <div className="mt-3.5">
                <div
                  role="img"
                  aria-label={`${copy.verdicts.BUY} ${buyPct}%, ${copy.verdicts.WAIT} ${waitPct}%, ${copy.verdicts.SKIP} ${skipPct}%`}
                  className="flex h-2 w-full overflow-hidden rounded-full bg-[var(--bg-subtle)]"
                >
                  <motion.div
                    initial={prefersReduced ? false : { scaleX: 0 }}
                    animate={{ scaleX: 1 }}
                    transition={
                      prefersReduced
                        ? { duration: 0 }
                        : { delay: 0.14, duration: 0.42, ease: EASE_OUT_STRONG }
                    }
                    style={{ width: `${buyPct}%`, transformOrigin: "left" }}
                    className="h-full bg-[var(--accent-sage)]"
                  />
                  <motion.div
                    initial={prefersReduced ? false : { scaleX: 0 }}
                    animate={{ scaleX: 1 }}
                    transition={
                      prefersReduced
                        ? { duration: 0 }
                        : { delay: 0.17, duration: 0.42, ease: EASE_OUT_STRONG }
                    }
                    style={{ width: `${waitPct}%`, transformOrigin: "left" }}
                    className="h-full bg-[var(--accent-ochre)]"
                  />
                  <motion.div
                    initial={prefersReduced ? false : { scaleX: 0 }}
                    animate={{ scaleX: 1 }}
                    transition={
                      prefersReduced
                        ? { duration: 0 }
                        : { delay: 0.2, duration: 0.42, ease: EASE_OUT_STRONG }
                    }
                    style={{ width: `${skipPct}%`, transformOrigin: "left" }}
                    className="h-full bg-[var(--accent-terracotta)]"
                  />
                </div>
                <div className="tabular-nums-strict mt-1.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 font-mono text-[11.5px] text-[var(--text-secondary)]">
                  <span className="inline-flex items-center gap-1">
                    <CheckCircle2 className="h-3 w-3 shrink-0 text-[var(--accent-sage)]" strokeWidth={2.2} aria-hidden="true" />
                    {copy.verdicts.BUY} {buyPct}%
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <Clock className="h-3 w-3 shrink-0 text-[var(--accent-ochre-text)]" strokeWidth={2.2} aria-hidden="true" />
                    {copy.verdicts.WAIT} {waitPct}%
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <ShieldAlert className="h-3 w-3 shrink-0 text-[var(--accent-terracotta-text)]" strokeWidth={2.2} aria-hidden="true" />
                    {copy.verdicts.SKIP} {skipPct}%
                  </span>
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
                        initial={prefersReduced ? false : { scaleY: 0.35, opacity: 0.2 }}
                        animate={{ scaleY: 1, opacity: 1 }}
                        transition={
                          prefersReduced
                            ? { duration: 0 }
                            : {
                                delay: GAUGE_WAVE_DELAYS[idx],
                                duration: 0.22,
                                ease: EASE_OUT_STRONG,
                              }
                        }
                        className={`h-2 origin-bottom rounded-[3px] ${
                          active ? verdictStyle.gaugeActive : "bg-[var(--bg-subtle)]"
                        }`}
                      />
                    );
                  })}
                </div>
              </div>

              {/* Localized reason + Actionable Financial Consequence */}
              <motion.div
                initial={prefersReduced ? false : { opacity: 0, y: 4 }}
                animate={{ opacity: 1, y: 0 }}
                transition={
                  prefersReduced
                    ? { duration: 0 }
                    : { delay: 0.24, duration: 0.22, ease: EASE_OUT_STRONG }
                }
              >
                <p className="mt-3 text-[13.5px] leading-[1.6] text-[var(--text-primary)]">
                  {result.reason}
                </p>
                {result.translation_fallback && (
                  <p className="mt-1.5 text-[11.5px] text-[var(--text-tertiary)]">
                    {copy.translationFallbackNote}
                  </p>
                )}
                <div className="mt-2.5 flex flex-col gap-1.5 border-t border-[var(--border-hairline)] pt-2.5 text-[12px] text-[var(--text-secondary)]">
                  {result.guardrail_applied && (
                    <div className="inline-flex w-fit items-center gap-1.5 rounded-full border border-[var(--accent-terracotta-border)] bg-[var(--accent-terracotta-soft)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--accent-terracotta-text)]">
                      <ShieldAlert className="h-3 w-3 shrink-0" strokeWidth={2.2} aria-hidden="true" />
                      <span>{copy.guardrailNotice}</span>
                    </div>
                  )}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span>{copy.afterPurchaseLabel}</span>
                    <span
                      className={`tabular-nums-strict font-mono font-semibold ${
                        result.remaining_after < 0
                          ? "text-[var(--accent-terracotta-text)]"
                          : "text-[var(--text-primary)]"
                      }`}
                    >
                      {formatINR(result.remaining_after)} {copy.leftLabel}
                    </span>
                  </div>
                  <div className="tabular-nums-strict flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[11.5px] font-medium text-[var(--text-secondary)]">
                    <span>
                      {typeof result.daily_safe_before === "number" &&
                      typeof result.daily_safe_after === "number"
                        ? copy.dailyPaceChange(
                            formatINR(result.daily_safe_before),
                            formatINR(result.daily_safe_after)
                          )
                        : result.remaining_after > 0
                        ? copy.newDailyPaceAfter(
                            formatINR(
                              Math.round(
                                result.remaining_after / Math.max(1, daysRemaining)
                              )
                            )
                          )
                        : copy.overBudgetBy(formatINR(Math.abs(result.remaining_after)))}
                    </span>
                    {typeof result.equivalent_safe_days === "number" &&
                      Number.isFinite(result.equivalent_safe_days) && (
                        <span className="rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-0.2 font-mono text-[11px] text-[var(--text-primary)]">
                          {copy.equivalentSafeDays(result.equivalent_safe_days.toFixed(1))}
                        </span>
                      )}
                  </div>
                </div>
                <PipelineDisclosure steps={result.pipeline_trace} language={language} />
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </SpotlightCard>
  );
}
