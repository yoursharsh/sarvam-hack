import { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import {
  CheckCircle2,
  Clock,
  Eye,
  EyeOff,
  Loader2,
  RefreshCw,
  ShieldAlert,
  Sparkles,
} from "lucide-react";
import { toast } from "sonner";
import {
  computeLocalAffordability,
  computeSliderMax,
} from "../lib/affordability";
import { formatClientError, runImpulseCheck } from "../lib/api";
import { UI_COPY } from "../lib/i18n";
import { LANGUAGES, formatINR, parseLocalizedNumber } from "../lib/languages";
import { MASKED_AMOUNT, maskMoney } from "../lib/preferences";
import type { ImpulseCheckResponse, LanguageCode } from "../lib/types";
import { PipelineDisclosure } from "./PipelineDisclosure";

interface ImpulseOracleProps {
  language: LanguageCode;
  remainingBudget: number;
  daysRemaining?: number;
  privacyMode: boolean;
  reducedAnimation: boolean;
  dataRevision: number;
  resetKey?: number;
}

const GAUGE_WAVE_DELAYS = [0.08, 0.1, 0.12, 0.14, 0.16, 0.18, 0.2, 0.22, 0.24, 0.26];
const EASE_OUT_STRONG = [0.23, 1, 0.32, 1] as const;

export function ImpulseOracle({
  language,
  remainingBudget,
  daysRemaining = 1,
  privacyMode,
  reducedAnimation,
  dataRevision,
  resetKey = 0,
}: ImpulseOracleProps) {
  const [item, setItem] = useState("");
  const [price, setPrice] = useState("");
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<ImpulseCheckResponse | null>(null);
  const [resultRevision, setResultRevision] = useState<number>(dataRevision);
  const [revealPrivateReason, setRevealPrivateReason] = useState(false);
  const inFlightRef = useRef(false);
  const prefersReduced = Boolean(useReducedMotion()) || reducedAnimation;

  useEffect(() => {
    setRevealPrivateReason(false);
  }, [privacyMode, result]);

  useEffect(() => {
    if (resetKey === 0) return;
    setResult(null);
    setItem("");
    setPrice("");
  }, [resetKey]);

  const copy = UI_COPY[language] ?? UI_COPY["en-IN"];
  const numericPrice = parseLocalizedNumber(price);
  const sliderMax = useMemo(() => computeSliderMax(remainingBudget), [remainingBudget]);
  const sliderValue =
    Number.isFinite(numericPrice) && numericPrice > 0
      ? Math.min(sliderMax, Math.max(50, Math.round(numericPrice)))
      : Math.min(sliderMax, 2500);

  // Instant local affordability projection — ZERO paid Sarvam calls while typing or dragging slider!
  const previewPrice = Number.isFinite(numericPrice) && numericPrice > 0 ? numericPrice : 0;
  const localPreview = useMemo(
    () =>
      previewPrice > 0
        ? computeLocalAffordability(previewPrice, remainingBudget, daysRemaining)
        : null,
    [previewPrice, remainingBudget, daysRemaining]
  );

  const canSubmit =
    item.trim().length > 0 && Number.isFinite(numericPrice) && numericPrice > 0;
  const isStale = result !== null && resultRevision !== dataRevision;
  const isPriorLanguage = result !== null && result.language !== language;
  const priorLangNative =
    LANGUAGES.find((l) => l.code === result?.language)?.native ?? result?.language ?? "";

  const presets = [
    { key: "coffee", label: copy.presetCoffee, price: 220 },
    { key: "shoes", label: copy.presetShoes, price: 5499 },
    { key: "headphones", label: copy.presetHeadphones, price: 14999 },
  ];

  async function evaluate(nextItem: string, nextPrice: number) {
    if (
      inFlightRef.current ||
      !nextItem.trim() ||
      !Number.isFinite(nextPrice) ||
      nextPrice <= 0
    ) {
      return;
    }
    inFlightRef.current = true;
    setLoading(true);
    const snapshotRevision = dataRevision;
    const toastId = toast.loading(copy.checking, {
      description: privacyMode
        ? nextItem.trim()
        : `${nextItem.trim()} · ${formatINR(nextPrice)}`,
    });
    try {
      const data = await runImpulseCheck(nextItem.trim(), nextPrice, language);
      setResult(data);
      setResultRevision(snapshotRevision);
      setRevealPrivateReason(false);
      const pct = Math.round(data.top_probability * 100);
      const verdictKey = data.verdict.toUpperCase() as "BUY" | "WAIT" | "SKIP";
      const localizedVerdict = copy.verdicts[verdictKey] ?? data.verdict;
      toast.success(`${localizedVerdict} (${pct}%)`, {
        id: toastId,
        description: privacyMode
          ? `${data.score.toFixed(1)}/10`
          : `${data.score.toFixed(1)}/10 · ${formatINR(data.remaining_after)} ${copy.leftLabel}`,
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

  function handleSliderChange(nextVal: number) {
    setPrice(String(nextVal));
  }

  const verdict = result?.verdict?.toUpperCase() as "BUY" | "WAIT" | "SKIP" | undefined;

  const verdictStyle =
    verdict === "BUY"
      ? {
          border: "border-[var(--accent-sage-border)]",
          tint: "bg-[var(--accent-sage-soft)]",
          badge:
            "border-[var(--accent-sage-border)] bg-[var(--bg-surface)] text-[var(--accent-sage)]",
          gaugeActive: "bg-[var(--accent-sage)]",
          Icon: CheckCircle2,
        }
      : verdict === "WAIT"
      ? {
          border: "border-[var(--accent-ochre-border)]",
          tint: "bg-[var(--accent-ochre-soft)]",
          badge:
            "border-[var(--accent-ochre-border)] bg-[var(--bg-surface)] text-[var(--accent-ochre-text)]",
          gaugeActive: "bg-[var(--accent-ochre)]",
          Icon: Clock,
        }
      : {
          border: "border-[var(--accent-terracotta-border)]",
          tint: "bg-[var(--accent-terracotta-soft)]",
          badge:
            "border-[var(--accent-terracotta-border)] bg-[var(--bg-surface)] text-[var(--accent-terracotta-text)]",
          gaugeActive: "bg-[var(--accent-terracotta)]",
          Icon: ShieldAlert,
        };

  const buyPct = Math.round((result?.probabilities?.BUY ?? 0) * 100);
  const waitPct = Math.round((result?.probabilities?.WAIT ?? 0) * 100);
  const skipPct = Math.round((result?.probabilities?.SKIP ?? 0) * 100);
  const filledSegments = result ? Math.round(result.score) : 0;

  const budgetShareLabel = result
    ? result.budget_percent !== null && result.budget_percent !== undefined
      ? `${result.budget_percent}% ${copy.ofLeftLabel}`
      : result.budget_share_status === "budget_exhausted"
      ? copy.budgetExhausted
      : copy.alreadyOverBudget
    : "";

  const previewBarPct = localPreview
    ? localPreview.shareOfRemainingPct !== null
      ? Math.min(100, Math.max(2, localPreview.shareOfRemainingPct))
      : 100
    : 0;
  const previewBarTone =
    localPreview?.band === "exceeds"
      ? "bg-[var(--accent-terracotta)]"
      : localPreview?.band === "tight"
      ? "bg-[var(--accent-ochre)]"
      : "bg-[var(--accent-sage)]";

  return (
    <section
      aria-label={copy.impulseTitle}
      className="flex h-full flex-col justify-between rounded-[22px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 sm:p-6"
      style={{ boxShadow: "var(--shadow-card)" }}
    >
      <div className="flex flex-1 flex-col">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div>
            <h2 className="font-editorial text-[22px] font-medium tracking-[-0.02em] text-[var(--text-primary)] sm:text-[23px]">
              {copy.impulseTitle}
            </h2>
            <p className="mt-1 text-[13.5px] leading-[1.5] text-[var(--text-secondary)]">
              {copy.impulseSubtitle}
            </p>
          </div>
          <span className="tabular-nums-strict font-mono text-[13px] font-medium text-[var(--text-tertiary)]">
            {maskMoney(formatINR(remainingBudget), privacyMode)} {copy.leftLabel}
          </span>
        </div>

        {/* Affordability Simulator Form */}
        <form onSubmit={handleSubmit} className="mt-5 flex flex-1 flex-col justify-between gap-4">
          <div className="space-y-3.5">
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
                  className="h-11 w-full rounded-[12px] border border-[var(--border-input)] bg-[var(--bg-canvas)] px-3.5 text-base text-[var(--text-primary)] placeholder:text-[var(--text-tertiary)] outline-none transition-colors duration-150 focus-visible:border-[var(--accent-brand)] sm:text-[14px]"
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
                  className="tabular-nums-strict h-11 w-full rounded-[12px] border border-[var(--border-input)] bg-[var(--bg-canvas)] pl-7 pr-3.5 font-mono text-base text-[var(--text-primary)] placeholder:text-[var(--text-tertiary)] outline-none transition-colors duration-150 focus-visible:border-[var(--accent-brand)] sm:text-[14px]"
                />
              </div>
            </div>

            {/* Synchronized Accessible Price Slider (Local Preview Only — Zero Paid API Calls on Drag) */}
            <div className="rounded-[14px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)]/65 px-3.5 py-3">
              <div className="flex items-center justify-between gap-2 text-[13px]">
                <label
                  htmlFor="impulse-price-slider"
                  className="font-medium text-[var(--text-secondary)]"
                >
                  {copy.priceSliderLabel}
                </label>
                <span className="tabular-nums-strict font-mono font-semibold text-[var(--text-primary)]">
                  {maskMoney(formatINR(previewPrice > 0 ? previewPrice : sliderValue), privacyMode)}
                </span>
              </div>
              <input
                id="impulse-price-slider"
                type="range"
                min={50}
                max={sliderMax}
                step={50}
                value={sliderValue}
                onChange={(e) => handleSliderChange(Number(e.target.value))}
                aria-valuetext={privacyMode ? MASKED_AMOUNT : formatINR(sliderValue)}
                className="hisab-slider mt-2.5"
              />
              <div className="tabular-nums-strict mt-1.5 flex items-center justify-between font-mono text-[12px] text-[var(--text-tertiary)]">
                <span>{maskMoney("₹50", privacyMode)}</span>
                <span>{maskMoney(formatINR(sliderMax), privacyMode)}</span>
              </div>

              {/* Coherent Split Before / After Live Local Impact Preview */}
              {localPreview && (
                <div className="mt-3 border-t border-[var(--border-hairline)] pt-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[12.5px]">
                    <span className="inline-flex items-center gap-1.5 font-medium text-[var(--text-secondary)]">
                      <span
                        className={`h-1.5 w-1.5 rounded-full ${previewBarTone}`}
                        aria-hidden="true"
                      />
                      <span>{copy.livePreviewTag}</span>
                    </span>
                    <span className="tabular-nums-strict font-mono text-[var(--text-secondary)]">
                      {localPreview.shareOfRemainingPct !== null
                        ? `${localPreview.shareOfRemainingPct}% ${copy.ofLeftLabel}`
                        : copy.budgetExhausted}
                    </span>
                  </div>

                  {/* Single Coherent Before-vs-After Impact Bar */}
                  <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-[var(--bg-surface)]">
                    <div
                      className={`h-full rounded-full transition-[width,background-color] duration-150 ${previewBarTone}`}
                      style={{ width: `${previewBarPct}%` }}
                    />
                  </div>

                  <div className="mt-2.5 grid grid-cols-2 gap-2.5 text-[12.5px]">
                    <div className="rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2">
                      <div className="text-[12px] text-[var(--text-tertiary)]">
                        {copy.beforePurchaseLabel}
                      </div>
                      <div className="tabular-nums-strict mt-0.5 font-mono text-[14px] font-semibold text-[var(--text-primary)]">
                        {maskMoney(formatINR(localPreview.remainingBefore), privacyMode)}
                      </div>
                      <div className="tabular-nums-strict text-[12px] text-[var(--text-tertiary)]">
                        {maskMoney(formatINR(localPreview.dailyBefore), privacyMode)}/d
                      </div>
                    </div>

                    <div className="rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2">
                      <div className="text-[12px] text-[var(--text-tertiary)]">
                        {copy.afterShortLabel}
                      </div>
                      <div
                        className={`tabular-nums-strict mt-0.5 font-mono text-[14px] font-semibold ${
                          localPreview.remainingAfter < 0
                            ? "text-[var(--accent-terracotta-text)]"
                            : "text-[var(--text-primary)]"
                        }`}
                      >
                        {maskMoney(formatINR(localPreview.remainingAfter), privacyMode)}
                      </div>
                      <div className="tabular-nums-strict text-[12px] text-[var(--text-tertiary)]">
                        {localPreview.remainingAfter > 0
                          ? `${maskMoney(formatINR(localPreview.dailyAfter), privacyMode)}/d`
                          : copy.overBudget}
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Localized Preset Examples */}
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
                  className="chip-lift pressable rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 py-1.5 text-[12.5px] font-medium text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] disabled:opacity-45"
                >
                  {p.label} {maskMoney(formatINR(p.price), privacyMode)}
                </button>
              ))}
            </div>
          </div>

          <button
            type="submit"
            disabled={!canSubmit || loading}
            className="pressable inline-flex h-11 w-full items-center justify-center gap-2 rounded-[12px] bg-[var(--btn-primary-bg)] px-5 text-[13.5px] font-semibold text-[var(--btn-primary-fg)] hover:bg-[var(--btn-primary-bg-hover)] disabled:cursor-not-allowed disabled:border disabled:border-[var(--border-hairline)] disabled:bg-[var(--bg-subtle)] disabled:text-[var(--text-tertiary)] disabled:opacity-100"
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

      {/* Genuine Sarvam Prism + 105B Financial Recommendation */}
      <div aria-live="polite">
        <AnimatePresence mode="wait">
          {result && verdict && (
            <motion.div
              key={`${result.item}-${result.price}-${result.verdict}-${result.language}-${resultRevision}`}
              initial={prefersReduced ? { opacity: 0 } : { opacity: 0, y: 10, scale: 0.985 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={
                prefersReduced
                  ? { opacity: 0 }
                  : { opacity: 0, y: -6, transition: { duration: 0.16 } }
              }
              transition={
                prefersReduced
                  ? { duration: 0.15 }
                  : { type: "spring", bounce: 0, duration: 0.34 }
              }
              className={`relative mt-5 overflow-hidden rounded-[16px] border p-4 ${verdictStyle.border} ${verdictStyle.tint}`}
            >
              {(isStale || isPriorLanguage) && (
                <div className="mb-3 flex items-center justify-between gap-2 rounded-[10px] border border-[var(--accent-ochre-border)] bg-[var(--bg-surface)] px-3 py-1.5 text-[11.5px] font-medium text-[var(--accent-ochre-text)]">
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
                    <verdictStyle.Icon
                      className="h-3.5 w-3.5"
                      strokeWidth={2.2}
                      aria-hidden="true"
                    />
                    {copy.verdicts[verdict] ?? verdict}
                  </span>
                  <span className="tabular-nums-strict font-mono text-[12.5px] font-medium text-[var(--text-primary)]">
                    {Math.round(result.top_probability * 100)}% {copy.probabilityLabel}
                  </span>
                  {typeof result.confidence === "number" &&
                    Number.isFinite(result.confidence) && (
                      <span className="tabular-nums-strict font-mono text-[11.5px] text-[var(--text-secondary)]">
                        · {Math.round(result.confidence * 100)}% {copy.confidenceLabel}
                      </span>
                    )}
                </div>

                <span className="tabular-nums-strict font-mono text-[12px] text-[var(--text-secondary)]">
                  {budgetShareLabel}
                </span>
              </div>

              {/* Calibrated 3-Way Prism Probability Distribution */}
              <div className="mt-3.5">
                <div
                  role="img"
                  aria-label={`${copy.verdicts.BUY} ${buyPct}%, ${copy.verdicts.WAIT} ${waitPct}%, ${copy.verdicts.SKIP} ${skipPct}%`}
                  className="flex h-2 w-full overflow-hidden rounded-full bg-[var(--bg-surface)]"
                >
                  <motion.div
                    initial={prefersReduced ? false : { scaleX: 0 }}
                    animate={{ scaleX: 1 }}
                    transition={
                      prefersReduced
                        ? { duration: 0 }
                        : { delay: 0.08, duration: 0.36, ease: EASE_OUT_STRONG }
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
                        : { delay: 0.11, duration: 0.36, ease: EASE_OUT_STRONG }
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
                        : { delay: 0.14, duration: 0.36, ease: EASE_OUT_STRONG }
                    }
                    style={{ width: `${skipPct}%`, transformOrigin: "left" }}
                    className="h-full bg-[var(--accent-terracotta)]"
                  />
                </div>
                <div className="tabular-nums-strict mt-1.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 font-mono text-[11.5px] text-[var(--text-secondary)]">
                  <span className="inline-flex items-center gap-1">
                    <CheckCircle2
                      className="h-3 w-3 shrink-0 text-[var(--accent-sage)]"
                      strokeWidth={2.2}
                      aria-hidden="true"
                    />
                    {copy.verdicts.BUY} {buyPct}%
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <Clock
                      className="h-3 w-3 shrink-0 text-[var(--accent-ochre-text)]"
                      strokeWidth={2.2}
                      aria-hidden="true"
                    />
                    {copy.verdicts.WAIT} {waitPct}%
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <ShieldAlert
                      className="h-3 w-3 shrink-0 text-[var(--accent-terracotta-text)]"
                      strokeWidth={2.2}
                      aria-hidden="true"
                    />
                    {copy.verdicts.SKIP} {skipPct}%
                  </span>
                </div>
              </div>

              {/* 1–10 Impact Gauge */}
              <div className="mt-3.5 rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3">
                <div className="flex items-center justify-between text-[12px]">
                  <span className="text-[var(--text-secondary)]">
                    {copy.budgetImpactLabel}
                  </span>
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
                        initial={prefersReduced ? false : { scaleY: 0.4, opacity: 0.3 }}
                        animate={{ scaleY: 1, opacity: 1 }}
                        transition={
                          prefersReduced
                            ? { duration: 0 }
                            : {
                                delay: GAUGE_WAVE_DELAYS[idx],
                                duration: 0.2,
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

              {/* Localized Reasoning + Deterministic Consequences */}
              {privacyMode && !revealPrivateReason ? (
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2.5 text-[12.5px] text-[var(--text-secondary)]">
                  <span className="inline-flex items-center gap-2">
                    <EyeOff className="h-3.5 w-3.5 shrink-0 text-[var(--text-tertiary)]" strokeWidth={1.9} aria-hidden="true" />
                    <span>{copy.privacyHiddenNote}</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => setRevealPrivateReason(true)}
                    className="pressable inline-flex h-7 items-center gap-1 rounded-[8px] border border-[var(--border-strong)] bg-[var(--bg-subtle)] px-2.5 text-[12px] font-semibold text-[var(--text-primary)] hover:border-[var(--accent-brand)]"
                  >
                    <Eye className="h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" />
                    <span>{copy.privacyRevealOnce}</span>
                  </button>
                </div>
              ) : (
                <div className="mt-3">
                  <p className="text-[14px] leading-[1.6] text-[var(--text-primary)]">
                    {result.reason}
                  </p>
                  {privacyMode && (
                    <button
                      type="button"
                      onClick={() => setRevealPrivateReason(false)}
                      className="pressable mt-1.5 inline-flex items-center gap-1 text-[12px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                    >
                      <EyeOff className="h-3 w-3" strokeWidth={2} aria-hidden="true" />
                      <span>{copy.privacyHideAgain}</span>
                    </button>
                  )}
                </div>
              )}
              {result.translation_fallback && (
                <p className="mt-1.5 text-[12px] text-[var(--text-tertiary)]">
                  {copy.translationFallbackNote}
                </p>
              )}
              <div className="mt-2.5 flex flex-col gap-1.5 border-t border-[var(--border-hairline)] pt-2.5 text-[13px] text-[var(--text-secondary)]">
                {result.guardrail_applied && (
                  <div className="inline-flex w-fit items-center gap-1.5 rounded-[8px] border border-[var(--accent-terracotta-border)] bg-[var(--accent-terracotta-soft)] px-2.5 py-0.5 text-[12px] font-semibold text-[var(--accent-terracotta-text)]">
                    <ShieldAlert className="h-3.5 w-3.5 shrink-0" strokeWidth={2.2} aria-hidden="true" />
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
                    {maskMoney(formatINR(result.remaining_after), privacyMode)} {copy.leftLabel}
                  </span>
                </div>
                <div className="tabular-nums-strict flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[12.5px] font-medium text-[var(--text-secondary)]">
                  <span>
                    {typeof result.daily_safe_before === "number" &&
                    typeof result.daily_safe_after === "number"
                      ? copy.dailyPaceChange(
                          maskMoney(formatINR(result.daily_safe_before), privacyMode),
                          maskMoney(formatINR(result.daily_safe_after), privacyMode)
                        )
                      : result.remaining_after > 0
                      ? copy.newDailyPaceAfter(
                          maskMoney(
                            formatINR(
                              Math.round(
                                result.remaining_after / Math.max(1, daysRemaining)
                              )
                            ),
                            privacyMode
                          )
                        )
                      : copy.overBudgetBy(
                          maskMoney(formatINR(Math.abs(result.remaining_after)), privacyMode)
                        )}
                  </span>
                  {typeof result.equivalent_safe_days === "number" &&
                    Number.isFinite(result.equivalent_safe_days) && (
                      <span className="font-mono text-[12px] text-[var(--text-primary)]">
                        · {copy.equivalentSafeDays(result.equivalent_safe_days.toFixed(1))}
                      </span>
                    )}
                </div>
              </div>
              <PipelineDisclosure steps={result.pipeline_trace} language={language} />
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </section>
  );
}
