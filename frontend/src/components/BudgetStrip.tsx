import { useEffect, useState } from "react";
import { motion } from "framer-motion";
import { Check, Pencil, X } from "lucide-react";
import { AnimatedINR } from "./AnimatedNumber";
import { UI_COPY } from "../lib/i18n";
import { formatINR } from "../lib/languages";
import type { DashboardData, LanguageCode } from "../lib/types";

interface BudgetStripProps {
  dashboard: DashboardData;
  language: LanguageCode;
  loading?: boolean;
  dimmed?: boolean;
  onUpdateBudget: (nextBudget: number) => Promise<void>;
}

const EASE_OUT_STRONG = [0.23, 1, 0.32, 1] as const;

export function BudgetStrip({
  dashboard,
  language,
  loading = false,
  dimmed = false,
  onUpdateBudget,
}: BudgetStripProps) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(String(Math.round(dashboard.monthly_budget)));
  const [saving, setSaving] = useState(false);

  const copy = UI_COPY[language] ?? UI_COPY["en-IN"];

  useEffect(() => {
    setDraft(String(Math.round(dashboard.monthly_budget)));
  }, [dashboard.monthly_budget]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const parsed = Number(draft);
    if (!Number.isFinite(parsed) || parsed <= 0) return;
    setSaving(true);
    try {
      await onUpdateBudget(parsed);
      setEditing(false);
    } finally {
      setSaving(false);
    }
  }

  const health =
    dashboard.remaining_budget <= 0 || dashboard.spent_percent >= 85
      ? "crimson"
      : dashboard.spent_percent >= 55
      ? "amber"
      : "emerald";

  const healthStyles = {
    emerald: {
      dot: "bg-accent-teal shadow-[0_0_10px_rgba(0,168,126,0.85)]",
      text: "text-[#4af0c1]",
      bar: "bg-accent-teal",
      statusText: "On track",
    },
    amber: {
      dot: "bg-accent-warning shadow-[0_0_10px_rgba(236,126,0,0.85)]",
      text: "text-[#ffba5a]",
      bar: "bg-accent-warning",
      statusText: "Watch pace",
    },
    crimson: {
      dot: "bg-accent-danger shadow-[0_0_10px_rgba(226,59,74,0.85)]",
      text: "text-[#ff7d8a]",
      bar: "bg-accent-danger",
      statusText: dashboard.remaining_budget < 0 ? "Over budget" : "Low headroom",
    },
  }[health];

  const spentScale = Math.min(1, Math.max(0, dashboard.spent_percent / 100));
  const avgSpend =
    dashboard.transaction_count > 0
      ? dashboard.total_spent / dashboard.transaction_count
      : 0;

  return (
    <section
      aria-label={copy.budgetQuestion}
      className={`overflow-hidden rounded-[22px] border border-white/[0.09] bg-[#090b0e] transition-opacity duration-300 ${
        dimmed ? "opacity-55" : "opacity-100"
      }`}
    >
      <div className="grid grid-cols-1 gap-px bg-white/[0.07] lg:grid-cols-12">
        {/* Primary Answer: "How much do I have left?" */}
        <div className="flex flex-col justify-between gap-3 bg-[#090b0e] p-5 lg:col-span-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[13px] font-medium text-[#b0b8c3]">
              {copy.budgetQuestion}
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.04] px-2.5 py-0.5 text-[11.5px] font-medium text-[#cfd6df]">
              <span className={`h-1.5 w-1.5 rounded-full ${healthStyles.dot}`} />
              {healthStyles.statusText}
            </span>
          </div>

          <div className="flex flex-wrap items-end justify-between gap-3">
            {loading ? (
              <div className="h-9 w-40 animate-pulse rounded-lg bg-white/[0.08]" />
            ) : (
              <div className="flex items-baseline gap-2.5">
                <AnimatedINR
                  value={dashboard.remaining_budget}
                  className={`font-mono text-[30px] font-semibold leading-none tracking-[-0.03em] sm:text-[34px] ${healthStyles.text}`}
                />
                <span className="text-[13px] text-[#9ea7b2]">{copy.remaining}</span>
              </div>
            )}

            {editing ? (
              <form
                onSubmit={handleSubmit}
                onKeyDown={(e) => {
                  if (e.key === "Escape") setEditing(false);
                }}
                className="flex items-center gap-1.5"
              >
                <label htmlFor="budget-strip-input" className="sr-only">
                  {copy.monthlyBudget}
                </label>
                <div className="relative">
                  <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 font-mono text-[13px] text-[#9ea7b2]">
                    ₹
                  </span>
                  <input
                    id="budget-strip-input"
                    type="number"
                    min={500}
                    step={500}
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    className="tabular-nums-strict h-9 w-28 rounded-[10px] border border-white/18 bg-[#12161c] pl-6 pr-2.5 font-mono text-[13px] text-white outline-none focus-visible:border-accent-teal"
                    autoFocus
                  />
                </div>
                <button
                  type="submit"
                  disabled={saving}
                  aria-label={copy.save}
                  className="pressable flex h-9 w-9 items-center justify-center rounded-full bg-white text-black hover:bg-white/90 disabled:opacity-50"
                >
                  <Check className="h-4 w-4" strokeWidth={2.2} />
                </button>
                <button
                  type="button"
                  onClick={() => setEditing(false)}
                  aria-label={copy.cancel}
                  className="pressable flex h-9 w-9 items-center justify-center rounded-full border border-white/14 bg-[#14181e] text-[#c8d0da] hover:text-white"
                >
                  <X className="h-4 w-4" strokeWidth={2} />
                </button>
              </form>
            ) : (
              <button
                type="button"
                onClick={() => setEditing(true)}
                className="pressable inline-flex h-8 items-center gap-1.5 rounded-full border border-white/12 bg-[#13171d] px-3 text-[12px] font-medium text-[#cfd6df] hover:border-white/25 hover:text-white"
              >
                <Pencil className="h-3 w-3" strokeWidth={1.85} />
                <span>{copy.editBudget}</span>
              </button>
            )}
          </div>
        </div>

        {/* Supporting Metrics: Spent + Progress, Monthly Budget, Entries */}
        <div className="grid grid-cols-3 gap-px bg-white/[0.07] lg:col-span-7">
          <div className="flex flex-col justify-between bg-[#090b0e] p-4 sm:p-5">
            <div className="flex items-center justify-between gap-1 text-[12.5px] font-medium text-[#a5aeb8]">
              <span className="truncate">{copy.totalSpent}</span>
              <span className="tabular-nums-strict shrink-0 font-mono text-[#cfd6df]">
                {dashboard.spent_percent}%
              </span>
            </div>
            <div className="mt-2 font-mono text-[18px] font-semibold tracking-[-0.02em] text-white sm:text-[22px]">
              {loading ? (
                <div className="h-6 w-20 animate-pulse rounded bg-white/[0.08]" />
              ) : (
                <AnimatedINR value={dashboard.total_spent} />
              )}
            </div>
            <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-white/[0.09]">
              <motion.div
                initial={false}
                animate={{ scaleX: spentScale }}
                transition={{ duration: 0.45, ease: EASE_OUT_STRONG }}
                style={{ transformOrigin: "left" }}
                className={`h-full w-full rounded-full ${healthStyles.bar}`}
              />
            </div>
          </div>

          <div className="flex flex-col justify-between bg-[#090b0e] p-4 sm:p-5">
            <div className="truncate text-[12.5px] font-medium text-[#a5aeb8]">
              {copy.monthlyBudget}
            </div>
            <div className="mt-2 font-mono text-[18px] font-semibold tracking-[-0.02em] text-white sm:text-[22px]">
              {loading ? (
                <div className="h-6 w-20 animate-pulse rounded bg-white/[0.08]" />
              ) : (
                <AnimatedINR value={dashboard.monthly_budget} />
              )}
            </div>
            <div className="mt-1.5 text-[12px] text-[#96a0ac]">Monthly cap</div>
          </div>

          <div className="flex flex-col justify-between bg-[#090b0e] p-4 sm:p-5">
            <div className="truncate text-[12.5px] font-medium text-[#a5aeb8]">
              {copy.loggedEntries}
            </div>
            <div className="tabular-nums-strict mt-2 font-mono text-[18px] font-semibold tracking-[-0.02em] text-white sm:text-[22px]">
              {loading ? (
                <div className="h-6 w-12 animate-pulse rounded bg-white/[0.08]" />
              ) : (
                dashboard.transaction_count
              )}
            </div>
            <div className="tabular-nums-strict mt-1.5 truncate text-[12px] text-[#96a0ac]">
              Avg {formatINR(Math.round(avgSpend))} / txn
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
