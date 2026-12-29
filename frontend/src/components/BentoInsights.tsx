import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import {
  Banknote,
  Check,
  ChevronDown,
  ChevronUp,
  Eye,
  EyeOff,
  Keyboard,
  Loader2,
  Mic,
  Pause,
  Pencil,
  Play,
  Receipt,
  RefreshCw,
  ScanLine,
  Search,
  Smartphone,
  Trash2,
  TrendingUp,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { Cell, Pie, PieChart, ResponsiveContainer, Sector } from "recharts";
import { toast } from "sonner";
import { AnimatedINR } from "./AnimatedNumber";
import { PipelineDisclosure } from "./PipelineDisclosure";
import {
  fetchExpenseReceiptDetails,
  fetchExpensesPage,
  fetchVoiceCoach,
  formatClientError,
  retryTtsAudio,
} from "../lib/api";
import { claimAudioChannel, releaseAudioChannel } from "../lib/audioPlayer";
import { getLocalizedErrorMessage } from "../lib/errorMessages";
import { UI_COPY, localizeDemoNote } from "../lib/i18n";
import {
  CATEGORIES,
  LANGUAGES,
  formatINR,
  formatRelativeDate,
  getCategoryColor,
  parseLocalizedNumber,
} from "../lib/languages";
import { maskCurrencyInText, maskMoney } from "../lib/preferences";
import type { ResolvedTheme } from "../lib/theme";
import type {
  DashboardData,
  Expense,
  ExpenseReceiptDetailsResponse,
  LanguageCode,
  VoiceCoachResponse,
} from "../lib/types";

interface BentoInsightsProps {
  dashboard: DashboardData;
  language: LanguageCode;
  theme: ResolvedTheme;
  privacyMode: boolean;
  reducedAnimation: boolean;
  dimmed?: boolean;
  ledgerPulseKey?: number;
  dataRevision: number;
  resetKey?: number;
  onUpdateExpense: (
    id: number,
    updates: {
      merchant: string;
      amount: number;
      category: string;
      date: string;
      notes: string;
    }
  ) => Promise<void>;
  onDeleteExpense: (expense: Expense) => Promise<void>;
}

const BAR_COUNT = 32;
const LEDGER_PAGE_SIZE = 25;
const IDLE_BARS = [
  0.22, 0.34, 0.48, 0.3, 0.56, 0.4, 0.26, 0.46, 0.58, 0.36, 0.24, 0.52, 0.42,
  0.32, 0.54, 0.38, 0.26, 0.5, 0.42, 0.34, 0.52, 0.38, 0.28, 0.44, 0.34, 0.48,
  0.38, 0.54, 0.3, 0.42, 0.32, 0.22,
];

function getExpenseIcon(tx: Expense) {
  if (tx.source === "voice") return Mic;
  if (tx.source === "text") return Keyboard;
  if (tx.source === "receipt") return ScanLine;
  if (/\bcash\b|नकद/i.test(tx.notes || "")) return Banknote;
  return Smartphone;
}

function getDateGroupKey(
  isoDate: string,
  referenceTodayIso?: string
): "today" | "yesterday" | "earlier" {
  const parts = isoDate.split("-").map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return "earlier";
  const target = new Date(parts[0], parts[1] - 1, parts[2]);
  let todayMidnight: Date;
  if (referenceTodayIso) {
    const r = referenceTodayIso.split("-").map(Number);
    todayMidnight =
      r.length === 3 && !r.some(Number.isNaN)
        ? new Date(r[0], r[1] - 1, r[2])
        : new Date(new Date().getFullYear(), new Date().getMonth(), new Date().getDate());
  } else {
    const now = new Date();
    todayMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  }
  const diffDays = Math.round(
    (todayMidnight.getTime() - target.getTime()) / (1000 * 60 * 60 * 24)
  );
  if (diffDays === 0) return "today";
  if (diffDays === 1) return "yesterday";
  return "earlier";
}

interface ActiveSliceProps {
  cx?: number;
  cy?: number;
  innerRadius?: number;
  outerRadius?: number;
  startAngle?: number;
  endAngle?: number;
  fill?: string;
}

function renderExpandedSlice(props: ActiveSliceProps) {
  const {
    cx = 0,
    cy = 0,
    innerRadius = 62,
    outerRadius = 86,
    startAngle = 0,
    endAngle = 0,
    fill = "#52B788",
  } = props;

  return (
    <g>
      <Sector
        cx={cx}
        cy={cy}
        innerRadius={outerRadius + 9}
        outerRadius={outerRadius + 12}
        startAngle={startAngle}
        endAngle={endAngle}
        fill={fill}
        opacity={0.36}
        cornerRadius={3}
      />
      <Sector
        cx={cx}
        cy={cy}
        innerRadius={innerRadius - 1}
        outerRadius={outerRadius + 7}
        startAngle={startAngle}
        endAngle={endAngle}
        fill={fill}
        cornerRadius={5}
      />
    </g>
  );
}

export function BentoInsights({
  dashboard,
  language,
  theme,
  privacyMode,
  reducedAnimation,
  dimmed = false,
  ledgerPulseKey = 0,
  dataRevision,
  resetKey = 0,
  onUpdateExpense,
  onDeleteExpense,
}: BentoInsightsProps) {
  const [coachLoading, setCoachLoading] = useState(false);
  const [coach, setCoach] = useState<VoiceCoachResponse | null>(null);
  const [coachRevision, setCoachRevision] = useState<number>(dataRevision);
  const [isPlaying, setIsPlaying] = useState(false);
  const [autoplayBlocked, setAutoplayBlocked] = useState(false);
  const [retryingAudio, setRetryingAudio] = useState(false);
  const [showEnglish, setShowEnglish] = useState(false);
  const [revealPrivateCoach, setRevealPrivateCoach] = useState(false);
  const [deletingId, setDeletingId] = useState<number | null>(null);
  const coachInFlightRef = useRef(false);

  // Full paginated ledger + compact search & category filter
  const [showAllLedger, setShowAllLedger] = useState(false);
  const [expandedItems, setExpandedItems] = useState<Expense[]>([]);
  const [expandedTotal, setExpandedTotal] = useState<number>(
    dashboard.all_time_transaction_count
  );
  const [expandedHasMore, setExpandedHasMore] = useState(false);
  const [ledgerLoading, setLedgerLoading] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedCategory, setSelectedCategory] = useState<string>("ALL");
  const ledgerSeqRef = useRef(0);

  // Inline permanent edit state
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editMerchant, setEditMerchant] = useState("");
  const [editAmount, setEditAmount] = useState("");
  const [editCategory, setEditCategory] = useState("Other");
  const [editDate, setEditDate] = useState("");
  const [editNotes, setEditNotes] = useState("");
  const [savingRowEdit, setSavingRowEdit] = useState(false);
  const [expandedNoteId, setExpandedNoteId] = useState<number | null>(null);
  const [expandedReceiptId, setExpandedReceiptId] = useState<number | null>(null);
  const [loadingReceiptId, setLoadingReceiptId] = useState<number | null>(null);
  const [receiptDetailsCache, setReceiptDetailsCache] = useState<
    Record<number, ExpenseReceiptDetailsResponse>
  >({});
  const editRowBtnRefs = useRef<Record<number, HTMLButtonElement | null>>({});
  const editMerchantInputRef = useRef<HTMLInputElement | null>(null);
  const editOpenedAtRef = useRef<number>(0);

  const [hoverSliceIndex, setHoverSliceIndex] = useState<number | null>(null);
  const [pinnedSliceIndex, setPinnedSliceIndex] = useState<number | null>(null);
  const activeSliceIndex = hoverSliceIndex ?? pinnedSliceIndex;
  const [ledgerArrived, setLedgerArrived] = useState(false);

  const prefersReduced = Boolean(useReducedMotion()) || reducedAnimation;

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioUrlRef = useRef<string | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const rafRef = useRef<number | null>(null);
  const barRefs = useRef<(HTMLSpanElement | null)[]>([]);

  const activeLang = LANGUAGES.find((l) => l.code === language) ?? LANGUAGES[0];
  const copy = UI_COPY[language] ?? UI_COPY["en-IN"];

  useEffect(() => {
    if (ledgerPulseKey === 0) return;
    setLedgerArrived(true);
    const id = window.setTimeout(() => setLedgerArrived(false), 750);
    return () => window.clearTimeout(id);
  }, [ledgerPulseKey]);

  const loadLedgerPage = useCallback(
    async (offset: number, append: boolean, limit = LEDGER_PAGE_SIZE) => {
      const seq = ++ledgerSeqRef.current;
      setLedgerLoading(true);
      try {
        const res = await fetchExpensesPage({ limit, offset, scope: "all" });
        if (seq !== ledgerSeqRef.current) return;
        setExpandedItems((prev) => {
          if (!append) return res.items;
          const seen = new Set(prev.map((x) => x.id));
          return [...prev, ...res.items.filter((x) => !seen.has(x.id))];
        });
        setExpandedTotal(res.total);
        setExpandedHasMore(res.has_more);
      } catch (err) {
        if (seq !== ledgerSeqRef.current) return;
        toast.error(formatClientError(err, language));
      } finally {
        if (seq === ledgerSeqRef.current) setLedgerLoading(false);
      }
    },
    [language]
  );

  const isFiltering =
    searchQuery.trim().length > 0 || selectedCategory !== "ALL";

  useEffect(() => {
    if (!showAllLedger && !isFiltering) return;
    const currentCount = Math.max(LEDGER_PAGE_SIZE, expandedItems.length);
    loadLedgerPage(0, false, Math.min(200, currentCount));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showAllLedger, isFiltering, dataRevision]);

  const coachIsStale = coach !== null && coachRevision !== dataRevision;
  const coachIsPriorLanguage = coach !== null && coach.language !== language;
  const coachLangNative =
    LANGUAGES.find((l) => l.code === coach?.language)?.native ?? coach?.language ?? "";

  function resetBars() {
    barRefs.current.forEach((bar, i) => {
      if (!bar) return;
      bar.style.transform = `scaleY(${IDLE_BARS[i] * 0.62})`;
      bar.style.opacity = "0.62";
    });
  }

  function stopWaveformLoop() {
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  }

  function startWaveformLoop() {
    stopWaveformLoop();
    const analyser = analyserRef.current;
    if (!analyser || prefersReduced) {
      barRefs.current.forEach((bar, i) => {
        if (!bar) return;
        bar.style.transform = `scaleY(${IDLE_BARS[i]})`;
        bar.style.opacity = "0.95";
      });
      return;
    }

    const freqData = new Uint8Array(analyser.frequencyBinCount);
    const tick = () => {
      analyser.getByteFrequencyData(freqData);
      const usableBins = Math.max(BAR_COUNT, Math.floor(freqData.length * 0.72));
      for (let i = 0; i < BAR_COUNT; i++) {
        const bar = barRefs.current[i];
        if (!bar) continue;
        const binIndex = Math.min(
          freqData.length - 1,
          Math.floor((i / BAR_COUNT) * usableBins)
        );
        const energy = freqData[binIndex] / 255;
        const scale = Math.min(1, Math.max(0.16, 0.16 + energy * 0.92));
        bar.style.transform = `scaleY(${scale.toFixed(3)})`;
        bar.style.opacity = (0.5 + energy * 0.5).toFixed(2);
      }
      rafRef.current = requestAnimationFrame(tick);
    };
    tick();
  }

  function cleanupAudio() {
    stopWaveformLoop();
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current = null;
    }
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
      analyserRef.current = null;
    }
    if (audioUrlRef.current) {
      URL.revokeObjectURL(audioUrlRef.current);
      audioUrlRef.current = null;
    }
    releaseAudioChannel("voice-coach");
    setAutoplayBlocked(false);
  }

  useEffect(() => {
    return () => {
      cleanupAudio();
    };
  }, []);

  useEffect(() => {
    cleanupAudio();
    setIsPlaying(false);
    resetBars();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [language]);

  useEffect(() => {
    setRevealPrivateCoach(false);
    if (privacyMode && isPlaying) {
      cleanupAudio();
      setIsPlaying(false);
      resetBars();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [privacyMode]);

  useEffect(() => {
    if (resetKey === 0) return;
    cleanupAudio();
    setIsPlaying(false);
    setCoach(null);
    setShowAllLedger(false);
    setExpandedItems([]);
    setExpandedHasMore(false);
    setSearchQuery("");
    setSelectedCategory("ALL");
    setEditingId(null);
    setExpandedNoteId(null);
    setExpandedReceiptId(null);
    setReceiptDetailsCache({});
    setHoverSliceIndex(null);
    setPinnedSliceIndex(null);
  }, [resetKey]);

  function base64ToBlobUrl(b64: string, mime = "audio/wav"): string {
    const binary = atob(b64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    const blob = new Blob([bytes], { type: mime });
    return URL.createObjectURL(blob);
  }

  async function attachAndPlayCoachAudio(audioBase64: string, mimeType = "audio/wav") {
    cleanupAudio();
    claimAudioChannel("voice-coach", () => {
      cleanupAudio();
      setIsPlaying(false);
      resetBars();
    });

    const nextUrl = base64ToBlobUrl(audioBase64, mimeType);
    audioUrlRef.current = nextUrl;

    const audio = new Audio(nextUrl);
    audio.crossOrigin = "anonymous";
    audioRef.current = audio;

    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext })
          .webkitAudioContext;
      const ctx = new AudioCtx();
      const source = ctx.createMediaElementSource(audio);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 128;
      analyser.smoothingTimeConstant = 0.72;
      source.connect(analyser);
      analyser.connect(ctx.destination);
      audioCtxRef.current = ctx;
      analyserRef.current = analyser;
    } catch {
      analyserRef.current = null;
    }

    audio.onplay = () => {
      if (audioCtxRef.current?.state === "suspended") {
        audioCtxRef.current.resume().catch(() => {});
      }
      setAutoplayBlocked(false);
      setIsPlaying(true);
      startWaveformLoop();
    };
    audio.onpause = () => {
      setIsPlaying(false);
      stopWaveformLoop();
      resetBars();
    };
    audio.onended = () => {
      setIsPlaying(false);
      stopWaveformLoop();
      releaseAudioChannel("voice-coach");
      resetBars();
    };

    try {
      await audio.play();
    } catch {
      setAutoplayBlocked(true);
      setIsPlaying(false);
      resetBars();
    }
  }

  async function handleGenerateCoach() {
    if (coachInFlightRef.current) return;
    coachInFlightRef.current = true;
    setCoachLoading(true);
    setShowEnglish(false);
    setAutoplayBlocked(false);
    const snapshotRevision = dataRevision;
    const toastId = toast.loading(copy.synthesizingSummary, {
      description: activeLang.native,
    });

    try {
      cleanupAudio();
      setIsPlaying(false);

      const data = await fetchVoiceCoach(
        language,
        Boolean(coach && coachRevision === dataRevision && coach.language === language)
      );
      setCoach(data);
      setCoachRevision(snapshotRevision);
      setRevealPrivateCoach(false);

      const hasAudio = Boolean(data.audio_base64 && data.audio_available !== false);
      if (hasAudio && data.audio_base64) {
        toast.success(copy.readyToReplay, {
          id: toastId,
          description: activeLang.native,
        });
        if (!privacyMode) {
          await attachAndPlayCoachAudio(data.audio_base64, data.mime_type || "audio/wav");
        }
      } else {
        toast.success(copy.textOnlyFallback, {
          id: toastId,
          description: activeLang.native,
        });
      }
    } catch (err) {
      toast.error(formatClientError(err, language), {
        id: toastId,
      });
    } finally {
      setCoachLoading(false);
      coachInFlightRef.current = false;
    }
  }

  async function handleRetryCoachVoice() {
    if (!coach || retryingAudio) return;
    setRetryingAudio(true);
    const targetLang = (coach.language as LanguageCode) || language;
    try {
      const res = await retryTtsAudio(coach.text, targetLang);
      setCoach((prev) =>
        prev
          ? {
              ...prev,
              audio_base64: res.audio_base64,
              audio_available: true,
              audio_error_code: null,
              mime_type: res.mime_type,
              speaker: res.speaker,
              pipeline_trace: [
                ...(prev.pipeline_trace ?? []),
                ...(res.pipeline_trace ?? []),
              ],
            }
          : null
      );
      await attachAndPlayCoachAudio(res.audio_base64, res.mime_type || "audio/wav");
    } catch (err) {
      toast.error(formatClientError(err, language));
    } finally {
      setRetryingAudio(false);
    }
  }

  function togglePlayback() {
    const audio = audioRef.current;
    if (!coach || !coach.audio_base64 || coach.audio_available === false) return;
    if (!audio) {
      attachAndPlayCoachAudio(coach.audio_base64, coach.mime_type || "audio/wav");
      return;
    }
    if (isPlaying) {
      audio.pause();
    } else {
      claimAudioChannel("voice-coach", () => {
        cleanupAudio();
        setIsPlaying(false);
        resetBars();
      });
      if (audioCtxRef.current?.state === "suspended") {
        audioCtxRef.current.resume().catch(() => {});
      }
      if (audio.ended) audio.currentTime = 0;
      audio.play().catch(() => {
        setAutoplayBlocked(true);
      });
    }
  }

  function openRowEditor(tx: Expense) {
    editOpenedAtRef.current = performance.now();
    setEditingId(tx.id);
    setEditMerchant(tx.merchant);
    setEditAmount(String(tx.amount));
    setEditCategory(tx.category);
    setEditDate(tx.date);
    setEditNotes(tx.notes || "");
    window.requestAnimationFrame(() => {
      editMerchantInputRef.current?.focus();
    });
  }

  function closeRowEditor(restoreId: number) {
    setEditingId(null);
    window.requestAnimationFrame(() => {
      editRowBtnRefs.current[restoreId]?.focus();
    });
  }

  async function handleSaveRowEdit(e: React.FormEvent, tx: Expense) {
    e.preventDefault();
    if (performance.now() - editOpenedAtRef.current < 160) return;
    const numericAmount = parseLocalizedNumber(editAmount);
    if (!editMerchant.trim() || !Number.isFinite(numericAmount) || numericAmount <= 0) {
      toast.error(getLocalizedErrorMessage("INVALID_INPUT", language));
      return;
    }

    setSavingRowEdit(true);
    try {
      await onUpdateExpense(tx.id, {
        merchant: editMerchant.trim(),
        amount: numericAmount,
        category: editCategory,
        date: editDate || tx.date,
        notes: editNotes.trim(),
      });
      closeRowEditor(tx.id);
    } catch {
      // Keep editor open with user's draft intact
    } finally {
      setSavingRowEdit(false);
    }
  }

  async function handleToggleReceiptItems(expenseId: number) {
    if (expandedReceiptId === expenseId) {
      setExpandedReceiptId(null);
      return;
    }
    setExpandedReceiptId(expenseId);
    if (receiptDetailsCache[expenseId]) return;
    setLoadingReceiptId(expenseId);
    try {
      const details = await fetchExpenseReceiptDetails(expenseId);
      setReceiptDetailsCache((prev) => ({ ...prev, [expenseId]: details }));
    } catch (err) {
      setExpandedReceiptId(null);
      toast.error(formatClientError(err, language));
    } finally {
      setLoadingReceiptId((cur) => (cur === expenseId ? null : cur));
    }
  }

  async function handleDelete(tx: Expense) {
    setDeletingId(tx.id);
    try {
      await onDeleteExpense(tx);
      if (editingId === tx.id) setEditingId(null);
    } finally {
      setDeletingId(null);
    }
  }

  const allTimeCount = dashboard.all_time_transaction_count;
  const sourceTransactions =
    showAllLedger || isFiltering
      ? expandedItems.length > 0
        ? expandedItems
        : dashboard.recent_transactions
      : dashboard.recent_transactions.slice(0, 5);

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const visibleTransactions = useMemo(() => {
    return sourceTransactions.filter((tx) => {
      if (selectedCategory !== "ALL" && tx.category !== selectedCategory) {
        return false;
      }
      if (!normalizedQuery) return true;
      const localizedNote = localizeDemoNote(tx.merchant, tx.notes, language);
      const localizedCat = copy.categories[tx.category] ?? tx.category;
      return (
        tx.merchant.toLowerCase().includes(normalizedQuery) ||
        (tx.notes || "").toLowerCase().includes(normalizedQuery) ||
        localizedNote.toLowerCase().includes(normalizedQuery) ||
        localizedCat.toLowerCase().includes(normalizedQuery)
      );
    });
  }, [sourceTransactions, selectedCategory, normalizedQuery, language, copy.categories]);

  // Group transactions cleanly by Today / Yesterday / Earlier
  const groupedTransactions = useMemo(() => {
    const order: Array<"today" | "yesterday" | "earlier"> = [
      "today",
      "yesterday",
      "earlier",
    ];
    const buckets: Record<"today" | "yesterday" | "earlier", Expense[]> = {
      today: [],
      yesterday: [],
      earlier: [],
    };
    for (const tx of visibleTransactions) {
      const k = getDateGroupKey(tx.date, dashboard.period?.today);
      buckets[k].push(tx);
    }
    return order
      .filter((k) => buckets[k].length > 0)
      .map((k) => ({
        key: k,
        label:
          k === "today"
            ? copy.today
            : k === "yesterday"
            ? copy.yesterday
            : copy.earlierGroup,
        items: buckets[k],
      }));
  }, [visibleTransactions, dashboard.period?.today, copy.today, copy.yesterday, copy.earlierGroup]);

  const filterCategories = useMemo(() => {
    const present = new Set<string>(dashboard.category_breakdown.map((c) => c.category));
    for (const tx of sourceTransactions) present.add(tx.category);
    return CATEGORIES.filter((c) => present.has(c));
  }, [dashboard.category_breakdown, sourceTransactions]);

  const remainingToLoad = Math.max(0, expandedTotal - sourceTransactions.length);

  const categories = dashboard.category_breakdown;
  const activeCategory =
    activeSliceIndex !== null ? categories[activeSliceIndex] ?? null : null;
  const topCategory = categories[0] ?? null;
  const coachHasAudio = Boolean(coach?.audio_base64 && coach.audio_available !== false);
  const coachLiveAnnouncement = coachLoading
    ? copy.synthesizingSummary
    : isPlaying
    ? copy.speakingSummary
    : coach
    ? coachHasAudio
      ? copy.readyToReplay
      : copy.textOnlyFallback
    : "";

  return (
    <section
      id="insights"
      aria-label={copy.coachTitle}
      className={`space-y-6 transition-opacity duration-250 ${
        dimmed ? "opacity-55" : "opacity-100"
      }`}
    >
      <div role="status" aria-live="polite" className="sr-only">
        {coachLiveAnnouncement}
      </div>

      {/* Personal Audio Financial Briefing Bar */}
      <div
        className="overflow-hidden rounded-[22px] border border-[var(--border-hairline)] bg-[var(--bg-surface)]"
        style={{ boxShadow: "var(--shadow-card)" }}
      >
        <div className="flex flex-wrap items-center justify-between gap-4 px-5 py-4">
          <div className="flex min-w-0 items-center gap-3.5">
            <AnimatePresence initial={false}>
              {coachHasAudio && (
                <motion.button
                  key="coach-play-btn"
                  type="button"
                  initial={{ opacity: 0, scale: 0.85 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.85 }}
                  transition={{ type: "spring", bounce: 0, duration: 0.22 }}
                  onClick={togglePlayback}
                  aria-label={isPlaying ? copy.stop : copy.replay}
                  className="pressable flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[var(--accent-brand)] text-[var(--accent-brand-fg)] hover:opacity-92"
                >
                  {isPlaying ? (
                    <Pause className="h-4.5 w-4.5 fill-current" />
                  ) : (
                    <Play className="ml-0.5 h-4.5 w-4.5 fill-current" />
                  )}
                </motion.button>
              )}
            </AnimatePresence>

            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <h2 className="font-editorial text-[21px] font-medium tracking-[-0.015em] text-[var(--text-primary)]">
                  {copy.coachTitle}
                </h2>
                <span className="text-[13px] font-medium text-[var(--text-tertiary)]">
                  · {activeLang.native}
                </span>
                {coach?.cached && !coachIsStale && !coachIsPriorLanguage && (
                  <span className="text-[12px] font-semibold text-[var(--accent-sage)]">
                    · {copy.cachedBriefingTag}
                  </span>
                )}
                {(coachIsStale || coachIsPriorLanguage) && (
                  <span className="rounded-[7px] border border-[var(--accent-ochre-border)] bg-[var(--accent-ochre-soft)] px-2 py-0.5 text-[11.5px] font-semibold text-[var(--accent-ochre-text)]">
                    {coachIsStale
                      ? copy.staleInsightTag
                      : copy.generatedInLanguage(coachLangNative)}
                  </span>
                )}
              </div>
              <p className="mt-0.5 flex items-start gap-1.5 text-[13.5px] leading-[1.45] text-[var(--text-secondary)]">
                {coach && !coachHasAudio ? (
                  <VolumeX
                    className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--text-tertiary)]"
                    strokeWidth={1.85}
                  />
                ) : (
                  <Volume2
                    className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--accent-brand)]"
                    strokeWidth={1.85}
                  />
                )}
                <span>
                  {coachLoading
                    ? copy.synthesizingSummary
                    : isPlaying
                    ? copy.speakingSummary
                    : coach && !coachHasAudio
                    ? copy.textOnlyFallback
                    : coachHasAudio
                    ? copy.readyToReplay
                    : copy.coachSubtitle}
                </span>
              </p>
            </div>
          </div>

          {coachHasAudio && (
            <div
              className="hidden h-9 flex-1 max-w-[260px] items-center justify-between gap-[3px] md:flex"
              aria-hidden="true"
            >
              {IDLE_BARS.map((val, idx) => (
                <span
                  key={idx}
                  ref={(el) => {
                    barRefs.current[idx] = el;
                  }}
                  style={{
                    transform: `scaleY(${val * 0.62})`,
                    opacity: 0.62,
                  }}
                  className={`h-full w-[3px] origin-center rounded-full transition-colors duration-200 ${
                    isPlaying ? "bg-[var(--accent-brand)]" : "bg-[var(--text-tertiary)]"
                  }`}
                />
              ))}
            </div>
          )}

          <div className="flex shrink-0 flex-wrap items-center gap-2">
            {coachHasAudio && autoplayBlocked && !isPlaying && (
              <button
                type="button"
                onClick={togglePlayback}
                className="chip-lift pressable inline-flex h-10 items-center justify-center gap-1.5 rounded-[11px] border border-[var(--accent-brand-border)] bg-[var(--accent-brand-soft)] px-4 text-[13px] font-semibold text-[var(--accent-brand-text)]"
              >
                <Play className="h-3.5 w-3.5 fill-current" />
                <span>{copy.tapToPlayAudio}</span>
              </button>
            )}

            {coach && !coachHasAudio && (
              <button
                type="button"
                disabled={retryingAudio}
                onClick={handleRetryCoachVoice}
                className="chip-lift pressable inline-flex h-10 items-center justify-center gap-1.5 rounded-[11px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-4 text-[13px] font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-50"
              >
                {retryingAudio ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="h-3.5 w-3.5" strokeWidth={2} />
                )}
                <span>{copy.retryVoice}</span>
              </button>
            )}

            <button
              type="button"
              disabled={coachLoading}
              onClick={handleGenerateCoach}
              className="chip-lift pressable inline-flex h-10 min-w-[128px] shrink-0 items-center justify-center gap-2 rounded-[11px] bg-[var(--btn-primary-bg)] px-4.5 text-[13.5px] font-semibold text-[var(--btn-primary-fg)] hover:bg-[var(--btn-primary-bg-hover)] disabled:opacity-50"
            >
              {coachLoading ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={2.2} />
              ) : coach ? (
                <RefreshCw className="h-3.5 w-3.5" strokeWidth={2.1} />
              ) : (
                <Volume2 className="h-4 w-4" strokeWidth={2} />
              )}
              <span>{coach ? copy.refresh : copy.briefMe}</span>
            </button>
          </div>
        </div>

        <AnimatePresence initial={false}>
          {coach && (
            <motion.div
              key={`${coach.language}-${showEnglish}-${coachRevision}-${revealPrivateCoach}`}
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: "auto" }}
              exit={{ opacity: 0, height: 0 }}
              transition={{ type: "spring", bounce: 0, duration: 0.28 }}
              className="overflow-hidden border-t border-[var(--border-hairline)] bg-[var(--bg-subtle)]/55"
            >
              <div className="px-5 py-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[12.5px] font-semibold text-[var(--accent-brand-text)]">
                      {LANGUAGES.find((l) => l.code === coach.language)?.native ??
                        coach.language}
                    </span>
                    {coach.translation_fallback && (
                      <span className="text-[12px] text-[var(--text-tertiary)]">
                        · {copy.translationFallbackNote}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-3">
                    {privacyMode && revealPrivateCoach && (
                      <button
                        type="button"
                        onClick={() => setRevealPrivateCoach(false)}
                        className="inline-flex items-center gap-1 text-[12.5px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                      >
                        <EyeOff className="h-3.5 w-3.5" strokeWidth={1.9} aria-hidden="true" />
                        <span>{copy.privacyHideAgain}</span>
                      </button>
                    )}
                    {(!privacyMode || revealPrivateCoach) && coach.language !== "en-IN" && (
                      <button
                        type="button"
                        onClick={() => setShowEnglish((v) => !v)}
                        className="text-[12.5px] font-medium text-[var(--text-secondary)] underline decoration-[var(--border-strong)] underline-offset-4 hover:text-[var(--text-primary)]"
                      >
                        {showEnglish ? copy.showOriginal : copy.showEnglish}
                      </button>
                    )}
                  </div>
                </div>
                {privacyMode && !revealPrivateCoach ? (
                  <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2.5 rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3.5 py-2.5 text-[13px] text-[var(--text-secondary)]">
                    <span className="inline-flex items-center gap-2">
                      <EyeOff className="h-4 w-4 shrink-0 text-[var(--text-tertiary)]" strokeWidth={1.9} aria-hidden="true" />
                      <span>{copy.privacyHiddenNote}</span>
                    </span>
                    <button
                      type="button"
                      onClick={() => setRevealPrivateCoach(true)}
                      className="pressable inline-flex h-8 items-center gap-1.5 rounded-[9px] border border-[var(--border-strong)] bg-[var(--bg-subtle)] px-3 text-[12.5px] font-semibold text-[var(--text-primary)] hover:border-[var(--accent-brand)]"
                    >
                      <Eye className="h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" />
                      <span>{copy.privacyRevealOnce}</span>
                    </button>
                  </div>
                ) : (
                  <p className="mt-1.5 max-w-[75ch] text-[14.5px] leading-[1.68] text-[var(--text-primary)]">
                    {showEnglish ? coach.english_text : coach.text}
                  </p>
                )}
                <PipelineDisclosure steps={coach.pipeline_trace} language={language} />
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* Bottom 2-Column Editorial Split: Spend Mix + Grouped/Filterable Activity Ledger */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start">
        {/* Spend Mix (5 cols) — Clean Interactive Donut + Accessible Table */}
        <div
          className="flex flex-col justify-between rounded-[22px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 sm:p-6 lg:col-span-5"
          style={{ boxShadow: "var(--shadow-card)" }}
          onMouseLeave={() => setHoverSliceIndex(null)}
        >
          <div className="flex flex-col">
            <div className="flex items-baseline justify-between gap-2">
              <div>
                <h2 className="font-editorial text-[22px] font-medium tracking-[-0.02em] text-[var(--text-primary)] sm:text-[23px]">
                  {copy.spendMix}
                </h2>
                <p className="mt-0.5 text-[13.5px] text-[var(--text-secondary)]">
                  {copy.byCategory}
                </p>
              </div>
              <span className="tabular-nums-strict font-mono text-[13px] font-medium text-[var(--text-tertiary)]">
                {copy.categoriesCount(categories.length)}
              </span>
            </div>

            <div
              aria-hidden="true"
              className="relative my-2 flex h-[228px] min-h-[228px] w-full shrink-0 items-center justify-center"
            >
              {categories.length > 0 ? (
                <div className="relative flex h-full w-full items-center justify-center">
                  <ResponsiveContainer width="100%" height={228}>
                    <PieChart>
                      <Pie
                        data={categories}
                        dataKey="amount"
                        nameKey="category"
                        cx="50%"
                        cy="50%"
                        innerRadius={62}
                        outerRadius={86}
                        paddingAngle={3}
                        stroke="none"
                        activeIndex={activeSliceIndex ?? undefined}
                        activeShape={renderExpandedSlice}
                        onMouseEnter={(_, index) => setHoverSliceIndex(index)}
                        onMouseLeave={() => setHoverSliceIndex(null)}
                        isAnimationActive={!prefersReduced}
                        animationDuration={380}
                      >
                        {categories.map((entry, idx) => (
                          <Cell
                            key={entry.category}
                            fill={getCategoryColor(entry.category, theme)}
                            fillOpacity={
                              activeSliceIndex === null || activeSliceIndex === idx
                                ? 1
                                : 0.34
                            }
                            style={{
                              cursor: "pointer",
                              transition: "fill-opacity 160ms ease",
                            }}
                          />
                        ))}
                      </Pie>
                    </PieChart>
                  </ResponsiveContainer>

                  {/* Center Readout */}
                  <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center px-10 text-center">
                    <AnimatePresence mode="wait" initial={false}>
                      {activeCategory ? (
                        <motion.div
                          key={`center-${activeCategory.category}`}
                          initial={prefersReduced ? { opacity: 0 } : { opacity: 0, scale: 0.95 }}
                          animate={{ opacity: 1, scale: 1 }}
                          exit={prefersReduced ? { opacity: 0 } : { opacity: 0, scale: 0.95 }}
                          transition={{ duration: 0.15 }}
                          className="flex flex-col items-center"
                        >
                          <span className="inline-flex max-w-[116px] items-center gap-1.5 text-[11px] font-semibold text-[var(--text-secondary)]">
                            <span
                              className="h-2 w-2 shrink-0 rounded-full"
                              style={{
                                backgroundColor: getCategoryColor(
                                  activeCategory.category,
                                  theme
                                ),
                              }}
                            />
                            <span className="truncate">
                              {copy.categories[activeCategory.category] ??
                                activeCategory.category}
                            </span>
                          </span>
                          <AnimatedINR
                            value={activeCategory.amount}
                            masked={privacyMode}
                            className="font-editorial mt-0.5 text-[23px] font-medium leading-tight text-[var(--text-primary)]"
                          />
                          <span className="tabular-nums-strict mt-0.5 rounded-full bg-[var(--bg-subtle)] px-2 py-0.5 font-mono text-[11px] font-semibold text-[var(--text-secondary)]">
                            {activeCategory.percent}% · {activeCategory.count}
                          </span>
                        </motion.div>
                      ) : (
                        <motion.div
                          key="center-total"
                          initial={prefersReduced ? { opacity: 0 } : { opacity: 0, scale: 0.95 }}
                          animate={{ opacity: 1, scale: 1 }}
                          exit={prefersReduced ? { opacity: 0 } : { opacity: 0, scale: 0.95 }}
                          transition={{ duration: 0.15 }}
                          className="flex flex-col items-center"
                        >
                          <span className="text-[11.5px] font-medium text-[var(--text-tertiary)]">
                            {copy.totalSpent}
                          </span>
                          <AnimatedINR
                            value={dashboard.total_spent}
                            masked={privacyMode}
                            className="font-editorial mt-0.5 text-[24px] font-medium leading-tight text-[var(--text-primary)]"
                          />
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>
                </div>
              ) : (
                <div className="flex h-full items-center justify-center px-6 text-center text-[13.5px] text-[var(--text-tertiary)]">
                  {copy.noExpensesThisMonth}
                </div>
              )}
            </div>

            {/* Screen-reader-accessible text equivalent for the Spend Mix donut */}
            {categories.length > 0 && (
              <div className="sr-only">
                <table>
                  <caption>{copy.donutSummaryCaption}</caption>
                  <thead>
                    <tr>
                      <th scope="col">{copy.categoryLabel}</th>
                      <th scope="col">{copy.amountLabel}</th>
                      <th scope="col">%</th>
                    </tr>
                  </thead>
                  <tbody>
                    {categories.map((cat) => (
                      <tr key={`sr-${cat.category}`}>
                        <th scope="row">
                          {copy.categories[cat.category] ?? cat.category}
                        </th>
                        <td>{maskMoney(formatINR(cat.amount), privacyMode)}</td>
                        <td>{cat.percent}%</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {/* Keyboard & Touch Accessible Category Rows (All 8 Categories) */}
            <ul
              onMouseLeave={() => setHoverSliceIndex(null)}
              onBlur={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                  setHoverSliceIndex(null);
                }
              }}
            >
              {categories.map((cat, idx) => {
                const isPinned = pinnedSliceIndex === idx;
                const isActive = activeSliceIndex === idx;
                const isDimmed = activeSliceIndex !== null && !isActive;
                const localizedCat = copy.categories[cat.category] ?? cat.category;
                return (
                  <li
                    key={cat.category}
                    className="border-t border-[var(--border-hairline)] first:border-t-0"
                  >
                    <button
                      type="button"
                      aria-pressed={isPinned}
                      onMouseEnter={() => setHoverSliceIndex(idx)}
                      onFocus={() => setHoverSliceIndex(idx)}
                      onClick={() => {
                        if (isPinned) {
                          setPinnedSliceIndex(null);
                          setHoverSliceIndex(null);
                        } else {
                          setPinnedSliceIndex(idx);
                          setHoverSliceIndex(idx);
                        }
                      }}
                      className={`-mx-2 my-0.5 flex w-[calc(100%+1rem)] cursor-pointer items-center justify-between gap-2 rounded-[10px] px-2 py-2.5 text-left text-[13.5px] transition-[background-color,opacity] duration-150 ${
                        isActive ? "bg-[var(--bg-subtle)]" : "hover:bg-[var(--bg-subtle)]/65"
                      } ${isDimmed ? "opacity-60" : "opacity-100"}`}
                    >
                      <span className="flex min-w-0 items-center gap-2.5">
                        <span
                          aria-hidden="true"
                          className={`h-2.5 w-2.5 shrink-0 rounded-full transition-transform duration-150 ${
                            isActive ? "scale-125" : ""
                          }`}
                          style={{ backgroundColor: getCategoryColor(cat.category, theme) }}
                        />
                        <span className="truncate font-medium text-[var(--text-primary)]">
                          {localizedCat}
                        </span>
                        <span className="tabular-nums-strict font-mono text-[12px] text-[var(--text-tertiary)]">
                          ({cat.count})
                        </span>
                      </span>
                      <span className="tabular-nums-strict flex shrink-0 items-center gap-2.5 font-mono">
                        <span className="font-medium text-[var(--text-primary)]">
                          {maskMoney(formatINR(cat.amount), privacyMode)}
                        </span>
                        <span className="w-11 text-right text-[12.5px] text-[var(--text-tertiary)]">
                          {cat.percent}%
                        </span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>

          {topCategory && (
            <div className="mt-4 flex items-center justify-between gap-3 rounded-[14px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)]/75 px-3.5 py-2.5">
              <div className="flex min-w-0 items-center gap-2.5">
                <span
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[var(--bg-surface)]"
                  style={{ color: getCategoryColor(topCategory.category, theme) }}
                >
                  <TrendingUp className="h-3.5 w-3.5" strokeWidth={2} />
                </span>
                <div className="min-w-0">
                  <div className="text-[12px] font-medium text-[var(--text-tertiary)]">
                    {copy.topCategoryLabel}
                  </div>
                  <div className="truncate text-[13.5px] font-semibold text-[var(--text-primary)]">
                    {copy.categories[topCategory.category] ?? topCategory.category}
                  </div>
                </div>
              </div>
              <div className="tabular-nums-strict shrink-0 text-right font-mono">
                <div className="text-[14px] font-semibold text-[var(--text-primary)]">
                  {maskMoney(formatINR(topCategory.amount), privacyMode)}
                </div>
                <div className="text-[12px] text-[var(--text-tertiary)]">
                  {topCategory.percent}%
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Activity Ledger (7 cols) — Date Grouped + Compact Search & Category Filter + Inline Edit */}
        <div
          id="recent-ledger-card"
          className={`flex flex-col rounded-[22px] border bg-[var(--bg-surface)] p-5 transition-colors duration-300 sm:p-6 lg:col-span-7 ${
            ledgerArrived
              ? "border-[var(--accent-sage)]"
              : "border-[var(--border-hairline)]"
          }`}
          style={{ boxShadow: "var(--shadow-card)" }}
        >
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div>
              <h2 className="font-editorial text-[22px] font-medium tracking-[-0.02em] text-[var(--text-primary)] sm:text-[23px]">
                {copy.recentLedger}
              </h2>
              <p className="mt-0.5 text-[13.5px] text-[var(--text-secondary)]">
                {copy.ledgerSubtitle}
              </p>
            </div>
            <span className="tabular-nums-strict font-mono text-[13px] font-medium text-[var(--text-tertiary)]">
              {allTimeCount}
            </span>
          </div>

          {/* Compact Search & Category Filter Rail (Shown when ledger has entries) */}
          {allTimeCount > 0 && (
            <div className="mt-4 space-y-2.5">
              <div className="relative">
                <label htmlFor="ledger-search-input" className="sr-only">
                  {copy.searchLedgerPlaceholder}
                </label>
                <Search
                  className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-tertiary)]"
                  strokeWidth={2}
                  aria-hidden="true"
                />
                <input
                  id="ledger-search-input"
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={copy.searchLedgerPlaceholder}
                  className="h-9 w-full rounded-[11px] border border-[var(--border-hairline)] bg-[var(--bg-canvas)] pr-8 pl-9 text-base text-[var(--text-primary)] placeholder:text-[var(--text-tertiary)] outline-none transition-colors focus-visible:border-[var(--accent-brand)] sm:text-[13px]"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery("")}
                    aria-label={copy.clearFilters}
                    className="pressable absolute right-2 top-1/2 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-full text-[var(--text-tertiary)] hover:text-[var(--text-primary)]"
                  >
                    <X className="h-3.5 w-3.5" strokeWidth={2} />
                  </button>
                )}
              </div>

              {filterCategories.length > 1 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    aria-pressed={selectedCategory === "ALL"}
                    onClick={() => setSelectedCategory("ALL")}
                    className={`pressable rounded-[9px] border px-2.5 py-1 text-[12.5px] font-medium transition-colors ${
                      selectedCategory === "ALL"
                        ? "border-[var(--accent-brand-border)] bg-[var(--accent-brand-soft)] text-[var(--accent-brand-text)]"
                        : "border-[var(--border-hairline)] bg-[var(--bg-subtle)]/70 text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    {copy.allCategoriesFilter}
                  </button>
                  {filterCategories.map((cat) => {
                    const active = selectedCategory === cat;
                    return (
                      <button
                        key={cat}
                        type="button"
                        aria-pressed={active}
                        onClick={() => setSelectedCategory(active ? "ALL" : cat)}
                        className={`pressable inline-flex items-center gap-1.5 rounded-[9px] border px-2.5 py-1 text-[12.5px] font-medium transition-colors ${
                          active
                            ? "border-[var(--accent-brand-border)] bg-[var(--accent-brand-soft)] text-[var(--accent-brand-text)]"
                            : "border-[var(--border-hairline)] bg-[var(--bg-subtle)]/70 text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                        }`}
                      >
                        <span
                          aria-hidden="true"
                          className="h-1.5 w-1.5 shrink-0 rounded-full"
                          style={{ backgroundColor: getCategoryColor(cat, theme) }}
                        />
                        <span>{copy.categories[cat] ?? cat}</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* Grouped Activity Rows */}
          {allTimeCount === 0 ? (
            <div className="mt-8 flex min-h-[160px] items-center justify-center text-[13.5px] text-[var(--text-tertiary)]">
              {copy.noExpensesYet}
            </div>
          ) : visibleTransactions.length === 0 ? (
            <div className="mt-6 flex min-h-[140px] flex-col items-center justify-center gap-2.5 text-center">
              <p className="text-[13.5px] text-[var(--text-secondary)]">
                {copy.noMatchingExpenses}
              </p>
              <button
                type="button"
                onClick={() => {
                  setSearchQuery("");
                  setSelectedCategory("ALL");
                }}
                className="pressable rounded-full border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3.5 py-1.5 text-[12px] font-medium text-[var(--text-primary)] hover:border-[var(--border-strong)]"
              >
                {copy.clearFilters}
              </button>
            </div>
          ) : (
            <div className="mt-4 space-y-4">
              {groupedTransactions.map((group) => (
                <div key={group.key}>
                  <div className="mb-1 flex items-center gap-2 text-[11.5px] font-semibold text-[var(--text-tertiary)]">
                    <span>{group.label}</span>
                    <span className="h-px flex-1 bg-[var(--border-hairline)]" aria-hidden="true" />
                  </div>
                  <ul>
                    <AnimatePresence mode="popLayout" initial={false}>
                      {group.items.map((tx) => {
                        const SourceIcon = getExpenseIcon(tx);
                        const accent = getCategoryColor(tx.category, theme);
                        const relativeDate = formatRelativeDate(
                          tx.date,
                          copy,
                          dashboard.period?.today
                        );
                        const localizedCat = copy.categories[tx.category] ?? tx.category;
                        const rawDisplayNote =
                          localizeDemoNote(tx.merchant, tx.notes, language) || localizedCat;
                        const displayNote = maskCurrencyInText(rawDisplayNote, privacyMode);
                        const hasLongNote = displayNote.length > 52;
                        const isNoteExpanded = expandedNoteId === tx.id;
                        const isEditing = editingId === tx.id;
                        const isPriorMonth = tx.in_active_month === false;

                        return (
                          <motion.li
                            key={tx.id}
                            layout="position"
                            initial={{ opacity: 0, y: -5 }}
                            animate={{ opacity: 1, y: 0 }}
                            exit={{ opacity: 0 }}
                            transition={{ type: "spring", bounce: 0, duration: 0.22 }}
                            className="border-t border-[var(--border-hairline)] first:border-t-0"
                          >
                            {isEditing ? (
                              <form
                                onSubmit={(e) => handleSaveRowEdit(e, tx)}
                                onKeyDown={(e) => {
                                  if (e.key === "Escape" && !savingRowEdit) {
                                    e.preventDefault();
                                    closeRowEditor(tx.id);
                                  }
                                }}
                                className="my-2 rounded-[14px] border border-[var(--accent-brand-border)] bg-[var(--bg-subtle)]/75 p-3.5"
                              >
                                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-12">
                                  <div className="sm:col-span-5">
                                    <label
                                      htmlFor={`ledger-edit-merchant-${tx.id}`}
                                      className="mb-1 block text-[11px] font-medium text-[var(--text-tertiary)]"
                                    >
                                      {copy.merchantLabel}
                                    </label>
                                    <input
                                      ref={editMerchantInputRef}
                                      id={`ledger-edit-merchant-${tx.id}`}
                                      type="text"
                                      value={editMerchant}
                                      onChange={(e) => setEditMerchant(e.target.value)}
                                      className="h-9 w-full rounded-[9px] border border-[var(--border-input)] bg-[var(--bg-surface)] px-2.5 text-base text-[var(--text-primary)] outline-none focus-visible:border-[var(--accent-brand)] sm:text-[13px]"
                                    />
                                  </div>

                                  <div className="sm:col-span-3">
                                    <label
                                      htmlFor={`ledger-edit-amount-${tx.id}`}
                                      className="mb-1 block text-[11px] font-medium text-[var(--text-tertiary)]"
                                    >
                                      {copy.amountLabel}
                                    </label>
                                    <input
                                      id={`ledger-edit-amount-${tx.id}`}
                                      type="text"
                                      inputMode="decimal"
                                      value={editAmount}
                                      onChange={(e) => setEditAmount(e.target.value)}
                                      className="tabular-nums-strict h-9 w-full rounded-[9px] border border-[var(--border-input)] bg-[var(--bg-surface)] px-2.5 font-mono text-base text-[var(--text-primary)] outline-none focus-visible:border-[var(--accent-brand)] sm:text-[13px]"
                                    />
                                  </div>

                                  <div className="sm:col-span-4">
                                    <label
                                      htmlFor={`ledger-edit-category-${tx.id}`}
                                      className="mb-1 block text-[11px] font-medium text-[var(--text-tertiary)]"
                                    >
                                      {copy.categoryLabel}
                                    </label>
                                    <select
                                      id={`ledger-edit-category-${tx.id}`}
                                      value={editCategory}
                                      onChange={(e) => setEditCategory(e.target.value)}
                                      className="h-9 w-full rounded-[9px] border border-[var(--border-input)] bg-[var(--bg-surface)] px-2 text-base text-[var(--text-primary)] outline-none focus-visible:border-[var(--accent-brand)] sm:text-[13px]"
                                    >
                                      {CATEGORIES.map((cat) => (
                                        <option key={cat} value={cat}>
                                          {copy.categories[cat] ?? cat}
                                        </option>
                                      ))}
                                    </select>
                                  </div>

                                  <div className="sm:col-span-4">
                                    <label
                                      htmlFor={`ledger-edit-date-${tx.id}`}
                                      className="mb-1 block text-[11px] font-medium text-[var(--text-tertiary)]"
                                    >
                                      {copy.dateLabel}
                                    </label>
                                    <input
                                      id={`ledger-edit-date-${tx.id}`}
                                      type="date"
                                      value={editDate}
                                      onChange={(e) => setEditDate(e.target.value)}
                                      className="tabular-nums-strict h-9 w-full rounded-[9px] border border-[var(--border-input)] bg-[var(--bg-surface)] px-2 font-mono text-base text-[var(--text-primary)] outline-none focus-visible:border-[var(--accent-brand)] sm:text-[12.5px]"
                                    />
                                  </div>

                                  <div className="sm:col-span-8">
                                    <label
                                      htmlFor={`ledger-edit-notes-${tx.id}`}
                                      className="mb-1 block text-[11px] font-medium text-[var(--text-tertiary)]"
                                    >
                                      {copy.notesLabel}
                                    </label>
                                    <input
                                      id={`ledger-edit-notes-${tx.id}`}
                                      type="text"
                                      value={editNotes}
                                      onChange={(e) => setEditNotes(e.target.value)}
                                      className="h-9 w-full rounded-[9px] border border-[var(--border-input)] bg-[var(--bg-surface)] px-2.5 text-base text-[var(--text-primary)] outline-none focus-visible:border-[var(--accent-brand)] sm:text-[13px]"
                                    />
                                  </div>
                                </div>

                                <div className="mt-3 flex items-center justify-end gap-1.5">
                                  <button
                                    type="button"
                                    disabled={savingRowEdit}
                                    onClick={() => closeRowEditor(tx.id)}
                                    className="pressable inline-flex h-9 items-center gap-1 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3.5 text-[12px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                                  >
                                    <X className="h-3.5 w-3.5" strokeWidth={2} />
                                    <span>{copy.cancel}</span>
                                  </button>
                                  <button
                                    type="submit"
                                    disabled={savingRowEdit}
                                    className="pressable inline-flex h-9 items-center gap-1 rounded-full bg-[var(--btn-primary-bg)] px-4 text-[12px] font-semibold text-[var(--btn-primary-fg)] hover:bg-[var(--btn-primary-bg-hover)] disabled:opacity-45"
                                  >
                                    <Check className="h-3.5 w-3.5" strokeWidth={2.2} />
                                    <span>{savingRowEdit ? copy.saving : copy.save}</span>
                                  </button>
                                </div>
                              </form>
                            ) : (
                              <div className="ledger-row-interactive -mx-2 my-0.5 flex flex-col gap-2 rounded-[12px] px-2 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-3">
                                <div className="flex min-w-0 flex-1 items-start gap-3 sm:items-center sm:gap-3.5">
                                  <div
                                    className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[var(--border-hairline)] bg-[var(--bg-subtle)] sm:mt-0"
                                    style={{ color: accent }}
                                  >
                                    <SourceIcon
                                      className="h-4 w-4"
                                      strokeWidth={1.85}
                                      aria-hidden="true"
                                    />
                                  </div>
                                  <div className="min-w-0 flex-1">
                                    <div className="flex items-start justify-between gap-2 sm:block">
                                      <div className="flex min-w-0 flex-wrap items-center gap-1.5 sm:gap-2">
                                        <span
                                          title={tx.merchant}
                                          className="break-words line-clamp-2 text-[14px] font-semibold leading-[1.35] text-[var(--text-primary)]"
                                        >
                                          {tx.merchant}
                                        </span>
                                        <span className="hidden shrink-0 rounded-full bg-[var(--bg-subtle)] px-2 py-0.5 text-[11px] font-medium text-[var(--text-secondary)] sm:inline-block">
                                          {localizedCat}
                                        </span>
                                        {Boolean(
                                          tx.receipt_item_count && tx.receipt_item_count > 0
                                        ) && (
                                          <button
                                            type="button"
                                            aria-expanded={expandedReceiptId === tx.id}
                                            onClick={() => handleToggleReceiptItems(tx.id)}
                                            className="inline-flex shrink-0 items-center gap-1 rounded-full border border-[var(--accent-brand-border)] bg-[var(--accent-brand-soft)] px-2 py-0.5 text-[10.5px] font-semibold text-[var(--accent-brand-text)] hover:opacity-85"
                                          >
                                            <Receipt
                                              className="h-3 w-3"
                                              strokeWidth={2}
                                              aria-hidden="true"
                                            />
                                            <span>
                                              {copy.receiptItemsCount(tx.receipt_item_count ?? 0)}
                                            </span>
                                          </button>
                                        )}
                                        {isPriorMonth && (
                                          <span className="shrink-0 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--text-tertiary)]">
                                            {copy.priorMonthTag}
                                          </span>
                                        )}
                                      </div>
                                      <div className="tabular-nums-strict shrink-0 font-mono text-[14px] font-semibold text-[var(--text-primary)] sm:hidden">
                                        {maskMoney(formatINR(tx.amount), privacyMode)}
                                      </div>
                                    </div>
                                    <div className="mt-0.5 flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-[13px] text-[var(--text-tertiary)]">
                                      <span
                                        title={hasLongNote ? displayNote : undefined}
                                        className={
                                          isNoteExpanded
                                            ? "whitespace-normal break-words text-[var(--text-secondary)]"
                                            : "min-w-0 max-w-full truncate"
                                        }
                                      >
                                        {displayNote}
                                      </span>
                                      {hasLongNote && (
                                        <button
                                          type="button"
                                          aria-expanded={isNoteExpanded}
                                          onClick={() =>
                                            setExpandedNoteId(isNoteExpanded ? null : tx.id)
                                          }
                                          className="shrink-0 text-[12px] font-semibold text-[var(--accent-brand-text)] underline decoration-[var(--accent-brand-border)] underline-offset-2 hover:opacity-85"
                                        >
                                          {isNoteExpanded
                                            ? copy.hideFullNote
                                            : copy.showFullNote}
                                        </button>
                                      )}
                                    </div>
                                  </div>
                                </div>

                                <div className="flex items-center justify-between gap-2 pl-12 sm:shrink-0 sm:justify-end sm:gap-1.5 sm:pl-0">
                                  <div className="min-w-0 text-left sm:pr-1 sm:text-right">
                                    <div className="tabular-nums-strict hidden font-mono text-[14.5px] font-semibold text-[var(--text-primary)] sm:block">
                                      {maskMoney(formatINR(tx.amount), privacyMode)}
                                    </div>
                                    <div className="truncate text-[12px] font-medium text-[var(--text-tertiary)] sm:mt-0.5">
                                      {relativeDate}
                                    </div>
                                  </div>
                                  <div className="flex shrink-0 items-center gap-1 sm:gap-1.5">
                                    <button
                                      ref={(el) => {
                                        editRowBtnRefs.current[tx.id] = el;
                                      }}
                                      type="button"
                                      onClick={() => openRowEditor(tx)}
                                      aria-label={copy.editEntryAria(tx.merchant)}
                                      className="pressable flex h-9 w-9 items-center justify-center rounded-full text-[var(--text-tertiary)] opacity-75 transition-opacity hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)] hover:opacity-100 focus-visible:opacity-100"
                                    >
                                      <Pencil className="h-3.5 w-3.5" strokeWidth={1.85} />
                                    </button>
                                    <button
                                      type="button"
                                      disabled={deletingId === tx.id}
                                      onClick={() => handleDelete(tx)}
                                      aria-label={copy.deleteEntryAria(tx.merchant)}
                                      className="pressable flex h-9 w-9 items-center justify-center rounded-full text-[var(--text-tertiary)] opacity-75 transition-opacity hover:bg-[var(--accent-terracotta-soft)] hover:text-[var(--accent-terracotta-text)] hover:opacity-100 focus-visible:opacity-100"
                                    >
                                      <Trash2 className="h-3.5 w-3.5" strokeWidth={1.85} />
                                    </button>
                                  </div>
                                </div>
                              </div>
                            )}

                            {/* Persisted Structured Receipt Breakdown */}
                            {!isEditing && expandedReceiptId === tx.id && (
                              <div className="mb-3 ml-0 rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)]/70 p-3 text-[12px] sm:ml-12">
                                {loadingReceiptId === tx.id ? (
                                  <div className="flex items-center gap-2 text-[var(--text-tertiary)]">
                                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                    <span>{copy.loadingMore}</span>
                                  </div>
                                ) : receiptDetailsCache[tx.id] ? (
                                  <div className="space-y-2">
                                    {(() => {
                                      const rec = receiptDetailsCache[tx.id].receipt_record;
                                      const savedItems = receiptDetailsCache[tx.id].items;
                                      return (
                                        <>
                                          {(rec.subtotal !== null ||
                                            rec.tax_total !== null ||
                                            rec.discount_total !== null) && (
                                            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px] text-[var(--text-secondary)]">
                                              {rec.subtotal !== null && (
                                                <span>
                                                  {copy.receiptSubtotalLabel}:{" "}
                                                  <strong className="tabular-nums-strict font-mono text-[var(--text-primary)]">
                                                    {maskMoney(formatINR(rec.subtotal), privacyMode)}
                                                  </strong>
                                                </span>
                                              )}
                                              {rec.tax_total !== null && rec.tax_total > 0 && (
                                                <span>
                                                  {copy.receiptTaxLabel}:{" "}
                                                  <strong className="tabular-nums-strict font-mono text-[var(--text-primary)]">
                                                    {maskMoney(formatINR(rec.tax_total), privacyMode)}
                                                  </strong>
                                                  {rec.tax_mode === "tax_inclusive"
                                                    ? ` (${copy.receiptTaxInclusiveTag})`
                                                    : rec.tax_mode === "tax_exclusive"
                                                    ? ` (${copy.receiptTaxExclusiveTag})`
                                                    : ""}
                                                </span>
                                              )}
                                              {rec.discount_total !== null &&
                                                rec.discount_total > 0 && (
                                                  <span className="text-[var(--accent-sage)]">
                                                    {copy.receiptDiscountLabel}:{" "}
                                                    <strong className="tabular-nums-strict font-mono">
                                                      -
                                                      {maskMoney(
                                                        formatINR(rec.discount_total),
                                                        privacyMode
                                                      )}
                                                    </strong>
                                                  </span>
                                                )}
                                            </div>
                                          )}
                                          <ul className="divide-y divide-[var(--border-hairline)] border-t border-[var(--border-hairline)] pt-1">
                                            {savedItems.map((line, i) => (
                                              <li
                                                key={`${line.id ?? line.name}-${i}`}
                                                className="flex items-baseline justify-between gap-2 py-1"
                                              >
                                                <div className="min-w-0">
                                                  <span className="break-words font-medium text-[var(--text-primary)]">
                                                    {line.name}
                                                  </span>
                                                  {line.quantity != null &&
                                                    line.unit_price != null && (
                                                      <span className="tabular-nums-strict ml-2 font-mono text-[11px] text-[var(--text-tertiary)]">
                                                        {line.quantity} ×{" "}
                                                        {maskMoney(
                                                          formatINR(line.unit_price),
                                                          privacyMode
                                                        )}
                                                      </span>
                                                    )}
                                                </div>
                                                <span className="tabular-nums-strict shrink-0 font-mono font-medium text-[var(--text-primary)]">
                                                  {line.line_total != null
                                                    ? maskMoney(
                                                        formatINR(line.line_total),
                                                        privacyMode
                                                      )
                                                    : "—"}
                                                </span>
                                              </li>
                                            ))}
                                          </ul>
                                        </>
                                      );
                                    })()}
                                  </div>
                                ) : null}
                              </div>
                            )}
                          </motion.li>
                        );
                      })}
                    </AnimatePresence>
                  </ul>
                </div>
              ))}
            </div>
          )}

          {/* View All / Load More / Show Less Controls */}
          {allTimeCount > 5 && !isFiltering && (
            <div className="mt-2 flex flex-col gap-2 border-t border-[var(--border-hairline)] pt-3">
              {showAllLedger && expandedHasMore && (
                <button
                  type="button"
                  disabled={ledgerLoading}
                  onClick={() => loadLedgerPage(sourceTransactions.length, true)}
                  className="chip-lift pressable inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-[11px] border border-[var(--accent-brand-border)] bg-[var(--accent-brand-soft)] text-[13px] font-semibold text-[var(--accent-brand-text)] disabled:opacity-50"
                >
                  {ledgerLoading ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      <span>{copy.loadingMore}</span>
                    </>
                  ) : (
                    <span>{copy.loadMore(remainingToLoad)}</span>
                  )}
                </button>
              )}

              <button
                type="button"
                disabled={ledgerLoading && !showAllLedger}
                onClick={() => {
                  const next = !showAllLedger;
                  setShowAllLedger(next);
                  if (!next) {
                    setExpandedItems([]);
                    setExpandedHasMore(false);
                  }
                }}
                aria-expanded={showAllLedger}
                className="chip-lift pressable inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-[11px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)]/75 text-[13px] font-semibold text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
              >
                <span>{showAllLedger ? copy.showLess : copy.viewAll(allTimeCount)}</span>
                {showAllLedger ? (
                  <ChevronUp className="h-3.5 w-3.5" strokeWidth={2} />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5" strokeWidth={2} />
                )}
              </button>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
