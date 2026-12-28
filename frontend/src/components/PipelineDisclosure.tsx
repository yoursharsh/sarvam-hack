import { useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { ChevronDown, Cpu } from "lucide-react";
import { UI_COPY } from "../lib/i18n";
import type { LanguageCode, PipelineStep } from "../lib/types";

interface PipelineDisclosureProps {
  steps?: PipelineStep[];
  language: LanguageCode;
  className?: string;
}

const PRODUCT_DISPLAY_NAMES: Record<string, string> = {
  saaras_v4: "Saaras v4",
  prism: "Sarvam Prism",
  sarvam_105b: "Sarvam 105B",
  mayura: "Mayura",
  sarvam_translate: "Sarvam Translate",
  bulbul_v4: "Bulbul v4-flash",
  doc_ai: "Document AI",
};

function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return "";
  if (ms < 1000) return `${Math.round(ms)} ms`;
  return `${(ms / 1000).toFixed(2)} s`;
}

export function PipelineDisclosure({
  steps,
  language,
  className = "",
}: PipelineDisclosureProps) {
  const [open, setOpen] = useState(false);
  const prefersReduced = Boolean(useReducedMotion());

  if (!steps || steps.length === 0) return null;

  const copy = UI_COPY[language] ?? UI_COPY["en-IN"];

  return (
    <div
      className={`mt-3 border-t border-[var(--border-hairline)] pt-2.5 ${className}`}
    >
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="pressable inline-flex items-center gap-1.5 rounded-full py-0.5 text-[11.5px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
      >
        <Cpu
          className="h-3.5 w-3.5 shrink-0 text-[var(--accent-sage)]"
          strokeWidth={1.9}
          aria-hidden="true"
        />
        <span>{copy.howThisWorked}</span>
        <span className="tabular-nums-strict rounded-full border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2 py-0.5 font-mono text-[10.5px] text-[var(--text-tertiary)]">
          {copy.sarvamStepsCount(steps.length)}
        </span>
        <ChevronDown
          className={`h-3.5 w-3.5 text-[var(--text-tertiary)] transition-transform duration-200 ${
            open ? "rotate-180" : ""
          }`}
          strokeWidth={2}
          aria-hidden="true"
        />
      </button>

      <AnimatePresence initial={false}>
        {open && (
          <motion.ol
            initial={prefersReduced ? { opacity: 0 } : { opacity: 0, height: 0 }}
            animate={prefersReduced ? { opacity: 1 } : { opacity: 1, height: "auto" }}
            exit={prefersReduced ? { opacity: 0 } : { opacity: 0, height: 0 }}
            transition={{ type: "spring", bounce: 0, duration: 0.24 }}
            className="mt-2 space-y-1.5 overflow-hidden rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-canvas)]/70 px-3 py-2.5"
          >
            {steps.map((step, idx) => {
              const productName =
                PRODUCT_DISPLAY_NAMES[step.product_id] ?? step.product_id;
              const actionLabel =
                copy.pipelineActions[step.action_code] ?? step.action_code;
              const hasConf =
                typeof step.confidence === "number" &&
                Number.isFinite(step.confidence);
              const durationText =
                typeof step.duration_ms === "number" && step.duration_ms > 0
                  ? formatDuration(step.duration_ms)
                  : "";

              return (
                <li
                  key={`${step.product_id}-${step.action_code}-${idx}`}
                  className="flex flex-wrap items-center justify-between gap-2 text-[12px]"
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="tabular-nums-strict flex h-4.5 w-4.5 shrink-0 items-center justify-center rounded-full bg-[var(--accent-sage-soft)] font-mono text-[10px] font-semibold text-[var(--accent-sage)]">
                      {idx + 1}
                    </span>
                    <span className="font-semibold text-[var(--text-primary)]">
                      {productName}
                    </span>
                    <span className="text-[var(--text-tertiary)]" aria-hidden="true">
                      —
                    </span>
                    <span className="truncate text-[var(--text-secondary)]">
                      {actionLabel}
                    </span>
                  </div>

                  <div className="tabular-nums-strict flex shrink-0 items-center gap-2 font-mono text-[11px] text-[var(--text-tertiary)]">
                    {hasConf && (
                      <span className="rounded-full border border-[var(--accent-sage-border)] bg-[var(--accent-sage-soft)] px-1.5 py-0.2 text-[10.5px] font-medium text-[var(--accent-sage)]">
                        {Math.round((step.confidence as number) * 100)}%
                      </span>
                    )}
                    {durationText && <span>{durationText}</span>}
                  </div>
                </li>
              );
            })}
          </motion.ol>
        )}
      </AnimatePresence>
    </div>
  );
}
