import { Suspense, lazy, useCallback, useEffect, useRef, useState } from "react";
import { MotionConfig, motion, useReducedMotion } from "framer-motion";
import { AlertTriangle, RefreshCw } from "lucide-react";
import { Toaster, toast } from "sonner";
import type { GullakReactionKind } from "./components/Gullak3DCanvas";
import { HeroStage, type CommandStage } from "./components/HeroStage";
import { ImpulseOracle } from "./components/ImpulseOracle";
import { PersonalizationPanel } from "./components/PersonalizationPanel";
import { ReceiptScanner } from "./components/ReceiptScanner";
import { TopBar } from "./components/TopBar";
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
import {
  DEFAULT_PREFERENCES,
  applyPreferencesToDocument,
  loadPreferences,
  savePreferences,
  type UserPreferences,
} from "./lib/preferences";
import { useTheme } from "./lib/theme";
import type { DashboardData, Expense, LanguageCode } from "./lib/types";

const BentoInsights = lazy(() =>
  import("./components/BentoInsights").then((m) => ({
    default: m.BentoInsights,
  }))
);

const EASE_OUT_STRONG = [0.23, 1, 0.32, 1] as const;

function HeroSkeleton() {
  return (
    <div className="pt-6 pb-2 sm:pt-8" aria-busy="true">
      <div className="grid grid-cols-1 items-stretch gap-6 lg:grid-cols-12 lg:gap-8">
        <div className="flex flex-col justify-between gap-7 lg:col-span-7">
          <div className="space-y-4">
            <div className="h-5 w-full max-w-[190px] rounded-full bg-[var(--bg-subtle)] motion-safe:animate-pulse" />
            <div className="h-16 w-full max-w-[250px] rounded-2xl bg-[var(--bg-subtle)] motion-safe:animate-pulse" />
            <div className="h-4 w-full max-w-[240px] rounded bg-[var(--bg-subtle)] motion-safe:animate-pulse" />
            <div className="h-1.5 w-full rounded-full bg-[var(--bg-subtle)] motion-safe:animate-pulse" />
          </div>
          <div className="space-y-3">
            <div className="h-[66px] w-full rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface)] motion-safe:animate-pulse" />
            <div className="flex flex-wrap gap-2">
              <div className="h-9 w-32 rounded-full bg-[var(--bg-subtle)] motion-safe:animate-pulse" />
              <div className="h-9 w-32 rounded-full bg-[var(--bg-subtle)] motion-safe:animate-pulse" />
              <div className="h-9 w-32 rounded-full bg-[var(--bg-subtle)] motion-safe:animate-pulse" />
            </div>
          </div>
        </div>
        <div className="h-[360px] rounded-[24px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] motion-safe:animate-pulse lg:col-span-5" />
      </div>
    </div>
  );
}

function ActionRowSkeleton() {
  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-2" aria-busy="true">
      <div className="h-[340px] rounded-[22px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] motion-safe:animate-pulse" />
      <div className="h-[340px] rounded-[22px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] motion-safe:animate-pulse" />
    </div>
  );
}

function InsightsSkeleton() {
  return (
    <div className="space-y-6" aria-busy="true">
      <div className="h-[78px] rounded-[22px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] motion-safe:animate-pulse" />
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="h-[460px] rounded-[22px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] motion-safe:animate-pulse lg:col-span-5" />
        <div className="h-[460px] rounded-[22px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] motion-safe:animate-pulse lg:col-span-7" />
      </div>
    </div>
  );
}

export default function App() {
  const [language, setLanguage] = useState<LanguageCode>(() => loadPersistedLanguage());
  const [prefs, setPrefs] = useState<UserPreferences>(() => loadPreferences());
  const [personalizeOpen, setPersonalizeOpen] = useState(false);
  const personalizeTriggerRef = useRef<HTMLButtonElement | null>(null);

  const [dashboard, setDashboard] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [backendErrorCode, setBackendErrorCode] = useState<SafeErrorCode | null>(null);
  const [configDegraded, setConfigDegraded] = useState(false);
  const [commandStage, setCommandStage] = useState<CommandStage>("idle");
  const [ledgerPulseKey, setLedgerPulseKey] = useState(0);
  const [gullakReaction, setGullakReaction] = useState<{
    key: number;
    kind: GullakReactionKind;
  }>({ key: 0, kind: "none" });
  const [sampleReceiptTriggerKey, setSampleReceiptTriggerKey] = useState(0);
  const [dataRevision, setDataRevision] = useState(0);
  const [resetKey, setResetKey] = useState(0);
  const [resettingDemo, setResettingDemo] = useState(false);

  const latestSeqRef = useRef(0);
  const { resolvedTheme, appearance, setAppearance, toggleTheme } = useTheme();
  const osPrefersReduced = Boolean(useReducedMotion());
  const effectiveReduced = osPrefersReduced || prefs.reducedAnimation;
  const isDemoSession = dashboard?.is_demo_session ?? false;

  const isListening = commandStage === "listening";
  const copy = UI_COPY[language] ?? UI_COPY["en-IN"];

  // Synchronize accent theme & reduced-motion preference on <html> and persist locally
  useEffect(() => {
    applyPreferencesToDocument(prefs);
    savePreferences(prefs);
    if (prefs.privacyMode) {
      toast.dismiss();
    }
  }, [prefs]);

  // Synchronize <html lang>, document title, and on-demand Indic script fonts
  useEffect(() => {
    document.documentElement.lang = language;
    document.title = copy.pageTitle;
    ensureScriptFontLoaded(language);
  }, [language, copy.pageTitle]);

  const handleUpdatePrefs = useCallback((patch: Partial<UserPreferences>) => {
    setPrefs((prev) => ({ ...prev, ...patch }));
  }, []);

  const handleResetAppearance = useCallback(() => {
    setPrefs({ ...DEFAULT_PREFERENCES });
    setAppearance("system");
  }, [setAppearance]);

  const handleOpenPersonalize = useCallback((trigger: HTMLButtonElement | null) => {
    personalizeTriggerRef.current = trigger;
    setPersonalizeOpen(true);
  }, []);

  const handleClosePersonalize = useCallback(() => {
    setPersonalizeOpen(false);
    requestAnimationFrame(() => {
      personalizeTriggerRef.current?.focus();
    });
  }, []);

  const triggerGullak = useCallback((kind: GullakReactionKind) => {
    setGullakReaction((prev) => ({ key: prev.key + 1, kind }));
  }, []);

  const handleLanguageChange = useCallback((nextLang: LanguageCode) => {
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleUpdateBudget(nextBudget: number) {
    const previousBudget = dashboard?.monthly_budget ?? nextBudget;
    const toastId = toast.loading(copy.saving);
    try {
      const updated = await updateMonthlyBudget(nextBudget);
      commitDashboard(updated, { bumpRevision: true });
      if (updated.monthly_budget > previousBudget) {
        triggerGullak("budget_up");
      }
      toast.success(
        prefs.privacyMode
          ? copy.privacyBudgetUpdated
          : `${copy.monthlyBudget}: ${formatINR(updated.monthly_budget)}`,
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
        prefs.privacyMode
          ? `${copy.privacyExpenseUpdated} · ${res.expense.merchant}`
          : `${formatINR(res.expense.amount)} · ${res.expense.merchant}`,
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
      triggerGullak("restore");
      toast.success(`${copy.entryRemoved}: ${expense.merchant}`, {
        id: toastId,
        duration: 8000,
        description: prefs.privacyMode
          ? undefined
          : `${formatINR(updated.remaining_budget)} ${copy.leftLabel}`,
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
              triggerGullak("expense");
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
      triggerGullak("restore");
      toast.success(copy.demoResetDone, {
        id: toastId,
        description: prefs.privacyMode
          ? undefined
          : `${formatINR(res.dashboard.remaining_budget)} ${copy.leftLabel}`,
      });
    } catch (err) {
      toast.error(formatClientError(err, language), { id: toastId });
    } finally {
      setResettingDemo(false);
    }
  }

  function handleTriggerSampleReceipt() {
    const el = document.getElementById("receipt-scanner");
    if (el) {
      el.scrollIntoView({
        behavior: effectiveReduced ? "auto" : "smooth",
        block: "center",
      });
    }
    setSampleReceiptTriggerKey((k) => k + 1);
  }

  return (
    <MotionConfig reducedMotion={prefs.reducedAnimation ? "always" : "user"}>
      <div className="editorial-canvas min-h-screen pb-14 text-[var(--text-primary)]">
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
          privacyMode={prefs.privacyMode}
          onTogglePrivacy={() =>
            handleUpdatePrefs({ privacyMode: !prefs.privacyMode })
          }
          gullakFinish={prefs.gullakFinish}
          onOpenPersonalize={handleOpenPersonalize}
          isDemoSession={isDemoSession}
          resettingDemo={resettingDemo}
          onResetDemo={handleResetDemo}
        />

        <PersonalizationPanel
          open={personalizeOpen}
          onClose={handleClosePersonalize}
          language={language}
          theme={resolvedTheme}
          appearance={appearance}
          onAppearanceChange={setAppearance}
          prefs={prefs}
          onUpdatePrefs={handleUpdatePrefs}
          onResetAppearance={handleResetAppearance}
          isDemoSession={isDemoSession}
          resettingDemo={resettingDemo}
          onResetDemo={handleResetDemo}
        />

        <main
          id="main-content"
          className="mx-auto w-full max-w-[1200px] px-4 sm:px-6"
        >
          {!loading && !dashboard ? (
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
              <hr className="my-9 border-0 border-t border-[var(--border-hairline)] sm:my-11" />
              <ActionRowSkeleton />
              <hr className="my-9 border-0 border-t border-[var(--border-hairline)] sm:my-11" />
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

                {/* 1. Three-Object Editorial Hero: Available Money + 3D Gullak + Voice Command */}
                <HeroStage
                  dashboard={dashboard}
                  language={language}
                  theme={resolvedTheme}
                  gullakFinish={prefs.gullakFinish}
                  displayName={prefs.displayName}
                  privacyMode={prefs.privacyMode}
                  reducedAnimation={prefs.reducedAnimation}
                  loading={loading}
                  dataRevision={dataRevision}
                  resetKey={resetKey}
                  externalGullakReaction={gullakReaction}
                  onLogged={(next, kind) => {
                    commitDashboard(next, { bumpRevision: true });
                    if (kind !== "none") triggerGullak(kind);
                  }}
                  onUpdateBudget={handleUpdateBudget}
                  onOpenPersonalize={handleOpenPersonalize}
                  onTriggerSampleReceipt={handleTriggerSampleReceipt}
                  onStageChange={setCommandStage}
                  onStreakLand={() => setLedgerPulseKey((k) => k + 1)}
                />

                <hr className="my-9 border-0 border-t border-[var(--border-hairline)] sm:my-11" />

                {/* 2. Affordability Simulator + Physical Paper Receipt Scanner */}
                <motion.div
                  initial={effectiveReduced ? { opacity: 0 } : { opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{
                    duration: 0.28,
                    delay: effectiveReduced ? 0 : 0.08,
                    ease: EASE_OUT_STRONG,
                  }}
                  className={`grid grid-cols-1 gap-6 transition-opacity duration-250 lg:grid-cols-2 lg:items-start ${
                    isListening ? "opacity-55" : "opacity-100"
                  }`}
                >
                  <ImpulseOracle
                    language={language}
                    remainingBudget={dashboard.remaining_budget}
                    daysRemaining={dashboard.period?.days_remaining ?? 1}
                    privacyMode={prefs.privacyMode}
                    reducedAnimation={prefs.reducedAnimation}
                    dataRevision={dataRevision}
                    resetKey={resetKey}
                  />
                  <ReceiptScanner
                    language={language}
                    privacyMode={prefs.privacyMode}
                    reducedAnimation={prefs.reducedAnimation}
                    activeDateIso={dashboard.period?.today}
                    resetKey={resetKey}
                    externalSampleTriggerKey={sampleReceiptTriggerKey}
                    onConfirmed={(next, { inActiveMonth }) => {
                      commitDashboard(next, { bumpRevision: true });
                      setLedgerPulseKey((k) => k + 1);
                      if (inActiveMonth) {
                        triggerGullak("expense");
                      }
                    }}
                  />
                </motion.div>

                <hr className="my-9 border-0 border-t border-[var(--border-hairline)] sm:my-11" />

                {/* 3. Voice Coach + Active-Month Spend Mix + Grouped/Filterable Activity Ledger */}
                <motion.div
                  initial={effectiveReduced ? { opacity: 0 } : { opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{
                    duration: 0.28,
                    delay: effectiveReduced ? 0 : 0.12,
                    ease: EASE_OUT_STRONG,
                  }}
                >
                  <Suspense fallback={<InsightsSkeleton />}>
                    <BentoInsights
                      dashboard={dashboard}
                      language={language}
                      theme={resolvedTheme}
                      privacyMode={prefs.privacyMode}
                      reducedAnimation={prefs.reducedAnimation}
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

        <footer className="mx-auto mt-12 w-full max-w-[1200px] px-4 sm:px-6">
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
