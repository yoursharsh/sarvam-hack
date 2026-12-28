import { Suspense, lazy, useCallback, useEffect, useRef, useState } from "react";
import { MotionConfig, motion, useReducedMotion } from "framer-motion";
import { AlertTriangle, RefreshCw } from "lucide-react";
import { Toaster, toast } from "sonner";
import { HeroStage, type CommandStage } from "./components/HeroStage";
import { ImpulseOracle } from "./components/ImpulseOracle";
import { ReceiptScanner } from "./components/ReceiptScanner";
import { TopBar } from "./components/TopBar";

const BentoInsights = lazy(() =>
  import("./components/BentoInsights").then((m) => ({
    default: m.BentoInsights,
  }))
);
import {
  ApiClientError,
  createExpense,
  deleteExpenseById,
  fetchDashboard,
  fetchHealth,
  formatClientError,
  resetDemoSession,
  updateExpenseById,
  updateMonthlyBudget,
} from "./lib/api";
import { stopAllActiveAudio } from "./lib/audioPlayer";
import { getLocalizedErrorMessage, type SafeErrorCode } from "./lib/errorMessages";
import { UI_COPY } from "./lib/i18n";
import { formatINR } from "./lib/languages";
import {
  ensureScriptFontLoaded,
  loadPersistedLanguage,
  persistLanguage,
} from "./lib/locale";
import { useTheme } from "./lib/theme";
import type { DashboardData, Expense, LanguageCode } from "./lib/types";

const EASE_OUT_STRONG = [0.23, 1, 0.32, 1] as const;

function HeroSkeleton() {
  return (
    <div className="pt-6 pb-2 sm:pt-9" aria-busy="true">
      <div className="grid grid-cols-1 items-start gap-8 lg:grid-cols-12 lg:gap-12">
        <div className="space-y-4 lg:col-span-5">
          <div className="h-5 w-full max-w-[160px] rounded-full bg-[var(--bg-subtle)] motion-safe:animate-pulse" />
          <div className="h-16 w-full max-w-[240px] rounded-2xl bg-[var(--bg-subtle)] motion-safe:animate-pulse" />
          <div className="h-4 w-full max-w-[224px] rounded bg-[var(--bg-subtle)] motion-safe:animate-pulse" />
          <div className="h-2 w-full rounded-full bg-[var(--bg-subtle)] motion-safe:animate-pulse" />
          <div className="flex flex-wrap gap-6 pt-4 sm:gap-8">
            <div className="h-12 w-28 rounded-xl bg-[var(--bg-subtle)] motion-safe:animate-pulse" />
            <div className="h-12 w-24 rounded-xl bg-[var(--bg-subtle)] motion-safe:animate-pulse" />
          </div>
        </div>
        <div className="space-y-4 lg:col-span-7">
          <div className="h-5 w-full max-w-[256px] rounded-full bg-[var(--bg-subtle)] motion-safe:animate-pulse" />
          <div className="h-[70px] w-full rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface)] motion-safe:animate-pulse" />
          <div className="flex flex-wrap gap-2">
            <div className="h-8 w-28 rounded-full bg-[var(--bg-subtle)] motion-safe:animate-pulse" />
            <div className="h-8 w-24 rounded-full bg-[var(--bg-subtle)] motion-safe:animate-pulse" />
            <div className="h-8 w-24 rounded-full bg-[var(--bg-subtle)] motion-safe:animate-pulse" />
          </div>
          <div className="h-[98px] w-full rounded-[18px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] motion-safe:animate-pulse" />
        </div>
      </div>
    </div>
  );
}

function ActionRowSkeleton() {
  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-2" aria-busy="true">
      <div className="h-[282px] rounded-[22px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] motion-safe:animate-pulse" />
      <div className="h-[282px] rounded-[22px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] motion-safe:animate-pulse" />
    </div>
  );
}

function InsightsSkeleton() {
  return (
    <div className="space-y-6" aria-busy="true">
      <div className="h-[78px] rounded-[20px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] motion-safe:animate-pulse" />
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="h-[480px] rounded-[22px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] motion-safe:animate-pulse lg:col-span-5" />
        <div className="h-[480px] rounded-[22px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] motion-safe:animate-pulse lg:col-span-7" />
      </div>
    </div>
  );
}

export default function App() {
  const [language, setLanguage] = useState<LanguageCode>(() => loadPersistedLanguage());
  const [dashboard, setDashboard] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [backendErrorCode, setBackendErrorCode] = useState<SafeErrorCode | null>(null);
  const [configDegraded, setConfigDegraded] = useState(false);
  const [commandStage, setCommandStage] = useState<CommandStage>("idle");
  const [ledgerPulseKey, setLedgerPulseKey] = useState(0);
  const [gullakCoinKey, setGullakCoinKey] = useState(0);
  const [dataRevision, setDataRevision] = useState(0);
  const [resetKey, setResetKey] = useState(0);
  const [resettingDemo, setResettingDemo] = useState(false);

  // Monotonic sequence prevents stale responses from overwriting newer state
  const latestSeqRef = useRef(0);
  const { resolvedTheme, toggleTheme } = useTheme();
  const prefersReduced = Boolean(useReducedMotion());
  const isDemoSession = dashboard?.is_demo_session ?? false;

  const isListening = commandStage === "listening";
  const copy = UI_COPY[language] ?? UI_COPY["en-IN"];

  // Synchronize <html lang>, browser title, and on-demand regional Noto font with active language
  useEffect(() => {
    document.documentElement.lang = language;
    document.title = copy.pageTitle;
    ensureScriptFontLoaded(language);
  }, [language, copy.pageTitle]);

  const handleLanguageChange = useCallback((nextLang: LanguageCode) => {
    // Prevent prior-language audio from continuing after switching languages
    stopAllActiveAudio();
    persistLanguage(nextLang);
    setLanguage(nextLang);
  }, []);

  const commitDashboard = useCallback(
    (next: DashboardData, options: { bumpRevision?: boolean; seq?: number } = {}) => {
      if (options.seq !== undefined && options.seq < latestSeqRef.current) {
        return;
      }
      if (options.seq === undefined) {
        latestSeqRef.current += 1;
      }
      setDashboard(next);
      setBackendErrorCode(null);
      if (options.bumpRevision) {
        setDataRevision((r) => r + 1);
      }
    },
    []
  );

  const loadDashboard = useCallback(async () => {
    const seq = ++latestSeqRef.current;
    setLoading(true);
    setBackendErrorCode(null);
    try {
      const [data, health] = await Promise.all([
        fetchDashboard(),
        fetchHealth().catch(() => null),
      ]);
      if (seq < latestSeqRef.current) return;
      commitDashboard(data, { seq });
      setConfigDegraded(Boolean(health && !health.checks.sarvam_config.configured));
    } catch (err) {
      if (seq < latestSeqRef.current) return;
      const safeCode: SafeErrorCode =
        err instanceof ApiClientError ? err.code : "NETWORK_ERROR";
      setBackendErrorCode(safeCode);
      toast.error(copy.backendUnavailableTitle, {
        id: "backend-unreachable",
        description: getLocalizedErrorMessage(safeCode, language),
      });
    } finally {
      if (seq === latestSeqRef.current) {
        setLoading(false);
      }
    }
  }, [commitDashboard, copy.backendUnavailableTitle, language]);

  useEffect(() => {
    loadDashboard();
    // Initial mount load only; subsequent retries use explicit Retry button
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleUpdateBudget(nextBudget: number) {
    const toastId = toast.loading(copy.saving);
    try {
      const updated = await updateMonthlyBudget(nextBudget);
      commitDashboard(updated, { bumpRevision: true });
      toast.success(
        `${copy.monthlyBudget}: ${formatINR(updated.monthly_budget)}`,
        { id: toastId }
      );
    } catch (err) {
      toast.error(formatClientError(err, language), {
        id: toastId,
      });
      throw err;
    }
  }

  async function handleUpdateExpense(
    id: number,
    updates: {
      merchant: string;
      amount: number;
      category: string;
      date: string;
      notes: string;
    }
  ) {
    const toastId = toast.loading(copy.saving);
    try {
      const res = await updateExpenseById(id, updates);
      commitDashboard(res.dashboard, { bumpRevision: true });
      toast.success(
        `${formatINR(res.expense.amount)} · ${res.expense.merchant}`,
        { id: toastId }
      );
    } catch (err) {
      toast.error(formatClientError(err, language), {
        id: toastId,
      });
      throw err;
    }
  }

  async function handleDeleteExpense(expense: Expense) {
    const toastId = toast.loading(copy.remove);
    try {
      const updated = await deleteExpenseById(expense.id);
      commitDashboard(updated, { bumpRevision: true });
      toast.success(`${copy.entryRemoved}: ${expense.merchant}`, {
        id: toastId,
        duration: 8000,
        description: `${formatINR(updated.remaining_budget)} ${copy.leftLabel}`,
        action: {
          label: copy.undo,
          onClick: async () => {
            const restoreToast = toast.loading(copy.saving);
            try {
              const restored = await createExpense({
                amount: expense.amount,
                category: expense.category,
                merchant: expense.merchant,
                date: expense.date,
                notes: expense.notes,
                source: expense.source,
                language: expense.language,
              });
              commitDashboard(restored.dashboard, { bumpRevision: true });
              toast.success(`${copy.entryRestored}: ${restored.expense.merchant}`, {
                id: restoreToast,
              });
            } catch (restoreErr) {
              toast.error(formatClientError(restoreErr, language), {
                id: restoreToast,
              });
            }
          },
        },
      });
    } catch (err) {
      toast.error(formatClientError(err, language), {
        id: toastId,
      });
    }
  }

  async function handleResetDemo() {
    if (!isDemoSession || resettingDemo) return;
    setResettingDemo(true);
    stopAllActiveAudio();
    const toastId = toast.loading(copy.resettingDemo);
    try {
      const res = await resetDemoSession();
      commitDashboard(res.dashboard, { bumpRevision: true });
      setResetKey((k) => k + 1);
      toast.success(copy.demoResetDone, {
        id: toastId,
        description: `${formatINR(res.dashboard.remaining_budget)} ${copy.leftLabel}`,
      });
    } catch (err) {
      toast.error(formatClientError(err, language), { id: toastId });
    } finally {
      setResettingDemo(false);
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
          onLanguageChange={handleLanguageChange}
          theme={resolvedTheme}
          onToggleTheme={toggleTheme}
          isDemoSession={isDemoSession}
          resettingDemo={resettingDemo}
          onResetDemo={handleResetDemo}
        />

        <main
          id="main-content"
          className="mx-auto w-full max-w-[1240px] px-4 sm:px-6"
        >
          {!loading && !dashboard ? (
            /* Honest Backend-Unavailable State — Never Show Fake Default ₹25,000 */
            <section
              role="alert"
              className="mx-auto my-14 max-w-[540px] rounded-[24px] border border-[var(--accent-terracotta-border)] bg-[var(--bg-surface)] p-7 text-center"
              style={{ boxShadow: "var(--shadow-card)" }}
            >
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-[var(--accent-terracotta-soft)] text-[var(--accent-terracotta-text)]">
                <AlertTriangle className="h-5 w-5" strokeWidth={2} />
              </div>
              <h1 className="font-editorial mt-4 text-[26px] font-medium tracking-[-0.02em] text-[var(--text-primary)]">
                {copy.backendUnavailableTitle}
              </h1>
              <p className="mt-2 text-[14px] leading-[1.6] text-[var(--text-secondary)]">
                {backendErrorCode
                  ? getLocalizedErrorMessage(backendErrorCode, language)
                  : copy.backendUnavailableBody}
              </p>
              <button
                type="button"
                onClick={() => loadDashboard()}
                className="chip-lift pressable mt-6 inline-flex h-10 items-center justify-center gap-2 rounded-full bg-[var(--btn-primary-bg)] px-6 text-[13.5px] font-semibold text-[var(--btn-primary-fg)] hover:bg-[var(--btn-primary-bg-hover)]"
              >
                <RefreshCw className="h-4 w-4" strokeWidth={2} />
                <span>{copy.retry}</span>
              </button>
            </section>
          ) : loading && !dashboard ? (
            <>
              <HeroSkeleton />
              <hr className="my-10 border-0 border-t border-[var(--border-hairline)] sm:my-12" />
              <ActionRowSkeleton />
              <hr className="my-10 border-0 border-t border-[var(--border-hairline)] sm:my-12" />
              <InsightsSkeleton />
            </>
          ) : (
            dashboard && (
              <>
                {configDegraded && (
                  <div
                    role="status"
                    className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-[14px] border border-[var(--accent-ochre-border)] bg-[var(--accent-ochre-soft)] px-4 py-2.5 text-[13px] font-medium text-[var(--accent-ochre-text)]"
                  >
                    <span className="flex items-center gap-2">
                      <AlertTriangle className="h-4 w-4 shrink-0" strokeWidth={2} />
                      <span>
                        {getLocalizedErrorMessage("SERVICE_NOT_CONFIGURED", language)}
                      </span>
                    </span>
                    <button
                      type="button"
                      onClick={() => loadDashboard()}
                      className="pressable inline-flex items-center gap-1 rounded-full border border-[var(--accent-ochre-border)] bg-[var(--bg-surface)]/80 px-2.5 py-0.5 text-[11.5px] font-semibold"
                    >
                      <RefreshCw className="h-3 w-3" strokeWidth={2} />
                      <span>{copy.retry}</span>
                    </button>
                  </div>
                )}
                {/* 1. Open Editorial Hero + Flowing Perimeter Command Bar & Living Waveform Pill */}
                <HeroStage
                  dashboard={dashboard}
                  language={language}
                  theme={resolvedTheme}
                  loading={loading}
                  dataRevision={dataRevision}
                  resetKey={resetKey}
                  externalCoinKey={gullakCoinKey}
                  onLogged={(next) => commitDashboard(next, { bumpRevision: true })}
                  onUpdateBudget={handleUpdateBudget}
                  onStageChange={setCommandStage}
                  onStreakLand={() => setLedgerPulseKey((k) => k + 1)}
                />

                <hr className="my-10 border-0 border-t border-[var(--border-hairline)] sm:my-12" />

                {/* 2. Equal-Height Middle Action Row */}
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
                    daysRemaining={dashboard.period?.days_remaining ?? 1}
                    theme={resolvedTheme}
                    dataRevision={dataRevision}
                    resetKey={resetKey}
                  />
                  <ReceiptScanner
                    language={language}
                    theme={resolvedTheme}
                    activeDateIso={dashboard.period?.today}
                    resetKey={resetKey}
                    onConfirmed={(next, { inActiveMonth }) => {
                      commitDashboard(next, { bumpRevision: true });
                      setLedgerPulseKey((k) => k + 1);
                      if (inActiveMonth) {
                        setGullakCoinKey((k) => k + 1);
                      }
                    }}
                  />
                </motion.div>

                <hr className="my-10 border-0 border-t border-[var(--border-hairline)] sm:my-12" />

                {/* 3. Unified Insights: Voice Coach + Active-Month Spend Mix + Full Paginated Ledger */}
                <motion.div
                  initial={prefersReduced ? { opacity: 0 } : { opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{
                    duration: 0.32,
                    delay: prefersReduced ? 0 : 0.18,
                    ease: EASE_OUT_STRONG,
                  }}
                >
                  <Suspense fallback={<InsightsSkeleton />}>
                    <BentoInsights
                      dashboard={dashboard}
                      language={language}
                      theme={resolvedTheme}
                      dimmed={isListening}
                      ledgerPulseKey={ledgerPulseKey}
                      dataRevision={dataRevision}
                      resetKey={resetKey}
                      onUpdateExpense={handleUpdateExpense}
                      onDeleteExpense={handleDeleteExpense}
                    />
                  </Suspense>
                </motion.div>
              </>
            )
          )}
        </main>

        <footer className="mx-auto mt-12 w-full max-w-[1240px] px-4 sm:px-6">
          <div className="space-y-2 border-t border-[var(--border-hairline)] pt-6 text-[12px] text-[var(--text-secondary)]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span>{copy.footerLeft}</span>
              <span>{copy.footerRight}</span>
            </div>
            <p className="text-[11.5px] leading-[1.55] text-[var(--text-tertiary)]">
              {copy.footerPrivacyNotice}
            </p>
          </div>
        </footer>
      </div>
    </MotionConfig>
  );
}
