import { useEffect, useState } from "react";
import { MotionConfig } from "framer-motion";
import { Toaster, toast } from "sonner";
import { BentoInsights } from "./components/BentoInsights";
import { BudgetStrip } from "./components/BudgetStrip";
import { ImpulseOracle } from "./components/ImpulseOracle";
import { ReceiptScanner } from "./components/ReceiptScanner";
import { TopBar } from "./components/TopBar";
import { VoiceOrb } from "./components/VoiceOrb";
import type { OrbVisualStage } from "./components/VoiceOrb3D";
import {
  deleteExpenseById,
  fetchDashboard,
  updateMonthlyBudget,
} from "./lib/api";
import { UI_COPY } from "./lib/i18n";
import { formatINR } from "./lib/languages";
import type { DashboardData, LanguageCode } from "./lib/types";

const EMPTY_DASHBOARD: DashboardData = {
  monthly_budget: 25000,
  total_spent: 0,
  remaining_budget: 25000,
  spent_percent: 0,
  transaction_count: 0,
  category_breakdown: [],
  recent_transactions: [],
};

function LowerBentoSkeleton() {
  return (
    <div
      className="grid grid-cols-1 gap-5 lg:grid-cols-12"
      aria-busy="true"
      aria-label="Loading spending insights"
    >
      <div className="h-[380px] animate-pulse rounded-[22px] border border-white/[0.08] bg-[#090b0e] lg:col-span-5" />
      <div className="h-[380px] animate-pulse rounded-[22px] border border-white/[0.08] bg-[#090b0e] lg:col-span-3" />
      <div className="h-[380px] animate-pulse rounded-[22px] border border-white/[0.08] bg-[#090b0e] lg:col-span-4" />
    </div>
  );
}

export default function App() {
  const [language, setLanguage] = useState<LanguageCode>("hi-IN");
  const [dashboard, setDashboard] = useState<DashboardData>(EMPTY_DASHBOARD);
  const [loading, setLoading] = useState(true);
  const [voiceStage, setVoiceStage] = useState<OrbVisualStage>("idle");

  const isListening = voiceStage === "listening";
  const copy = UI_COPY[language] ?? UI_COPY["en-IN"];

  useEffect(() => {
    let mounted = true;
    fetchDashboard()
      .then((data) => {
        if (mounted) setDashboard(data);
      })
      .catch((err) => {
        toast.error("Backend unreachable", {
          id: "backend-unreachable",
          description:
            err instanceof Error
              ? err.message
              : "Start the FastAPI backend on port 8000.",
        });
      })
      .finally(() => {
        if (mounted) setLoading(false);
      });
    return () => {
      mounted = false;
    };
  }, []);

  async function handleUpdateBudget(nextBudget: number) {
    const toastId = toast.loading("Updating monthly budget...");
    try {
      const updated = await updateMonthlyBudget(nextBudget);
      setDashboard(updated);
      toast.success(`Budget updated to ${formatINR(updated.monthly_budget)}`, {
        id: toastId,
        description: `${formatINR(updated.remaining_budget)} remaining this month`,
      });
    } catch (err) {
      toast.error("Could not update budget", {
        id: toastId,
        description: err instanceof Error ? err.message : "Try again",
      });
    }
  }

  async function handleDeleteExpense(id: number) {
    const toastId = toast.loading("Removing entry...");
    try {
      const updated = await deleteExpenseById(id);
      setDashboard(updated);
      toast.success("Entry removed from ledger", {
        id: toastId,
        description: `${formatINR(updated.remaining_budget)} remaining`,
      });
    } catch (err) {
      toast.error("Could not delete entry", {
        id: toastId,
        description: err instanceof Error ? err.message : "Try again",
      });
    }
  }

  return (
    <MotionConfig reducedMotion="user">
      <div className="obsidian-canvas min-h-screen pb-12 text-white">
        <Toaster
          theme="dark"
          richColors
          position="bottom-right"
          visibleToasts={3}
          offset={20}
          mobileOffset={14}
          toastOptions={{
            style: {
              background: "rgba(14, 17, 22, 0.9)",
              border: "1px solid rgba(255, 255, 255, 0.14)",
              borderRadius: "14px",
              color: "#ffffff",
              fontFamily: "var(--font-sans)",
            },
          }}
        />

        <TopBar language={language} onLanguageChange={setLanguage} />

        <main className="mx-auto mt-4 w-full max-w-[1380px] space-y-5 px-3 sm:mt-5 sm:px-6">
          {/* 1. Primary Financial Question Directly Under Header */}
          <BudgetStrip
            dashboard={dashboard}
            language={language}
            loading={loading}
            dimmed={isListening}
            onUpdateBudget={handleUpdateBudget}
          />

          {/* 2. Asymmetric Command Deck — Equal Bottom Alignment on Desktop */}
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-12 lg:items-stretch">
            <div className="flex flex-col lg:col-span-7">
              <VoiceOrb
                language={language}
                onLogged={setDashboard}
                onStageChange={setVoiceStage}
              />
            </div>

            <div
              className={`flex flex-col gap-5 transition-opacity duration-300 lg:col-span-5 ${
                isListening ? "opacity-55" : "opacity-100"
              }`}
            >
              <ImpulseOracle
                language={language}
                remainingBudget={dashboard.remaining_budget}
              />
              <ReceiptScanner language={language} onScanned={setDashboard} />
            </div>
          </div>

          {/* 3. Lower Bento Insights & Real-Audio Voice Coach */}
          {loading ? (
            <LowerBentoSkeleton />
          ) : (
            <BentoInsights
              dashboard={dashboard}
              language={language}
              dimmed={isListening}
              onDeleteExpense={handleDeleteExpense}
            />
          )}
        </main>

        <footer className="mx-auto mt-8 flex max-w-[1380px] items-center justify-between px-4 text-[12px] text-[#96a0ac] sm:px-6">
          <span>HisabVoice · Vernacular Money & Receipt Coach</span>
          <span>{copy.poweredBy}</span>
        </footer>
      </div>
    </MotionConfig>
  );
}
