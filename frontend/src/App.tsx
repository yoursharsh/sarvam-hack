import { useEffect, useState } from "react";
import { MotionConfig, motion, useReducedMotion } from "framer-motion";
import { Toaster, toast } from "sonner";
import { BentoInsights } from "./components/BentoInsights";
import { HeroStage, type CommandStage } from "./components/HeroStage";
import { ImpulseOracle } from "./components/ImpulseOracle";
import { ReceiptScanner } from "./components/ReceiptScanner";
import { TopBar } from "./components/TopBar";
import {
  deleteExpenseById,
  fetchDashboard,
  updateMonthlyBudget,
} from "./lib/api";
import { UI_COPY } from "./lib/i18n";
import { formatINR } from "./lib/languages";
import { useTheme } from "./lib/theme";
import type { DashboardData, LanguageCode } from "./lib/types";

const EASE_OUT_STRONG = [0.23, 1, 0.32, 1] as const;

const EMPTY_DASHBOARD: DashboardData = {
  monthly_budget: 25000,
  total_spent: 0,
  remaining_budget: 25000,
  spent_percent: 0,
  transaction_count: 0,
  category_breakdown: [],
  recent_transactions: [],
};

function InsightsSkeleton() {
  return (
    <div className="space-y-6" aria-busy="true">
      <div className="h-[78px] animate-pulse rounded-[20px] border border-[var(--border-hairline)] bg-[var(--bg-surface)]" />
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="h-[460px] animate-pulse rounded-[22px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] lg:col-span-5" />
        <div className="h-[460px] animate-pulse rounded-[22px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] lg:col-span-7" />
      </div>
    </div>
  );
}

export default function App() {
  const [language, setLanguage] = useState<LanguageCode>("hi-IN");
  const [dashboard, setDashboard] = useState<DashboardData>(EMPTY_DASHBOARD);
  const [loading, setLoading] = useState(true);
  const [commandStage, setCommandStage] = useState<CommandStage>("idle");
  const [ledgerPulseKey, setLedgerPulseKey] = useState(0);
  const { resolvedTheme, toggleTheme } = useTheme();
  const prefersReduced = Boolean(useReducedMotion());

  const isListening = commandStage === "listening";
  const copy = UI_COPY[language] ?? UI_COPY["en-IN"];

  useEffect(() => {
    let mounted = true;
    fetchDashboard()
      .then((data) => {
        if (mounted) setDashboard(data);
      })
      .catch((err) => {
        toast.error(
          err instanceof Error ? err.message : "Backend unreachable on port 8000",
          { id: "backend-unreachable" }
        );
      })
      .finally(() => {
        if (mounted) setLoading(false);
      });
    return () => {
      mounted = false;
    };
  }, []);

  async function handleUpdateBudget(nextBudget: number) {
    const toastId = toast.loading(copy.saving);
    try {
      const updated = await updateMonthlyBudget(nextBudget);
      setDashboard(updated);
      toast.success(
        `${copy.monthlyBudget}: ${formatINR(updated.monthly_budget)}`,
        { id: toastId }
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not update budget", {
        id: toastId,
      });
    }
  }

  async function handleDeleteExpense(id: number) {
    const toastId = toast.loading(copy.remove);
    try {
      const updated = await deleteExpenseById(id);
      setDashboard(updated);
      toast.success(copy.savedStatus, {
        id: toastId,
        description: `${formatINR(updated.remaining_budget)} ${copy.leftLabel}`,
      });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not remove entry", {
        id: toastId,
      });
    }
  }

  return (
    <MotionConfig reducedMotion="user">
      <div className="editorial-canvas min-h-screen pt-3 pb-14 text-[var(--text-primary)] sm:pt-4">
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-full focus:bg-[var(--btn-primary-bg)] focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-[var(--btn-primary-fg)]"
        >
          {copy.skipToContent}
        </a>

        <Toaster
          theme={resolvedTheme}
          richColors
          position="bottom-right"
          visibleToasts={3}
          offset={20}
          mobileOffset={14}
          toastOptions={{
            style: {
              borderRadius: "14px",
              fontFamily: "var(--font-sans)",
            },
          }}
        />

        <TopBar
          language={language}
          onLanguageChange={setLanguage}
          theme={resolvedTheme}
          onToggleTheme={toggleTheme}
        />

        <main
          id="main-content"
          className="mx-auto w-full max-w-[1240px] px-4 sm:px-6"
        >
          {/* 1. Open Editorial Hero (0ms) + Flowing Perimeter Command Bar & Living Waveform Pill (60ms) */}
          <HeroStage
            dashboard={dashboard}
            language={language}
            theme={resolvedTheme}
            loading={loading}
            onLogged={setDashboard}
            onUpdateBudget={handleUpdateBudget}
            onStageChange={setCommandStage}
            onStreakLand={() => setLedgerPulseKey((k) => k + 1)}
          />

          {/* Hairline aligned strictly with container edges */}
          <hr className="my-10 border-0 border-t border-[var(--border-hairline)] sm:my-12" />

          {/* 2. Equal-Height Middle Action Row (120ms entrance choreography) */}
          <motion.div
            initial={prefersReduced ? { opacity: 0 } : { opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{
              duration: 0.32,
              delay: prefersReduced ? 0 : 0.12,
              ease: EASE_OUT_STRONG,
            }}
            className={`grid grid-cols-1 gap-6 transition-opacity duration-300 lg:grid-cols-2 lg:items-stretch ${
              isListening ? "opacity-55" : "opacity-100"
            }`}
          >
            <ImpulseOracle
              language={language}
              remainingBudget={dashboard.remaining_budget}
              theme={resolvedTheme}
            />
            <ReceiptScanner
              language={language}
              theme={resolvedTheme}
              onScanned={setDashboard}
            />
          </motion.div>

          {/* Hairline aligned strictly with container edges */}
          <hr className="my-10 border-0 border-t border-[var(--border-hairline)] sm:my-12" />

          {/* 3. Unified Insights: Voice Coach + Interactive 3D Donut Spend Mix + Ledger (180ms) */}
          <motion.div
            initial={prefersReduced ? { opacity: 0 } : { opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{
              duration: 0.32,
              delay: prefersReduced ? 0 : 0.18,
              ease: EASE_OUT_STRONG,
            }}
          >
            {loading ? (
              <InsightsSkeleton />
            ) : (
              <BentoInsights
                dashboard={dashboard}
                language={language}
                theme={resolvedTheme}
                dimmed={isListening}
                ledgerPulseKey={ledgerPulseKey}
                onDeleteExpense={handleDeleteExpense}
              />
            )}
          </motion.div>
        </main>

        {/* Footer hairline strictly aligned inside max-w-[1240px] px-4 sm:px-6 */}
        <footer className="mx-auto mt-12 w-full max-w-[1240px] px-4 sm:px-6">
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-hairline)] pt-6 text-[12px] text-[var(--text-tertiary)]">
            <span>{copy.footerLeft}</span>
            <span>{copy.footerRight}</span>
          </div>
        </footer>
      </div>
    </MotionConfig>
  );
}
