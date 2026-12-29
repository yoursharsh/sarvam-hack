import { useEffect, useRef, useState } from "react";
import {
  AnimatePresence,
  motion,
  useMotionValue,
  useReducedMotion,
  useSpring,
} from "framer-motion";
import {
  AlertTriangle,
  ArrowUp,
  ArrowUpRight,
  Check,
  CheckCircle2,
  Clock,
  Eye,
  EyeOff,
  Headphones,
  Languages,
  Loader2,
  MessageSquareText,
  Pencil,
  Play,
  Receipt,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Sparkles,
  Square,
  Trash2,
  Upload,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { toast } from "sonner";
import {
  deleteExpenseById,
  formatClientError,
  retryTtsAudio,
  submitVoiceAskText,
  submitVoiceLog,
  updateExpenseById,
} from "../lib/api";
import { convertBlobToWav } from "../lib/audio";
import {
  claimAudioChannel,
  releaseAudioChannel,
  stopAllActiveAudio,
} from "../lib/audioPlayer";
import { fetchSampleVoiceClip } from "../lib/demoAssets";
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
import { maskCurrencyInText, maskMoney, type GullakFinish } from "../lib/preferences";
import type { ResolvedTheme } from "../lib/theme";
import type {
  DashboardData,
  Expense,
  LanguageCode,
  QaEvidence,
  VoiceAskResponse,
  VoiceCheckPurchaseResponse,
  VoiceClarifyResponse,
  VoiceCorrectExpenseResponse,
  VoiceLogExpenseResponse,
  VoiceLogResponse,
} from "../lib/types";
import { AnimatedINR } from "./AnimatedNumber";
import type { GullakReactionKind } from "./Gullak3DCanvas";
import { GullakShowcase } from "./GullakShowcase";
import { PipelineDisclosure } from "./PipelineDisclosure";
import { VoiceWaveCanvas } from "./VoiceWaveCanvas";

export type CommandStage = "idle" | "listening" | "processing" | "saved" | "speaking";

interface HeroStageProps {
  dashboard: DashboardData;
  language: LanguageCode;
  theme: ResolvedTheme;
  gullakFinish: GullakFinish;
  displayName: string;
  privacyMode: boolean;
  reducedAnimation: boolean;
  loading: boolean;
  dataRevision: number;
  resetKey?: number;
  externalGullakReaction?: { key: number; kind: GullakReactionKind };
  onLogged: (dashboard: DashboardData, kind: GullakReactionKind) => void;
  onUpdateBudget: (nextBudget: number) => Promise<void>;
  onOpenPersonalize: (trigger: HTMLButtonElement | null) => void;
  onTriggerSampleReceipt: () => void;
  onStageChange?: (stage: CommandStage) => void;
  onStreakLand?: () => void;
}

const CRITICALLY_DAMPED = { type: "spring" as const, bounce: 0, duration: 0.3 };
const PRESS_SPRING = { type: "spring" as const, stiffness: 520, damping: 32, mass: 0.7 };
const EASE_OUT_STRONG = [0.23, 1, 0.32, 1] as const;
const TRANSIENT_DISMISS_MS = 12000;
const MAX_RECORD_SEC = 28;
const MAX_AUDIO_BYTES = 10 * 1024 * 1024;
const ALLOWED_AUDIO_EXT_RE = /\.(wav|mp3|mpeg|webm|ogg|opus|m4a|mp4|aac|flac)$/i;

const PILL_BARS = [
  { rest: 0.4, idleDur: "2.35s", idleDelay: "0s", procDelay: "0ms" },
  { rest: 0.72, idleDur: "1.95s", idleDelay: "0.26s", procDelay: "90ms" },
  { rest: 0.96, idleDur: "2.55s", idleDelay: "0.10s", procDelay: "180ms" },
  { rest: 0.68, idleDur: "2.10s", idleDelay: "0.40s", procDelay: "270ms" },
  { rest: 0.42, idleDur: "2.45s", idleDelay: "0.18s", procDelay: "360ms" },
];

type SpokenReplyCard =
  | VoiceAskResponse
  | VoiceCorrectExpenseResponse
  | VoiceCheckPurchaseResponse
  | VoiceClarifyResponse;

function formatEvidenceSummary(
  evidence: QaEvidence | null | undefined,
  copy: (typeof UI_COPY)[LanguageCode]
): string | null {
  if (!evidence) return null;
  if (
    evidence.period === "compare_months" &&
    typeof evidence.comparison_count === "number"
  ) {
    return copy.evidenceCompare(evidence.count, evidence.comparison_count);
  }
  const parts: string[] = [];
  if (evidence.category) {
    parts.push(copy.categories[evidence.category] ?? evidence.category);
  }
  if (evidence.merchant) {
    parts.push(evidence.merchant);
  }
  const periodLabel =
    evidence.period === "specific_date" && evidence.specific_date
      ? evidence.specific_date
      : copy.periodLabels[evidence.period] ?? evidence.period;
  parts.push(periodLabel);
  return copy.evidenceExpenses(evidence.count, parts.join(" · "));
}

function base64ToBlobUrl(b64: string, mime = "audio/wav"): string {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const blob = new Blob([bytes], { type: mime });
  return URL.createObjectURL(blob);
}

export function HeroStage({
  dashboard,
  language,
  theme,
  gullakFinish,
  displayName,
  privacyMode,
  reducedAnimation,
  loading,
  dataRevision,
  resetKey = 0,
  externalGullakReaction,
  onLogged,
  onUpdateBudget,
  onOpenPersonalize,
  onTriggerSampleReceipt,
  onStageChange,
  onStreakLand,
}: HeroStageProps) {
  const [stage, setStage] = useState<CommandStage>("idle");
  const [commandText, setCommandText] = useState("");
  const [elapsedSec, setElapsedSec] = useState(0);
  const [speechLangMode, setSpeechLangMode] = useState<"auto" | "manual">("auto");
  const [askQuestionsOpen, setAskQuestionsOpen] = useState(false);

  const [transientLog, setTransientLog] = useState<VoiceLogExpenseResponse | null>(null);
  const [sampleClipUrl, setSampleClipUrl] = useState<string | null>(null);
  const [playingSampleClip, setPlayingSampleClip] = useState(false);
  const [answerCard, setAnswerCard] = useState<SpokenReplyCard | null>(null);
  const [answerRevision, setAnswerRevision] = useState<number>(dataRevision);
  const [undoingCorrection, setUndoingCorrection] = useState(false);
  const [showEnglishAnswer, setShowEnglishAnswer] = useState(false);
  const [revealPrivateAnswer, setRevealPrivateAnswer] = useState(false);
  const [autoplayBlocked, setAutoplayBlocked] = useState(false);
  const [retryingAudio, setRetryingAudio] = useState(false);
  const [saveFlyTrigger, setSaveFlyTrigger] = useState(0);
  const [localReaction, setLocalReaction] = useState<{
    key: number;
    kind: GullakReactionKind;
  }>({ key: 0, kind: "none" });
  const [liveAnnouncement, setLiveAnnouncement] = useState("");

  // Budget inline edit state
  const [editingBudget, setEditingBudget] = useState(false);
  const [draftBudget, setDraftBudget] = useState(String(dashboard.monthly_budget));
  const [savingBudget, setSavingBudget] = useState(false);
  const editBudgetBtnRef = useRef<HTMLButtonElement | null>(null);
  const commandInputRef = useRef<HTMLInputElement | null>(null);

  // Transient logged expense inline edit state
  const [isEditingExpense, setIsEditingExpense] = useState(false);
  const [editMerchant, setEditMerchant] = useState("");
  const [editAmount, setEditAmount] = useState("");
  const [editCategory, setEditCategory] = useState<string>("Other");
  const [editDate, setEditDate] = useState("");
  const [savingEdit, setSavingEdit] = useState(false);
  const [removing, setRemoving] = useState(false);

  const prefersReduced = Boolean(useReducedMotion()) || reducedAnimation;

  const audioLevelRef = useRef<number>(0);

  // Subtle magnetic pull ONLY on the voice trigger button
  const magXRaw = useMotionValue(0);
  const magYRaw = useMotionValue(0);
  const magX = useSpring(magXRaw, { stiffness: 320, damping: 24, mass: 0.5 });
  const magY = useSpring(magYRaw, { stiffness: 320, damping: 24, mass: 0.5 });

  const pillBarRefs = useRef<(HTMLSpanElement | null)[]>([]);

  // Mic refs
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<BlobPart[]>([]);
  const micRafRef = useRef<number | null>(null);
  const micCtxRef = useRef<AudioContext | null>(null);
  const timerRef = useRef<number | null>(null);
  const savedTimerRef = useRef<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const abortedRef = useRef(false);
  const autoStoppedRef = useRef(false);
  const inFlightRef = useRef(false);

  // Bulbul TTS & sample clip playback refs
  const playbackAudioRef = useRef<HTMLAudioElement | null>(null);
  const playbackUrlRef = useRef<string | null>(null);
  const playbackCtxRef = useRef<AudioContext | null>(null);
  const playbackRafRef = useRef<number | null>(null);
  const sampleAudioRef = useRef<HTMLAudioElement | null>(null);
  const sampleClipUrlRef = useRef<string | null>(null);

  const activeLang = LANGUAGES.find((l) => l.code === language) ?? LANGUAGES[0];
  const copy = UI_COPY[language] ?? UI_COPY["en-IN"];
  const rawExampleQuery = activeLang.samplePrompt
    .replace(/^[“”"']+|[“”"']+$/g, "")
    .trim();

  const transientExpense: Expense | null = transientLog?.expense ?? null;
  const activeTranscript = transientLog?.transcript ?? null;

  useEffect(() => {
    if (!editingBudget) {
      setDraftBudget(String(dashboard.monthly_budget));
    }
  }, [dashboard.monthly_budget, editingBudget]);

  useEffect(() => {
    onStageChange?.(stage);
  }, [stage, onStageChange]);

  useEffect(() => {
    return () => {
      cleanupRecording();
      stopPlayback(false);
      stopSampleClipPlayback(true);
      if (savedTimerRef.current) window.clearTimeout(savedTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (resetKey === 0) return;
    stopPlayback(true);
    stopSampleClipPlayback(true);
    setTransientLog(null);
    setAnswerCard(null);
    setCommandText("");
    setIsEditingExpense(false);
    setEditingBudget(false);
    setAskQuestionsOpen(false);
    setStage("idle");
  }, [resetKey]);

  useEffect(() => {
    stopPlayback(true);
    stopSampleClipPlayback(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [language]);

  useEffect(() => {
    setRevealPrivateAnswer(false);
    if (privacyMode) {
      setLiveAnnouncement("");
      if (stage === "speaking") {
        stopPlayback(true);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [privacyMode]);

  useEffect(() => {
    if (!transientLog || isEditingExpense) return;
    const id = window.setTimeout(() => {
      setTransientLog(null);
      stopSampleClipPlayback(true);
    }, TRANSIENT_DISMISS_MS);
    return () => window.clearTimeout(id);
  }, [transientLog, isEditingExpense]);

  // Canonical IST active-month metrics
  const daysRemaining = Math.max(1, dashboard.period?.days_remaining ?? 1);
  const dailySafeSpend = Math.round(dashboard.daily_safe_allowance);
  const resetDay = dashboard.period?.reset_day ?? 1;
  const resetMonthIdx = Math.max(0, Math.min(11, (dashboard.period?.reset_month ?? 1) - 1));
  const resetLabel = copy.resetsOn(resetDay, resetMonthIdx);
  const currentMonthIdx = Math.max(0, Math.min(11, (dashboard.period?.month ?? 1) - 1));
  const currentMonthFull = copy.monthsFull[currentMonthIdx] ?? "";
  const currentYear = dashboard.period?.year ?? new Date().getFullYear();
  const avgSpend = dashboard.avg_transaction_amount;
  const spentScale = Math.min(1, Math.max(0, dashboard.spent_percent / 100));

  const healthMeta = {
    on_track: {
      tone: "text-[var(--accent-sage)]",
      bar: "bg-[var(--accent-sage)]",
      label: copy.onTrack,
      Icon: CheckCircle2,
    },
    watch_pace: {
      tone: "text-[var(--accent-ochre-text)]",
      bar: "bg-[var(--accent-ochre)]",
      label: copy.watchPace,
      Icon: Clock,
    },
    low_headroom: {
      tone: "text-[var(--accent-terracotta-text)]",
      bar: "bg-[var(--accent-terracotta)]",
      label: copy.lowHeadroom,
      Icon: AlertTriangle,
    },
    exhausted: {
      tone: "text-[var(--accent-terracotta-text)]",
      bar: "bg-[var(--accent-terracotta)]",
      label: copy.budgetExhausted,
      Icon: ShieldAlert,
    },
    over_budget: {
      tone: "text-[var(--accent-terracotta-text)]",
      bar: "bg-[var(--accent-terracotta)]",
      label: copy.overBudget,
      Icon: ShieldAlert,
    },
  }[dashboard.budget_status ?? "on_track"];

  function drivePillBarsFromAnalyser(
    analyser: AnalyserNode,
    freqData: Uint8Array<ArrayBuffer>
  ) {
    analyser.getByteFrequencyData(freqData);
    const bandIndices = [2, 6, 12, 18, 26];
    let energySum = 0;
    for (let i = 0; i < PILL_BARS.length; i++) {
      const bin = Math.min(freqData.length - 1, bandIndices[i]);
      const energy = freqData[bin] / 255;
      energySum += energy;
      const bar = pillBarRefs.current[i];
      if (!bar) continue;
      const shapeBias = i === 2 ? 1.15 : i === 1 || i === 3 ? 1.0 : 0.85;
      const scale = Math.min(1.15, Math.max(0.24, 0.24 + energy * 0.96 * shapeBias));
      bar.style.transform = `scaleY(${scale.toFixed(3)})`;
    }
    audioLevelRef.current = Math.min(1, (energySum / PILL_BARS.length) * 1.45);
  }

  function clearInlinePillBarTransforms() {
    audioLevelRef.current = 0;
    pillBarRefs.current.forEach((bar) => {
      if (bar) bar.style.transform = "";
    });
  }

  async function handleSaveBudget(e: React.FormEvent) {
    e.preventDefault();
    const parsed = parseLocalizedNumber(draftBudget);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      toast.error(getLocalizedErrorMessage("INVALID_INPUT", language));
      return;
    }
    setSavingBudget(true);
    try {
      await onUpdateBudget(parsed);
      setEditingBudget(false);
      requestAnimationFrame(() => editBudgetBtnRef.current?.focus());
    } catch {
      // Preserve unsaved draft on failure
    } finally {
      setSavingBudget(false);
    }
  }

  function openInlineEditor(exp: Expense) {
    setEditMerchant(exp.merchant);
    setEditAmount(String(exp.amount));
    setEditCategory(exp.category);
    setEditDate(exp.date);
    setIsEditingExpense(true);
  }

  function triggerSavedFlash() {
    setStage("saved");
    if (savedTimerRef.current) window.clearTimeout(savedTimerRef.current);
    savedTimerRef.current = window.setTimeout(() => {
      setStage((prev) => (prev === "saved" ? "idle" : prev));
    }, 1450);
  }

  function cleanupRecording() {
    if (micRafRef.current) cancelAnimationFrame(micRafRef.current);
    micRafRef.current = null;
    if (timerRef.current) window.clearInterval(timerRef.current);
    timerRef.current = null;
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (micCtxRef.current) {
      micCtxRef.current.close().catch(() => {});
      micCtxRef.current = null;
    }
    clearInlinePillBarTransforms();
    setElapsedSec(0);
  }

  function stopPlayback(resetStage = true) {
    if (playbackRafRef.current) {
      cancelAnimationFrame(playbackRafRef.current);
      playbackRafRef.current = null;
    }
    if (playbackAudioRef.current) {
      playbackAudioRef.current.pause();
      playbackAudioRef.current = null;
    }
    if (playbackCtxRef.current) {
      playbackCtxRef.current.close().catch(() => {});
      playbackCtxRef.current = null;
    }
    if (playbackUrlRef.current) {
      URL.revokeObjectURL(playbackUrlRef.current);
      playbackUrlRef.current = null;
    }
    releaseAudioChannel("hero-qa");
    setAutoplayBlocked(false);
    clearInlinePillBarTransforms();
    if (resetStage) {
      setStage((prev) => (prev === "speaking" ? "idle" : prev));
    }
  }

  async function playAnswerAudio(audioBase64: string, mimeType = "audio/wav") {
    stopPlayback(false);
    claimAudioChannel("hero-qa", () => stopPlayback(true));

    const url = base64ToBlobUrl(audioBase64, mimeType);
    playbackUrlRef.current = url;

    const audio = new Audio(url);
    audio.crossOrigin = "anonymous";
    playbackAudioRef.current = audio;

    let analyser: AnalyserNode | null = null;
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext })
          .webkitAudioContext;
      const ctx = new AudioCtx();
      const source = ctx.createMediaElementSource(audio);
      analyser = ctx.createAnalyser();
      analyser.fftSize = 128;
      analyser.smoothingTimeConstant = 0.7;
      source.connect(analyser);
      analyser.connect(ctx.destination);
      playbackCtxRef.current = ctx;
    } catch {
      analyser = null;
    }

    const startAnalyserLoop = () => {
      if (!analyser || prefersReduced) return;
      const freqData = new Uint8Array(analyser.frequencyBinCount);
      const tick = () => {
        if (!analyser) return;
        drivePillBarsFromAnalyser(analyser, freqData);
        playbackRafRef.current = requestAnimationFrame(tick);
      };
      tick();
    };

    audio.onplay = () => {
      if (playbackCtxRef.current?.state === "suspended") {
        playbackCtxRef.current.resume().catch(() => {});
      }
      setAutoplayBlocked(false);
      setStage("speaking");
      startAnalyserLoop();
    };

    audio.onpause = () => {
      if (playbackRafRef.current) {
        cancelAnimationFrame(playbackRafRef.current);
        playbackRafRef.current = null;
      }
      clearInlinePillBarTransforms();
      setStage((prev) => (prev === "speaking" ? "idle" : prev));
    };

    audio.onended = () => {
      if (playbackRafRef.current) {
        cancelAnimationFrame(playbackRafRef.current);
        playbackRafRef.current = null;
      }
      releaseAudioChannel("hero-qa");
      clearInlinePillBarTransforms();
      setStage((prev) => (prev === "speaking" ? "idle" : prev));
    };

    try {
      await audio.play();
    } catch {
      setAutoplayBlocked(true);
      setStage("idle");
    }
  }

  async function handleManualAnswerPlay() {
    if (!answerCard?.audio_base64) return;
    if (playbackAudioRef.current) {
      claimAudioChannel("hero-qa", () => stopPlayback(true));
      if (playbackCtxRef.current?.state === "suspended") {
        playbackCtxRef.current.resume().catch(() => {});
      }
      try {
        await playbackAudioRef.current.play();
        setAutoplayBlocked(false);
        return;
      } catch {
        // Re-create audio below
      }
    }
    await playAnswerAudio(answerCard.audio_base64, answerCard.mime_type || "audio/wav");
  }

  async function handleRetryAnswerVoice() {
    if (!answerCard || retryingAudio) return;
    setRetryingAudio(true);
    const targetLang = (answerCard.language as LanguageCode) || language;
    try {
      const res = await retryTtsAudio(answerCard.answer_text, targetLang);
      setAnswerCard((prev) =>
        prev
          ? {
              ...prev,
              audio_base64: res.audio_base64,
              audio_available: true,
              audio_error_code: null,
              mime_type: res.mime_type,
              speaker: res.speaker,
            }
          : null
      );
      await playAnswerAudio(res.audio_base64, res.mime_type || "audio/wav");
    } catch (err) {
      toast.error(formatClientError(err, language));
    } finally {
      setRetryingAudio(false);
    }
  }

  async function handleUndoCorrection(card: VoiceCorrectExpenseResponse) {
    if (undoingCorrection) return;
    setUndoingCorrection(true);
    const toastId = toast.loading(copy.saving);
    try {
      const orig = card.original_expense;
      const res = await updateExpenseById(card.expense.id, {
        amount: orig.amount,
        merchant: orig.merchant,
        category: orig.category,
        date: orig.date,
        notes: orig.notes,
      });
      onLogged(res.dashboard, "restore");
      setAnswerCard(null);
      toast.success(
        privacyMode
          ? copy.entryRestored
          : `${copy.entryRestored}: ${orig.merchant} · ${formatINR(orig.amount)}`,
        {
          id: toastId,
        }
      );
    } catch (err) {
      toast.error(formatClientError(err, language), { id: toastId });
    } finally {
      setUndoingCorrection(false);
    }
  }

  async function handleVoiceResult(result: VoiceLogResponse, toastId: string | number) {
    if (result.intent === "LOG_EXPENSE") {
      setTransientLog(result);
      setIsEditingExpense(false);
      setSaveFlyTrigger((n) => n + 1);
      setLocalReaction((r) => ({ key: r.key + 1, kind: "expense" }));
      onLogged(result.dashboard, "expense");
      triggerSavedFlash();

      const localizedCat =
        copy.categories[result.expense.category] ?? result.expense.category;
      const savedMsg = privacyMode
        ? copy.privacyExpenseSaved
        : `${copy.savedStatus}: ${formatINR(result.expense.amount)} · ${result.expense.merchant}`;
      setLiveAnnouncement(savedMsg);
      toast.success(
        privacyMode
          ? copy.privacyExpenseSaved
          : `${formatINR(result.expense.amount)} · ${result.expense.merchant}`,
        {
          id: toastId,
          description: localizedCat,
        }
      );
      return;
    }

    setShowEnglishAnswer(false);
    setRevealPrivateAnswer(false);
    setAutoplayBlocked(false);
    setAnswerCard(result);
    setAnswerRevision(
      result.intent === "CORRECT_LAST_EXPENSE" ? dataRevision + 1 : dataRevision
    );

    if (result.intent === "CORRECT_LAST_EXPENSE") {
      const delta = result.expense.amount - result.original_expense.amount;
      const rKind: GullakReactionKind = delta < 0 ? "restore" : "expense";
      setLocalReaction((r) => ({ key: r.key + 1, kind: rKind }));
      onLogged(result.dashboard, rKind);
      triggerSavedFlash();
      if (transientLog && transientLog.expense.id === result.expense.id) {
        setTransientLog({ ...transientLog, expense: result.expense, dashboard: result.dashboard });
      }
    }

    const hasAudio = Boolean(result.audio_base64 && result.audio_available !== false);
    setLiveAnnouncement(privacyMode ? copy.privacyHiddenNote : result.answer_text);
    toast.success(
      privacyMode
        ? result.intent === "CORRECT_LAST_EXPENSE"
          ? copy.privacyExpenseUpdated
          : copy.privacyHiddenNote
        : result.intent === "CORRECT_LAST_EXPENSE"
        ? `${copy.expenseCorrectedTitle}: ${result.expense.merchant} · ${formatINR(result.expense.amount)}`
        : result.answer_text.slice(0, 72),
      {
        id: toastId,
        description: hasAudio ? activeLang.native : copy.textOnlyFallback,
      }
    );
    if (hasAudio && result.audio_base64 && !privacyMode) {
      await playAnswerAudio(result.audio_base64, result.mime_type || "audio/wav");
    } else {
      setStage("idle");
    }
  }

  function stopSampleClipPlayback(revokeUrl = false) {
    if (sampleAudioRef.current) {
      sampleAudioRef.current.pause();
      sampleAudioRef.current = null;
    }
    releaseAudioChannel("hero-sample-clip");
    setPlayingSampleClip(false);
    if (revokeUrl && sampleClipUrlRef.current) {
      URL.revokeObjectURL(sampleClipUrlRef.current);
      sampleClipUrlRef.current = null;
      setSampleClipUrl(null);
    }
  }

  function playSampleClipUrl(url: string) {
    stopSampleClipPlayback(false);
    claimAudioChannel("hero-sample-clip", () => stopSampleClipPlayback(false));
    const audio = new Audio(url);
    sampleAudioRef.current = audio;
    audio.onplay = () => setPlayingSampleClip(true);
    audio.onpause = () => {
      setPlayingSampleClip(false);
      releaseAudioChannel("hero-sample-clip");
    };
    audio.onended = () => {
      setPlayingSampleClip(false);
      releaseAudioChannel("hero-sample-clip");
    };
    audio.play().catch(() => {
      setPlayingSampleClip(false);
      releaseAudioChannel("hero-sample-clip");
    });
  }

  async function handleTrySampleVoice() {
    if (inFlightRef.current || stage === "processing" || stage === "listening") return;
    stopPlayback(false);
    stopSampleClipPlayback(true);

    try {
      const { blob, filename } = await fetchSampleVoiceClip();
      const clipUrl = URL.createObjectURL(blob);
      sampleClipUrlRef.current = clipUrl;
      setSampleClipUrl(clipUrl);
      playSampleClipUrl(clipUrl);
      await processAudioBlob(blob, filename, { keepSampleClip: true });
    } catch (err) {
      stopSampleClipPlayback(true);
      toast.error(formatClientError(err, language));
    }
  }

  async function processAudioBlob(
    rawBlob: Blob,
    originalName?: string,
    options?: { keepSampleClip?: boolean }
  ) {
    if (inFlightRef.current) return;
    if (rawBlob.size < 256) {
      toast.error(getLocalizedErrorMessage("AUDIO_EMPTY", language));
      setStage("idle");
      return;
    }
    if (rawBlob.size > MAX_AUDIO_BYTES) {
      toast.error(getLocalizedErrorMessage("AUDIO_TOO_LARGE", language));
      setStage("idle");
      return;
    }

    inFlightRef.current = true;
    stopPlayback(false);
    if (!options?.keepSampleClip) {
      stopSampleClipPlayback(true);
    }
    const toastId = toast.loading(copy.processingStatus, {
      description: activeLang.native,
    });

    setStage("processing");
    setLiveAnnouncement(copy.processingStatus);

    try {
      const converted =
        rawBlob.type === "audio/wav"
          ? { blob: rawBlob, filename: originalName || "voice-log.wav", converted: true }
          : await convertBlobToWav(rawBlob);
      const uploadName = converted.converted
        ? converted.filename
        : originalName || converted.filename;
      const speechLang = speechLangMode === "auto" ? "auto" : language;
      const result = await submitVoiceLog(converted.blob, language, uploadName, speechLang);
      await handleVoiceResult(result, toastId);
    } catch (err) {
      setStage("idle");
      const safeMsg = formatClientError(err, language);
      setLiveAnnouncement(safeMsg);
      toast.error(safeMsg, { id: toastId });
    } finally {
      inFlightRef.current = false;
    }
  }

  async function submitTextCommand(queryText: string, displayLabel?: string) {
    const cleaned = queryText.trim();
    if (!cleaned || inFlightRef.current || stage === "processing" || stage === "listening") return;
    inFlightRef.current = true;
    stopPlayback(false);
    stopSampleClipPlayback(true);
    setStage("processing");
    setLiveAnnouncement(copy.processingStatus);

    const toastId = toast.loading(copy.processingStatus, {
      description: privacyMode ? activeLang.native : (displayLabel ?? cleaned),
    });

    try {
      const result = await submitVoiceAskText(cleaned, language);
      setCommandText("");
      await handleVoiceResult(result, toastId);
    } catch (err) {
      setStage("idle");
      const safeMsg = formatClientError(err, language);
      setLiveAnnouncement(safeMsg);
      toast.error(safeMsg, { id: toastId });
    } finally {
      inFlightRef.current = false;
    }
  }

  function handleCommandFormSubmit(e: React.FormEvent) {
    e.preventDefault();
    submitTextCommand(commandText);
  }

  async function startRecording() {
    if (inFlightRef.current) return;
    stopAllActiveAudio();
    stopPlayback(false);
    abortedRef.current = false;
    autoStoppedRef.current = false;

    if (
      typeof navigator === "undefined" ||
      !navigator.mediaDevices?.getUserMedia ||
      typeof MediaRecorder === "undefined"
    ) {
      toast.error(getLocalizedErrorMessage("MIC_UNSUPPORTED", language));
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;

      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext })
          .webkitAudioContext;
      if (AudioCtx) {
        const audioCtx = new AudioCtx();
        micCtxRef.current = audioCtx;
        const source = audioCtx.createMediaStreamSource(stream);
        const analyser = audioCtx.createAnalyser();
        analyser.fftSize = 128;
        analyser.smoothingTimeConstant = 0.68;
        source.connect(analyser);
        const freqData = new Uint8Array(analyser.frequencyBinCount);
        const tick = () => {
          if (!prefersReduced) {
            drivePillBarsFromAnalyser(analyser, freqData);
          }
          micRafRef.current = requestAnimationFrame(tick);
        };
        tick();
      }

      chunksRef.current = [];
      const preferredMime = MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
        ? "audio/webm;codecs=opus"
        : MediaRecorder.isTypeSupported("audio/webm")
        ? "audio/webm"
        : MediaRecorder.isTypeSupported("audio/mp4")
        ? "audio/mp4"
        : "";

      const recorder = preferredMime
        ? new MediaRecorder(stream, { mimeType: preferredMime })
        : new MediaRecorder(stream);
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunksRef.current.push(ev.data);
      };

      recorder.onerror = () => {
        cleanupRecording();
        setStage("idle");
        toast.error(getLocalizedErrorMessage("MIC_UNSUPPORTED", language));
      };

      recorder.onstop = async () => {
        const wasAborted = abortedRef.current;
        const blob = new Blob(chunksRef.current, {
          type: recorder.mimeType || preferredMime || "audio/webm",
        });
        cleanupRecording();
        if (wasAborted) {
          setStage("idle");
          return;
        }
        if (blob.size < 256) {
          toast.error(getLocalizedErrorMessage("AUDIO_EMPTY", language));
          setStage("idle");
          return;
        }
        await processAudioBlob(blob);
      };

      recorder.start();
      setStage("listening");
      setElapsedSec(0);
      timerRef.current = window.setInterval(() => {
        setElapsedSec((prev) => {
          const next = prev + 1;
          if (next >= MAX_RECORD_SEC && !autoStoppedRef.current) {
            autoStoppedRef.current = true;
            toast.info(copy.recordingLimitReached, { id: "voice-limit-reached" });
            if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
              mediaRecorderRef.current.stop();
            }
            return MAX_RECORD_SEC;
          }
          return next;
        });
      }, 1000);
    } catch (err) {
      cleanupRecording();
      const isDenied =
        err instanceof DOMException &&
        (err.name === "NotAllowedError" ||
          err.name === "PermissionDeniedError" ||
          err.name === "SecurityError");
      toast.error(
        getLocalizedErrorMessage(isDenied ? "MIC_DENIED" : "MIC_UNSUPPORTED", language)
      );
    }
  }

  function stopRecording() {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
      mediaRecorderRef.current.stop();
    }
  }

  function cancelRecording() {
    abortedRef.current = true;
    stopRecording();
  }

  function handleTriggerClick() {
    if (stage === "speaking") {
      stopPlayback(true);
      return;
    }
    if (stage === "idle" || stage === "saved") {
      startRecording();
    } else if (stage === "listening") {
      stopRecording();
    }
  }

  function handleMagneticMove(e: React.PointerEvent<HTMLButtonElement>) {
    if (prefersReduced || e.pointerType !== "mouse" || stage !== "idle") return;
    const rect = e.currentTarget.getBoundingClientRect();
    const dx = e.clientX - (rect.left + rect.width / 2);
    const dy = e.clientY - (rect.top + rect.height / 2);
    magXRaw.set(Math.max(-4, Math.min(4, dx * 0.2)));
    magYRaw.set(Math.max(-4, Math.min(4, dy * 0.2)));
  }

  function handleMagneticLeave() {
    magXRaw.set(0);
    magYRaw.set(0);
  }

  async function handleFileUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (file.size === 0) {
      toast.error(getLocalizedErrorMessage("AUDIO_EMPTY", language));
      return;
    }
    if (file.size > MAX_AUDIO_BYTES) {
      toast.error(getLocalizedErrorMessage("AUDIO_TOO_LARGE", language));
      return;
    }
    const validAudio =
      file.type.startsWith("audio/") ||
      file.type === "video/webm" ||
      ALLOWED_AUDIO_EXT_RE.test(file.name);
    if (!validAudio) {
      toast.error(getLocalizedErrorMessage("AUDIO_UNSUPPORTED_FORMAT", language));
      return;
    }
    await processAudioBlob(file, file.name);
  }

  const parsedEditAmount = parseLocalizedNumber(editAmount);
  const hasExpenseChanges =
    transientExpense !== null &&
    (editMerchant.trim() !== transientExpense.merchant ||
      (Number.isFinite(parsedEditAmount) && parsedEditAmount !== transientExpense.amount) ||
      editCategory !== transientExpense.category ||
      editDate !== transientExpense.date);

  async function handleSaveExpenseEdit(e: React.FormEvent) {
    e.preventDefault();
    if (!transientExpense) return;
    const numericAmount = parseLocalizedNumber(editAmount);
    if (!editMerchant.trim() || !Number.isFinite(numericAmount) || numericAmount <= 0) {
      toast.error(getLocalizedErrorMessage("INVALID_INPUT", language));
      return;
    }

    setSavingEdit(true);
    const toastId = toast.loading(copy.saving);
    try {
      const updated = await updateExpenseById(transientExpense.id, {
        merchant: editMerchant.trim(),
        amount: numericAmount,
        category: editCategory,
        date: editDate || transientExpense.date,
      });
      setTransientLog((prev) =>
        prev
          ? {
              ...prev,
              expense: updated.expense,
              dashboard: updated.dashboard,
            }
          : null
      );
      setIsEditingExpense(false);
      onLogged(
        updated.dashboard,
        updated.expense.amount < transientExpense.amount ? "restore" : "expense"
      );
      triggerSavedFlash();
      toast.success(
        privacyMode
          ? copy.privacyExpenseUpdated
          : `${formatINR(updated.expense.amount)} · ${updated.expense.merchant}`,
        { id: toastId }
      );
    } catch (err) {
      toast.error(formatClientError(err, language), { id: toastId });
    } finally {
      setSavingEdit(false);
    }
  }

  async function handleRemoveTransient() {
    if (!transientExpense) return;
    setRemoving(true);
    const toastId = toast.loading(copy.remove);
    try {
      const updatedDashboard = await deleteExpenseById(transientExpense.id);
      setTransientLog(null);
      setIsEditingExpense(false);
      setLocalReaction((r) => ({ key: r.key + 1, kind: "restore" }));
      onLogged(updatedDashboard, "restore");
      setStage("idle");
      toast.success(
        privacyMode ? copy.privacyExpenseUpdated : `${transientExpense.merchant}`,
        { id: toastId }
      );
    } catch (err) {
      toast.error(formatClientError(err, language), { id: toastId });
    } finally {
      setRemoving(false);
    }
  }

  const isBusy = stage === "processing";
  const isListening = stage === "listening";
  const isSaved = stage === "saved";
  const isSpeaking = stage === "speaking";
  const hasTypedText = commandText.trim().length > 0;
  const formattedTime = `00:${String(elapsedSec).padStart(2, "0")}`;
  const secondsLeft = Math.max(0, MAX_RECORD_SEC - elapsedSec);
  const formattedBalanceLen = formatINR(dashboard.remaining_budget).length;
  const balanceSizeClass =
    formattedBalanceLen >= 13
      ? "text-[clamp(1.95rem,7.8vw,3.2rem)]"
      : formattedBalanceLen >= 10
      ? "text-[clamp(2.3rem,9.2vw,3.9rem)]"
      : "text-[clamp(2.75rem,11vw,4.55rem)]";
  const balanceToneClass =
    dashboard.remaining_budget < 0 && !privacyMode
      ? "text-[var(--accent-terracotta-text)]"
      : "text-[var(--text-primary)]";

  const pillSurfaceClass = isListening
    ? "bg-[var(--accent-sage)] text-[#FAF7F2]"
    : isSpeaking
    ? "bg-[var(--accent-ochre)] text-[#1A1816]"
    : isBusy
    ? "bg-[var(--accent-slate)] text-[#FAF7F2]"
    : isSaved
    ? "bg-[var(--accent-sage)] text-[#FAF7F2]"
    : "bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)] hover:bg-[var(--btn-primary-bg-hover)]";

  const combinedReactionKey =
    localReaction.key + (externalGullakReaction?.key ?? 0);
  const combinedReactionKind: GullakReactionKind =
    (externalGullakReaction?.key ?? 0) > localReaction.key
      ? externalGullakReaction?.kind ?? "none"
      : localReaction.kind;

  return (
    <section
      id="overview"
      aria-label={copy.remainingBudgetHeading}
      className="relative pt-3.5 pb-1 sm:pt-7 sm:pb-2"
    >
      {/* Persistent polite screen-reader live region */}
      <div role="status" aria-live="polite" aria-atomic="true" className="sr-only">
        {liveAnnouncement}
      </div>

      {/* Faint Acoustic Background Waves (Active during voice / save comet only) */}
      <VoiceWaveCanvas
        stage={stage}
        theme={theme}
        audioLevelRef={audioLevelRef}
        saveFlyTrigger={saveFlyTrigger}
        reducedMotion={reducedAnimation}
        onStreakLand={onStreakLand}
      />

      {/* Signature 3-Object Hero Grid — Natural DOM Order matches Mobile & Desktop */}
      <div className="relative z-10 grid grid-cols-1 items-stretch gap-5 lg:grid-cols-12 lg:gap-8">
        {/* LEFT (7 cols): Object 1 (Available Money) + Object 3 (Voice-First Command Interface) */}
        <motion.div
          initial={prefersReduced ? { opacity: 0 } : { opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.34, delay: 0, ease: EASE_OUT_STRONG }}
          className="flex flex-col justify-between gap-5 sm:gap-6 lg:col-span-7 lg:gap-7"
        >
          {/* OBJECT 1 — Dominant Available Money Financial Overview */}
          <div className={`transition-opacity duration-250 ${isListening ? "opacity-55" : "opacity-100"}`}>
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                <h1 className="text-[15px] font-medium tracking-[-0.01em] text-[var(--text-secondary)]">
                  {displayName.trim()
                    ? `${copy.greetingWithName(displayName.trim())} · ${copy.remainingBudgetHeading}`
                    : copy.remainingBudgetHeading}
                </h1>
                <span className="text-[var(--border-strong)]" aria-hidden="true">
                  ·
                </span>
                <span
                  className={`inline-flex items-center gap-1.5 text-[13px] font-semibold ${healthMeta.tone}`}
                >
                  <healthMeta.Icon className="h-3.5 w-3.5 shrink-0" strokeWidth={2.2} aria-hidden="true" />
                  <span>{healthMeta.label}</span>
                </span>
              </div>

              <span className="tabular-nums-strict text-[13px] font-medium text-[var(--text-tertiary)]">
                {currentMonthFull} {currentYear}
              </span>
            </div>

            <div className="mt-1.5 min-h-[54px] min-w-0 sm:mt-2 sm:min-h-[78px]">
              {loading ? (
                <div className="h-14 w-full max-w-[240px] rounded-2xl bg-[var(--bg-subtle)] motion-safe:animate-pulse sm:h-16" />
              ) : (
                <AnimatedINR
                  value={dashboard.remaining_budget}
                  masked={privacyMode}
                  className={`font-editorial block break-words font-medium leading-[1.03] tracking-[-0.032em] ${balanceSizeClass} ${balanceToneClass}`}
                />
              )}
            </div>

            {/* Actionable Safe Daily Pace */}
            <p className="tabular-nums-strict mt-1.5 text-[14.5px] leading-[1.55] text-[var(--text-secondary)] sm:mt-2 sm:text-[15px]">
              {loading ? (
                <span className="inline-block h-4 w-full max-w-[230px] rounded bg-[var(--bg-subtle)] motion-safe:animate-pulse" />
              ) : dashboard.remaining_budget > 0 ? (
                daysRemaining === 1 ? (
                  copy.dailyAllowanceToday(maskMoney(formatINR(dailySafeSpend), privacyMode))
                ) : (
                  copy.dailyAllowance(
                    maskMoney(formatINR(dailySafeSpend), privacyMode),
                    daysRemaining
                  )
                )
              ) : dashboard.budget_status === "exhausted" ? (
                <span className="font-medium text-[var(--accent-terracotta-text)]">
                  {copy.budgetExhaustedPace}
                </span>
              ) : (
                <span className="font-medium text-[var(--accent-terracotta-text)]">
                  {copy.overBudgetBy(
                    maskMoney(formatINR(Math.abs(dashboard.remaining_budget)), privacyMode)
                  )}
                </span>
              )}
            </p>

            {/* Clean Budget Progress Bar */}
            <div className="mt-3 sm:mt-4">
              <div className="flex items-center justify-between text-[13px] text-[var(--text-tertiary)]">
                <span className="tabular-nums-strict">
                  {copy.totalSpent}:{" "}
                  <span className="font-semibold text-[var(--text-primary)]">
                    {maskMoney(formatINR(dashboard.total_spent), privacyMode)}
                  </span>
                </span>
                <span className="tabular-nums-strict font-mono text-[13px] font-medium text-[var(--text-secondary)]">
                  {copy.usedSuffix(dashboard.spent_percent)}
                </span>
              </div>
              <div className="mt-2 h-[5px] w-full overflow-hidden rounded-full bg-[var(--bg-subtle)]">
                <motion.div
                  initial={false}
                  animate={{ scaleX: spentScale }}
                  transition={{ duration: 0.45, ease: EASE_OUT_STRONG }}
                  style={{ transformOrigin: "left" }}
                  className={`h-full w-full rounded-full ${healthMeta.bar}`}
                />
              </div>
            </div>

            {/* Compact Supporting Metrics + Inline Budget Edit */}
            <div className="mt-3.5 flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-[var(--border-hairline)] pt-3 text-[13.5px]">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[13px] text-[var(--text-tertiary)]">
                  {copy.monthlyBudget}:
                </span>
                {editingBudget ? (
                  <form
                    onSubmit={handleSaveBudget}
                    onKeyDown={(e) => {
                      if (e.key === "Escape") {
                        setEditingBudget(false);
                        requestAnimationFrame(() => editBudgetBtnRef.current?.focus());
                      }
                    }}
                    className="inline-flex items-center gap-1.5"
                  >
                    <label htmlFor="hero-budget-input" className="sr-only">
                      {copy.monthlyBudget}
                    </label>
                    <div className="relative">
                      <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 font-mono text-[13px] text-[var(--text-tertiary)]">
                        ₹
                      </span>
                      <input
                        id="hero-budget-input"
                        type="text"
                        inputMode="decimal"
                        value={draftBudget}
                        onChange={(e) => setDraftBudget(e.target.value)}
                        className="tabular-nums-strict h-8 w-28 rounded-[9px] border border-[var(--border-input)] bg-[var(--bg-surface)] pl-6 pr-2.5 font-mono text-base text-[var(--text-primary)] outline-none focus-visible:border-[var(--accent-brand)] sm:text-[13.5px]"
                        autoFocus
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={savingBudget}
                      aria-label={copy.save}
                      className="pressable flex h-8 w-8 items-center justify-center rounded-[9px] bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)] disabled:opacity-50"
                    >
                      <Check className="h-3.5 w-3.5" strokeWidth={2.3} />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setEditingBudget(false);
                        requestAnimationFrame(() => editBudgetBtnRef.current?.focus());
                      }}
                      aria-label={copy.cancel}
                      className="pressable flex h-8 w-8 items-center justify-center rounded-[9px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                    >
                      <X className="h-3.5 w-3.5" strokeWidth={2} />
                    </button>
                  </form>
                ) : (
                  <>
                    <AnimatedINR
                      value={dashboard.monthly_budget}
                      masked={privacyMode}
                      className="font-mono text-[14px] font-semibold text-[var(--text-primary)]"
                    />
                    <button
                      ref={editBudgetBtnRef}
                      type="button"
                      onClick={() => setEditingBudget(true)}
                      aria-label={copy.editBudget}
                      className="pressable inline-flex min-h-[28px] items-center gap-1 rounded-[7px] px-1.5 text-[13px] font-medium text-[var(--accent-brand-text)] hover:bg-[var(--bg-subtle)] hover:underline hover:underline-offset-4"
                    >
                      <Pencil className="h-3 w-3" strokeWidth={1.9} aria-hidden="true" />
                      <span>{copy.editBudget}</span>
                    </button>
                  </>
                )}
              </div>

              <span className="hidden h-3.5 w-px bg-[var(--border-hairline)] sm:inline-block" aria-hidden="true" />

              <div className="tabular-nums-strict flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[13px] text-[var(--text-tertiary)]">
                <span>
                  {copy.loggedEntries}:{" "}
                  <strong className="font-mono font-semibold text-[var(--text-primary)]">
                    {dashboard.transaction_count}
                  </strong>
                </span>
                <span aria-hidden="true">·</span>
                <span>{copy.avgPerTxn(maskMoney(formatINR(Math.round(avgSpend)), privacyMode))}</span>
                <span aria-hidden="true">·</span>
                <span>{resetLabel}</span>
              </div>
            </div>
          </div>

          {/* OBJECT 3 — Native Voice-First Command Interface + Intentional 3-Action Demo Rail */}
          <div className="flex flex-col">
            <div className="mb-2 flex min-h-[26px] flex-wrap items-center justify-between gap-2">
              <p className="text-[14px] font-medium text-[var(--text-secondary)]">
                {copy.voiceSubtitle}
              </p>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={isListening || isBusy}
                  onClick={() =>
                    setSpeechLangMode((m) => (m === "auto" ? "manual" : "auto"))
                  }
                  aria-pressed={speechLangMode === "auto"}
                  className="pressable inline-flex min-h-[28px] items-center gap-1.5 rounded-[8px] px-2 py-0.5 text-[12.5px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)] disabled:opacity-45"
                >
                  <Languages className="h-3.5 w-3.5 shrink-0 text-[var(--accent-brand)]" strokeWidth={2} />
                  <span>
                    {speechLangMode === "auto"
                      ? copy.speechAutoDetect
                      : copy.speechLockedTo(activeLang.native)}
                  </span>
                </button>
                <div role="status" aria-live="polite" className="flex items-center">
                  <AnimatePresence>
                    {stage !== "idle" && (
                      <motion.span
                        key={stage}
                        initial={{ opacity: 0, scale: 0.94 }}
                        animate={{ opacity: 1, scale: 1 }}
                        exit={{ opacity: 0, scale: 0.94 }}
                        transition={{ duration: 0.16 }}
                        className="inline-flex items-center gap-1.5 text-[12.5px] font-semibold text-[var(--text-secondary)]"
                      >
                        <span
                          className={`h-2 w-2 rounded-full ${
                            isSpeaking
                              ? "bg-[var(--accent-ochre)] animate-pulse"
                              : isListening
                              ? "bg-[var(--accent-sage)] animate-pulse"
                              : isBusy
                              ? "bg-[var(--accent-slate)] animate-pulse"
                              : "bg-[var(--accent-sage)]"
                          }`}
                        />
                        {isListening
                          ? copy.listeningStatus
                          : isBusy
                          ? copy.processingStatus
                          : isSpeaking
                          ? copy.speakingStatus
                          : copy.savedStatus}
                      </motion.span>
                    )}
                  </AnimatePresence>
                </div>
              </div>
            </div>

            {/* Calm-at-Rest Precision Command Bar */}
            <div id="hero-command-bar" className="command-perimeter-shell" data-stage={stage}>
              <form
                onSubmit={handleCommandFormSubmit}
                className="relative z-10 flex min-h-[62px] items-center gap-2 rounded-full bg-[var(--bg-surface)] py-2 pr-2 pl-5 sm:min-h-[66px] sm:pl-6"
              >
                <div className="min-w-0 flex-1">
                  {isListening ? (
                    <div className="flex items-center justify-between gap-2 pr-1">
                      <div className="flex min-w-0 items-center gap-2">
                        <span className="h-2 w-2 shrink-0 rounded-full bg-[var(--accent-sage)] animate-pulse" />
                        <span className="truncate text-[14px] font-semibold text-[var(--accent-sage)]">
                          {copy.listeningStatus}
                        </span>
                        <span className="tabular-nums-strict shrink-0 font-mono text-[12.5px] font-medium text-[var(--text-secondary)]">
                          {formattedTime}
                        </span>
                        <span
                          className={`tabular-nums-strict shrink-0 font-mono text-[11.5px] ${
                            secondsLeft <= 5
                              ? "font-semibold text-[var(--accent-terracotta-text)]"
                              : "text-[var(--text-tertiary)]"
                          }`}
                        >
                          · {copy.recordingCountdown(secondsLeft)}
                        </span>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <button
                          type="button"
                          onClick={cancelRecording}
                          aria-label={copy.cancel}
                          className="pressable inline-flex h-8 items-center gap-1 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 text-[12px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                        >
                          <X className="h-3.5 w-3.5" strokeWidth={2} />
                          <span className="hidden sm:inline">{copy.cancel}</span>
                        </button>
                        <button
                          type="button"
                          onClick={stopRecording}
                          aria-label={copy.stopLabel}
                          className="pressable inline-flex h-8 items-center gap-1.5 rounded-full border border-[var(--accent-sage-border)] bg-[var(--accent-sage-soft)] px-3 text-[12px] font-semibold text-[var(--accent-sage)]"
                        >
                          <Square className="h-2.5 w-2.5 fill-current" />
                          <span>{copy.stop}</span>
                        </button>
                      </div>
                    </div>
                  ) : isSpeaking ? (
                    <div className="flex items-center justify-between gap-2 pr-1">
                      <div className="flex min-w-0 items-center gap-2.5">
                        <Volume2
                          className="h-4 w-4 shrink-0 text-[var(--accent-ochre)]"
                          strokeWidth={2}
                        />
                        <span className="truncate text-[14px] font-medium text-[var(--accent-ochre-text)]">
                          {copy.speakingStatus}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => stopPlayback(true)}
                        aria-label={copy.stop}
                        className="pressable inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border border-[var(--accent-ochre-border)] bg-[var(--accent-ochre-soft)] px-3 text-[12px] font-semibold text-[var(--accent-ochre-text)]"
                      >
                        <Square className="h-2.5 w-2.5 fill-current" />
                        <span>{copy.stop}</span>
                      </button>
                    </div>
                  ) : isBusy ? (
                    <div className="flex items-center gap-2.5 text-[14px] font-medium text-[var(--text-secondary)]">
                      <span className="h-2 w-2 shrink-0 rounded-full bg-[var(--accent-slate)] animate-pulse" />
                      <span className="truncate">{copy.processingStatus}</span>
                    </div>
                  ) : (
                    <>
                      <label htmlFor="command-bar-input" className="sr-only">
                        {copy.commandPlaceholder}
                      </label>
                      <input
                        ref={commandInputRef}
                        id="command-bar-input"
                        type="text"
                        value={commandText}
                        onChange={(e) => setCommandText(e.target.value)}
                        placeholder={copy.commandPlaceholder}
                        className="command-bar-input w-full bg-transparent text-base text-[var(--text-primary)] placeholder:text-[var(--text-tertiary)] outline-none ring-0 focus:outline-none focus:ring-0 sm:text-[15px]"
                      />
                    </>
                  )}
                </div>

                {/* Spring-Morphed Send (↑) Button when text is entered */}
                <AnimatePresence>
                  {hasTypedText && stage === "idle" && (
                    <motion.button
                      key="command-send"
                      type="submit"
                      aria-label={copy.send}
                      initial={{ opacity: 0, scale: 0.85, width: 0 }}
                      animate={{ opacity: 1, scale: 1, width: 40 }}
                      exit={{ opacity: 0, scale: 0.85, width: 0 }}
                      transition={{ type: "spring", bounce: 0, duration: 0.2 }}
                      className="pressable flex h-[40px] shrink-0 items-center justify-center overflow-hidden rounded-full bg-[var(--accent-brand)] text-[var(--accent-brand-fg)] hover:opacity-92"
                    >
                      <ArrowUp className="h-4 w-4" strokeWidth={2.4} />
                    </motion.button>
                  )}
                </AnimatePresence>

                {/* Signature Living Waveform Pill Trigger */}
                <motion.button
                  type="button"
                  disabled={isBusy}
                  onClick={handleTriggerClick}
                  onPointerMove={handleMagneticMove}
                  onPointerLeave={handleMagneticLeave}
                  style={{ x: magX, y: magY }}
                  whileTap={!isBusy ? { scale: 0.95 } : undefined}
                  transition={PRESS_SPRING}
                  aria-label={
                    isSpeaking
                      ? copy.stop
                      : isListening
                      ? copy.stopLabel
                      : copy.speakLabel
                  }
                  title={
                    isSpeaking
                      ? copy.stop
                      : isListening
                      ? copy.stopLabel
                      : copy.speakLabel
                  }
                  className={`wave-pill-trigger relative z-10 flex h-[44px] shrink-0 cursor-pointer items-center justify-center rounded-full transition-[width,background-color,color] duration-200 disabled:cursor-wait ${
                    isListening || isSpeaking ? "w-[64px]" : "w-[54px]"
                  } ${pillSurfaceClass}`}
                >
                  {isSaved ? (
                    <motion.span
                      key="pill-saved-check"
                      initial={{ scale: 0.75, opacity: 0 }}
                      animate={{ scale: 1, opacity: 1 }}
                      transition={{ type: "spring", bounce: 0, duration: 0.25 }}
                      className="flex items-center justify-center"
                    >
                      <Check className="h-4.5 w-4.5" strokeWidth={2.4} />
                    </motion.span>
                  ) : (
                    <span
                      className={`flex items-center justify-center gap-[3.5px] ${
                        isListening || isSpeaking ? "h-[22px]" : "h-[18px]"
                      }`}
                      aria-hidden="true"
                    >
                      {PILL_BARS.map((bar, idx) => {
                        const modeClass = isBusy
                          ? "wave-pill-bar-processing"
                          : stage === "idle"
                          ? "wave-pill-bar-idle"
                          : "";
                        return (
                          <span
                            key={idx}
                            ref={(el) => {
                              pillBarRefs.current[idx] = el;
                            }}
                            style={
                              stage === "idle"
                                ? {
                                    animationDuration: bar.idleDur,
                                    animationDelay: bar.idleDelay,
                                    transform: `scaleY(${bar.rest})`,
                                  }
                                : isBusy
                                ? { animationDelay: bar.procDelay }
                                : { transform: `scaleY(${bar.rest})` }
                            }
                            className={`wave-pill-bar h-full w-[3px] rounded-full bg-current ${modeClass}`}
                          />
                        );
                      })}
                    </span>
                  )}
                </motion.button>
              </form>
            </div>

            {/* Interactive Localized Expense Example */}
            <div className="mt-2 flex min-h-[28px] items-center px-1 sm:mt-2.5">
              <AnimatePresence mode="wait" initial={false}>
                <motion.button
                  key={language}
                  type="button"
                  disabled={isBusy || isListening}
                  onClick={() => submitTextCommand(rawExampleQuery, activeLang.samplePrompt)}
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.14 }}
                  className="group pressable inline-flex max-w-full flex-wrap items-center gap-x-2 gap-y-1 rounded-[8px] py-0.5 text-left text-[13px] leading-[1.45] text-[var(--text-tertiary)] transition-colors hover:text-[var(--text-primary)] disabled:cursor-not-allowed disabled:opacity-45"
                >
                  <span>{copy.examplePrefix}</span>
                  <span className="font-medium text-[var(--text-secondary)] underline decoration-[var(--border-strong)] decoration-dotted underline-offset-4 group-hover:text-[var(--text-primary)] group-hover:decoration-[var(--accent-brand)]">
                    {activeLang.samplePrompt}
                  </span>
                  <span className="inline-flex items-center gap-0.5 font-semibold text-[var(--accent-brand-text)]">
                    <span>{copy.tryExampleAction}</span>
                    <ArrowUpRight className="h-3.5 w-3.5" strokeWidth={2.2} aria-hidden="true" />
                  </span>
                </motion.button>
              </AnimatePresence>
            </div>

            {/* Intentional 3-Action Demo Rail + Secondary Upload Audio (2x2 Mobile Grid -> Flex Row Desktop) */}
            <div className="mt-2.5 grid grid-cols-2 gap-2 sm:mt-3 sm:flex sm:flex-wrap sm:items-center">
              <input
                ref={fileInputRef}
                type="file"
                accept="audio/*"
                onChange={handleFileUpload}
                className="hidden"
              />

              {/* 1. Try Sample Voice */}
              <button
                type="button"
                disabled={isBusy || isListening}
                onClick={handleTrySampleVoice}
                className="chip-lift pressable inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-[11px] border border-[var(--accent-brand-border)] bg-[var(--accent-brand-soft)] px-3 py-1.5 text-[13px] font-semibold text-[var(--accent-brand-text)] hover:border-[var(--accent-brand)] disabled:opacity-45 sm:min-h-[38px] sm:justify-start sm:px-3.5"
              >
                <Headphones className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden="true" />
                <span className="truncate">{copy.trySampleVoice}</span>
              </button>

              {/* 2. Scan Sample Receipt */}
              <button
                type="button"
                disabled={isBusy || isListening}
                onClick={onTriggerSampleReceipt}
                className="chip-lift pressable inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-[11px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-1.5 text-[13px] font-medium text-[var(--text-primary)] hover:border-[var(--border-strong)] disabled:opacity-45 sm:min-h-[38px] sm:justify-start sm:px-3.5"
              >
                <Receipt className="h-3.5 w-3.5 shrink-0 text-[var(--accent-brand)]" strokeWidth={1.9} aria-hidden="true" />
                <span className="truncate">{copy.scanSampleReceiptShortcut}</span>
              </button>

              {/* 3. Ask a Financial Question (Expands 3 localized questions cleanly) */}
              <button
                type="button"
                disabled={isBusy || isListening}
                aria-expanded={askQuestionsOpen}
                onClick={() => setAskQuestionsOpen((v) => !v)}
                className={`chip-lift pressable inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-[11px] border px-3 py-1.5 text-[13px] font-medium transition-colors disabled:opacity-45 sm:min-h-[38px] sm:justify-start sm:px-3.5 ${
                  askQuestionsOpen
                    ? "border-[var(--accent-ochre-border)] bg-[var(--accent-ochre-soft)] text-[var(--accent-ochre-text)]"
                    : "border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:border-[var(--border-strong)]"
                }`}
              >
                <MessageSquareText className="h-3.5 w-3.5 shrink-0 text-[var(--accent-ochre)]" strokeWidth={1.9} aria-hidden="true" />
                <span className="truncate">{copy.askQuestionTrigger}</span>
              </button>

              {/* Secondary Audio File Upload (Borderless text-action styling — distinct from primary buttons) */}
              <button
                type="button"
                disabled={isBusy || isListening}
                onClick={() => fileInputRef.current?.click()}
                aria-label={copy.uploadAudio}
                title={copy.uploadAudio}
                className="pressable inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-[11px] px-3 py-1.5 text-[13px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)] disabled:opacity-45 sm:min-h-[38px] sm:justify-start"
              >
                <Upload className="h-3.5 w-3.5 shrink-0" strokeWidth={1.9} aria-hidden="true" />
                <span className="truncate">{copy.uploadAudio}</span>
              </button>
            </div>

            {/* Progressive Disclosure Row: 3 Localized Quick Financial Questions */}
            <AnimatePresence initial={false}>
              {askQuestionsOpen && (
                <motion.div
                  initial={prefersReduced ? { opacity: 0 } : { opacity: 0, height: 0 }}
                  animate={prefersReduced ? { opacity: 1 } : { opacity: 1, height: "auto" }}
                  exit={prefersReduced ? { opacity: 0 } : { opacity: 0, height: 0 }}
                  transition={{ duration: 0.2, ease: EASE_OUT_STRONG }}
                  className="overflow-hidden"
                >
                  <div className="mt-2.5 flex flex-wrap items-center gap-2 rounded-[14px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)]/70 p-2.5">
                    <button
                      type="button"
                      disabled={isBusy || isListening}
                      onClick={() =>
                        submitTextCommand(copy.quickAskFoodQuery, copy.quickAskFood)
                      }
                      className="pressable inline-flex min-h-[36px] items-center gap-1.5 rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-1.5 text-[12.5px] font-medium text-[var(--text-primary)] hover:border-[var(--accent-ochre-border)] disabled:opacity-45"
                    >
                      <Sparkles className="h-3.5 w-3.5 shrink-0 text-[var(--accent-ochre)]" strokeWidth={2} aria-hidden="true" />
                      <span>{copy.quickAskFood}</span>
                    </button>

                    <button
                      type="button"
                      disabled={isBusy || isListening}
                      onClick={() =>
                        submitTextCommand(copy.quickAskBiggestQuery, copy.quickAskBiggest)
                      }
                      className="pressable inline-flex min-h-[36px] items-center gap-1.5 rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-1.5 text-[12.5px] font-medium text-[var(--text-primary)] hover:border-[var(--accent-ochre-border)] disabled:opacity-45"
                    >
                      <Sparkles className="h-3.5 w-3.5 shrink-0 text-[var(--accent-ochre)]" strokeWidth={2} aria-hidden="true" />
                      <span>{copy.quickAskBiggest}</span>
                    </button>

                    <button
                      type="button"
                      disabled={isBusy || isListening}
                      onClick={() =>
                        submitTextCommand(copy.quickAskDailyQuery, copy.quickAskDaily)
                      }
                      className="pressable inline-flex min-h-[36px] items-center gap-1.5 rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-1.5 text-[12.5px] font-medium text-[var(--text-primary)] hover:border-[var(--accent-ochre-border)] disabled:opacity-45"
                    >
                      <Sparkles className="h-3.5 w-3.5 shrink-0 text-[var(--accent-ochre)]" strokeWidth={2} aria-hidden="true" />
                      <span>{copy.quickAskDaily}</span>
                    </button>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </motion.div>

        {/* RIGHT (5 cols): OBJECT 2 — Flagship Interactive 3D Handcrafted Gullak */}
        <motion.div
          initial={prefersReduced ? { opacity: 0 } : { opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{
            duration: 0.36,
            delay: prefersReduced ? 0 : 0.06,
            ease: EASE_OUT_STRONG,
          }}
          className="lg:col-span-5"
        >
          <GullakShowcase
            dashboard={dashboard}
            language={language}
            theme={theme}
            finish={gullakFinish}
            privacyMode={privacyMode}
            reducedMotion={prefersReduced}
            loading={loading}
            reactionKey={combinedReactionKey}
            reactionKind={combinedReactionKind}
            onOpenPersonalize={onOpenPersonalize}
          />
        </motion.div>
      </div>

      {/* Transient Strips Beneath Hero — Mounted ONLY after an explicit Ask or New Save */}
      <AnimatePresence>
        {(answerCard || transientExpense) && (
          <div className="relative z-10 mt-6 space-y-3">
            <AnimatePresence>
              {answerCard && (
                <motion.div
                  key={`${answerCard.transcript}-${answerCard.speaker}`}
                  initial={{ opacity: 0, y: 10, scale: 0.99 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: -6, scale: 0.99, transition: { duration: 0.16 } }}
                  transition={CRITICALLY_DAMPED}
                  role="region"
                  aria-label={copy.coachTitle}
                  className="rounded-[18px] border border-[var(--accent-ochre-border)] bg-[var(--bg-surface)] p-4 sm:px-5"
                  style={{ boxShadow: "var(--shadow-card)" }}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2 text-[13px] font-medium text-[var(--accent-ochre-text)]">
                      <Volume2 className="h-3.5 w-3.5 shrink-0" strokeWidth={2} />
                      <span className="truncate">
                        “{maskCurrencyInText(answerCard.transcript, privacyMode)}”
                      </span>
                      {answerCard.language && answerCard.language !== language && (
                        <button
                          type="button"
                          disabled={isBusy || isListening}
                          onClick={() => submitTextCommand(answerCard.transcript)}
                          className="pressable inline-flex shrink-0 items-center gap-1 rounded-[8px] border border-[var(--accent-ochre-border)] bg-[var(--accent-ochre-soft)] px-2 py-0.5 text-[11px] font-semibold text-[var(--accent-ochre-text)] hover:opacity-85 disabled:opacity-45"
                        >
                          <RefreshCw className="h-2.5 w-2.5" strokeWidth={2.2} />
                          <span>
                            {copy.generatedInLanguage(
                              LANGUAGES.find((l) => l.code === answerCard.language)
                                ?.native ?? answerCard.language
                            )}
                          </span>
                        </button>
                      )}
                      {answerRevision !== dataRevision && (
                        <button
                          type="button"
                          disabled={isBusy || isListening}
                          onClick={() => submitTextCommand(answerCard.transcript)}
                          className="pressable inline-flex shrink-0 items-center gap-1 rounded-[8px] border border-[var(--accent-ochre-border)] bg-[var(--accent-ochre-soft)] px-2 py-0.5 text-[11px] font-semibold text-[var(--accent-ochre-text)] hover:opacity-85 disabled:opacity-45"
                        >
                          <RefreshCw className="h-2.5 w-2.5" strokeWidth={2.2} />
                          <span>{copy.staleAnswerTag}</span>
                        </button>
                      )}
                    </div>

                    <div className="flex shrink-0 items-center gap-1.5">
                      {privacyMode && revealPrivateAnswer && (
                        <button
                          type="button"
                          onClick={() => setRevealPrivateAnswer(false)}
                          className="pressable inline-flex h-8 items-center gap-1 rounded-[9px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 text-[12px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                        >
                          <EyeOff className="h-3.5 w-3.5" strokeWidth={1.9} aria-hidden="true" />
                          <span>{copy.privacyHideAgain}</span>
                        </button>
                      )}

                      {(!privacyMode || revealPrivateAnswer) &&
                        (answerCard.language ?? language) !== "en-IN" && (
                          <button
                            type="button"
                            onClick={() => setShowEnglishAnswer((v) => !v)}
                            className="pressable rounded-[9px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 py-1 text-[12px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                          >
                            {showEnglishAnswer ? copy.showOriginal : copy.showEnglish}
                          </button>
                        )}

                      {answerCard.audio_base64 && answerCard.audio_available !== false ? (
                        autoplayBlocked && !isSpeaking ? (
                          <button
                            type="button"
                            onClick={handleManualAnswerPlay}
                            className="pressable inline-flex h-8 items-center gap-1 rounded-[9px] border border-[var(--accent-ochre)] bg-[var(--accent-ochre-soft)] px-2.5 text-[12px] font-semibold text-[var(--accent-ochre-text)]"
                          >
                            <Play className="h-3 w-3 fill-current" />
                            <span>{copy.tapToPlayAudio}</span>
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              if (isSpeaking) {
                                stopPlayback(true);
                              } else {
                                handleManualAnswerPlay();
                              }
                            }}
                            aria-label={isSpeaking ? copy.stop : copy.replay}
                            className="pressable inline-flex h-8 items-center gap-1 rounded-[9px] border border-[var(--accent-ochre-border)] bg-[var(--accent-ochre-soft)] px-2.5 text-[12px] font-medium text-[var(--accent-ochre-text)]"
                          >
                            {isSpeaking ? (
                              <>
                                <Square className="h-2.5 w-2.5 fill-current" />
                                <span>{copy.stop}</span>
                              </>
                            ) : (
                              <>
                                <Volume2 className="h-3.5 w-3.5" strokeWidth={2} />
                                <span>{copy.replay}</span>
                              </>
                            )}
                          </button>
                        )
                      ) : (
                        <button
                          type="button"
                          disabled={retryingAudio}
                          onClick={handleRetryAnswerVoice}
                          className="pressable inline-flex h-8 items-center gap-1 rounded-[9px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 text-[12px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-45"
                        >
                          {retryingAudio ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : (
                            <RefreshCw className="h-3 w-3" strokeWidth={2} />
                          )}
                          <span>{copy.retryVoice}</span>
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => {
                          stopPlayback(true);
                          setAnswerCard(null);
                          requestAnimationFrame(() => commandInputRef.current?.focus());
                        }}
                        aria-label={copy.dismiss}
                        className="pressable flex h-8 w-8 items-center justify-center rounded-[9px] text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
                      >
                        <X className="h-3.5 w-3.5" strokeWidth={2} />
                      </button>
                    </div>
                  </div>

                  {privacyMode && !revealPrivateAnswer ? (
                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2.5 rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3.5 py-2.5 text-[13px] text-[var(--text-secondary)]">
                      <span className="inline-flex items-center gap-2">
                        <EyeOff className="h-4 w-4 shrink-0 text-[var(--text-tertiary)]" strokeWidth={1.9} aria-hidden="true" />
                        <span>{copy.privacyHiddenNote}</span>
                      </span>
                      <button
                        type="button"
                        onClick={() => setRevealPrivateAnswer(true)}
                        className="pressable inline-flex h-8 items-center gap-1.5 rounded-[9px] border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 text-[12.5px] font-semibold text-[var(--text-primary)] hover:border-[var(--accent-brand)]"
                      >
                        <Eye className="h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" />
                        <span>{copy.privacyRevealOnce}</span>
                      </button>
                    </div>
                  ) : (
                    <p className="mt-2.5 max-w-[75ch] text-[14.5px] leading-[1.65] text-[var(--text-primary)]">
                      {showEnglishAnswer ? answerCard.answer_english : answerCard.answer_text}
                    </p>
                  )}

                  {answerCard.intent === "ASK_QUESTION" &&
                    (() => {
                      const evidenceLine = formatEvidenceSummary(answerCard.evidence, copy);
                      return evidenceLine ? (
                        <div className="mt-2 inline-flex items-center gap-1.5 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 py-0.5 text-[11.5px] font-medium text-[var(--text-secondary)]">
                          <CheckCircle2
                            className="h-3 w-3 shrink-0 text-[var(--accent-sage)]"
                            strokeWidth={2}
                            aria-hidden="true"
                          />
                          <span>{evidenceLine}</span>
                        </div>
                      ) : null;
                    })()}

                  {answerCard.intent === "CORRECT_LAST_EXPENSE" && (
                    <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-[12px] border border-[var(--accent-sage-border)] bg-[var(--accent-sage-soft)] px-3 py-2 text-[12px]">
                      <div className="flex flex-wrap items-center gap-2 text-[var(--text-primary)]">
                        <span className="font-semibold text-[var(--accent-sage)]">
                          {copy.expenseCorrectedTitle}
                        </span>
                        <span className="text-[var(--text-secondary)]">·</span>
                        <span className="font-medium">{answerCard.expense.merchant}</span>
                        {answerCard.changes.amount && (
                          <span className="tabular-nums-strict font-mono">
                            <span className="text-[var(--text-tertiary)] line-through">
                              {maskMoney(formatINR(Number(answerCard.changes.amount.from)), privacyMode)}
                            </span>{" "}
                            →{" "}
                            <strong className="text-[var(--accent-sage)]">
                              {maskMoney(formatINR(Number(answerCard.changes.amount.to)), privacyMode)}
                            </strong>
                          </span>
                        )}
                      </div>
                      <button
                        type="button"
                        disabled={undoingCorrection}
                        onClick={() => handleUndoCorrection(answerCard)}
                        className="pressable inline-flex h-7 items-center gap-1 rounded-full border border-[var(--accent-sage-border)] bg-[var(--bg-surface)] px-2.5 text-[11.5px] font-semibold text-[var(--accent-sage)] hover:opacity-85 disabled:opacity-45"
                      >
                        <RotateCcw className="h-3 w-3" strokeWidth={2} aria-hidden="true" />
                        <span>{copy.undoCorrection}</span>
                      </button>
                    </div>
                  )}

                  {answerCard.intent === "CHECK_PURCHASE" &&
                    answerCard.impulse_evaluation &&
                    (() => {
                      const ev = answerCard.impulse_evaluation;
                      const vKey = ev.verdict.toUpperCase() as "BUY" | "WAIT" | "SKIP";
                      const vStyle =
                        vKey === "BUY"
                          ? {
                              cls: "border-[var(--accent-sage-border)] bg-[var(--accent-sage-soft)] text-[var(--accent-sage)]",
                              Icon: CheckCircle2,
                            }
                          : vKey === "WAIT"
                          ? {
                              cls: "border-[var(--accent-ochre-border)] bg-[var(--accent-ochre-soft)] text-[var(--accent-ochre-text)]",
                              Icon: Clock,
                            }
                          : {
                              cls: "border-[var(--accent-terracotta-border)] bg-[var(--accent-terracotta-soft)] text-[var(--accent-terracotta-text)]",
                              Icon: ShieldAlert,
                            };
                      return (
                        <div className="mt-2.5 flex flex-wrap items-center gap-2 rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)]/75 px-3 py-2 text-[12px]">
                          <span
                            className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 font-semibold ${vStyle.cls}`}
                          >
                            <vStyle.Icon className="h-3.5 w-3.5" strokeWidth={2.2} aria-hidden="true" />
                            <span>{copy.verdicts[vKey] ?? ev.verdict}</span>
                          </span>
                          <span className="font-medium text-[var(--text-primary)]">
                            {ev.item} ·{" "}
                            <span className="tabular-nums-strict font-mono">
                              {maskMoney(formatINR(ev.price), privacyMode)}
                            </span>
                          </span>
                          <span className="tabular-nums-strict font-mono text-[11.5px] text-[var(--text-secondary)]">
                            {Math.round(ev.top_probability * 100)}% {copy.probabilityLabel} ·{" "}
                            {ev.score.toFixed(1)}/10
                          </span>
                          {typeof ev.daily_safe_before === "number" &&
                            typeof ev.daily_safe_after === "number" && (
                              <span className="tabular-nums-strict text-[11.5px] text-[var(--text-secondary)]">
                                {copy.dailyPaceChange(
                                  maskMoney(formatINR(ev.daily_safe_before), privacyMode),
                                  maskMoney(formatINR(ev.daily_safe_after), privacyMode)
                                )}
                              </span>
                            )}
                          {ev.guardrail_applied && (
                            <span className="inline-flex items-center gap-1 rounded-full border border-[var(--accent-terracotta-border)] bg-[var(--accent-terracotta-soft)] px-2 py-0.5 text-[11px] font-semibold text-[var(--accent-terracotta-text)]">
                              <ShieldAlert className="h-3 w-3" strokeWidth={2} aria-hidden="true" />
                              <span>{copy.guardrailNotice}</span>
                            </span>
                          )}
                        </div>
                      );
                    })()}

                  {answerCard.intent === "CLARIFY" && (
                    <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11.5px]">
                      <span className="rounded-full border border-[var(--accent-ochre-border)] bg-[var(--accent-ochre-soft)] px-2.5 py-0.5 font-semibold text-[var(--accent-ochre-text)]">
                        {copy.clarificationTitle}
                      </span>
                      {answerCard.candidates?.map((cand) => (
                        <span
                          key={cand.id}
                          className="tabular-nums-strict rounded-full border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 py-0.5 font-mono text-[var(--text-secondary)]"
                        >
                          {cand.merchant} · {maskMoney(formatINR(cand.amount), privacyMode)}
                        </span>
                      ))}
                    </div>
                  )}

                  {(answerCard.translation_fallback ||
                    !answerCard.audio_base64 ||
                    answerCard.audio_available === false) && (
                    <div className="mt-2.5 flex flex-wrap items-center gap-2 text-[11.5px] text-[var(--text-tertiary)]">
                      {answerCard.translation_fallback && (
                        <span className="inline-flex items-center gap-1 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 py-0.5">
                          {copy.translationFallbackNote}
                        </span>
                      )}
                      {(!answerCard.audio_base64 ||
                        answerCard.audio_available === false) && (
                        <span className="inline-flex items-center gap-1 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 py-0.5">
                          <VolumeX className="h-3 w-3 shrink-0" strokeWidth={1.9} />
                          <span>{copy.textOnlyFallback}</span>
                        </span>
                      )}
                    </div>
                  )}

                  <PipelineDisclosure
                    steps={answerCard.pipeline_trace}
                    language={language}
                  />
                </motion.div>
              )}
            </AnimatePresence>

            {/* Transient "Last Logged" Confirmation Card */}
            <AnimatePresence mode="wait">
              {transientExpense &&
                (isEditingExpense ? (
                  <motion.form
                    key={`edit-${transientExpense.id}`}
                    onSubmit={handleSaveExpenseEdit}
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -4 }}
                    transition={CRITICALLY_DAMPED}
                    className="rounded-[18px] border border-[var(--accent-sage-border)] bg-[var(--bg-surface)] p-4 sm:px-5"
                    style={{ boxShadow: "var(--shadow-card)" }}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[12.5px] font-semibold text-[var(--accent-sage)]">
                        {copy.editExpenseTitle}
                      </span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={savingEdit}
                          onClick={() => setIsEditingExpense(false)}
                          className="pressable inline-flex h-8 items-center gap-1 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 text-[12px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                        >
                          <X className="h-3 w-3" strokeWidth={2} />
                          <span>{copy.cancel}</span>
                        </button>
                        <button
                          type="submit"
                          disabled={!hasExpenseChanges || savingEdit}
                          className="pressable inline-flex h-8 items-center gap-1 rounded-full bg-[var(--btn-primary-bg)] px-3.5 text-[12px] font-semibold text-[var(--btn-primary-fg)] hover:bg-[var(--btn-primary-bg-hover)] disabled:cursor-not-allowed disabled:opacity-40"
                        >
                          <Check className="h-3 w-3" strokeWidth={2.3} />
                          <span>{savingEdit ? copy.saving : copy.save}</span>
                        </button>
                      </div>
                    </div>

                    <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-12">
                      <div className="sm:col-span-4">
                        <label
                          htmlFor="hero-edit-merchant"
                          className="mb-1 block text-[11.5px] font-medium text-[var(--text-tertiary)]"
                        >
                          {copy.merchantLabel}
                        </label>
                        <input
                          id="hero-edit-merchant"
                          type="text"
                          value={editMerchant}
                          onChange={(e) => setEditMerchant(e.target.value)}
                          className="h-10 w-full rounded-[10px] border border-[var(--border-input)] bg-[var(--bg-canvas)] px-3 text-base text-[var(--text-primary)] outline-none focus-visible:border-[var(--accent-brand)] sm:text-[13.5px]"
                          autoFocus
                        />
                      </div>

                      <div className="sm:col-span-2">
                        <label
                          htmlFor="hero-edit-amount"
                          className="mb-1 block text-[11.5px] font-medium text-[var(--text-tertiary)]"
                        >
                          {copy.amountLabel}
                        </label>
                        <input
                          id="hero-edit-amount"
                          type="text"
                          inputMode="decimal"
                          value={editAmount}
                          onChange={(e) => setEditAmount(e.target.value)}
                          className="tabular-nums-strict h-10 w-full rounded-[10px] border border-[var(--border-input)] bg-[var(--bg-canvas)] px-3 font-mono text-base text-[var(--text-primary)] outline-none focus-visible:border-[var(--accent-brand)] sm:text-[13.5px]"
                        />
                      </div>

                      <div className="sm:col-span-3">
                        <label
                          htmlFor="hero-edit-category"
                          className="mb-1 block text-[11.5px] font-medium text-[var(--text-tertiary)]"
                        >
                          {copy.categoryLabel}
                        </label>
                        <select
                          id="hero-edit-category"
                          value={editCategory}
                          onChange={(e) => setEditCategory(e.target.value)}
                          className="h-10 w-full rounded-[10px] border border-[var(--border-input)] bg-[var(--bg-canvas)] px-2.5 text-base text-[var(--text-primary)] outline-none focus-visible:border-[var(--accent-brand)] sm:text-[13.5px]"
                        >
                          {CATEGORIES.map((cat) => (
                            <option key={cat} value={cat}>
                              {copy.categories[cat] ?? cat}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="sm:col-span-3">
                        <label
                          htmlFor="hero-edit-date"
                          className="mb-1 block text-[11.5px] font-medium text-[var(--text-tertiary)]"
                        >
                          {copy.dateLabel}
                        </label>
                        <input
                          id="hero-edit-date"
                          type="date"
                          value={editDate}
                          onChange={(e) => setEditDate(e.target.value)}
                          className="tabular-nums-strict h-10 w-full rounded-[10px] border border-[var(--border-input)] bg-[var(--bg-canvas)] px-2.5 font-mono text-base text-[var(--text-primary)] outline-none focus-visible:border-[var(--accent-brand)] sm:text-[13px]"
                        />
                      </div>
                    </div>
                  </motion.form>
                ) : (
                  <motion.div
                    key={`transient-${transientExpense.id}-${transientExpense.merchant}-${transientExpense.amount}`}
                    initial={{ opacity: 0, y: 8, scale: 0.99 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: -6, scale: 0.99, transition: { duration: 0.18 } }}
                    transition={CRITICALLY_DAMPED}
                    role="status"
                    className="rounded-[18px] border border-[var(--accent-sage-border)] bg-[var(--bg-surface)] px-4 py-3.5 sm:px-5"
                    style={{ boxShadow: "var(--shadow-card)" }}
                  >
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
                      <div className="flex min-w-0 flex-1 items-start gap-3 sm:items-center sm:gap-3.5">
                        <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--accent-sage-soft)] text-[var(--accent-sage)] sm:mt-0">
                          <CheckCircle2 className="h-4 w-4" strokeWidth={2} />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-[11.5px] font-medium text-[var(--accent-sage)]">
                              {copy.lastLogged} ·{" "}
                              {formatRelativeDate(
                                transientExpense.date,
                                copy,
                                dashboard.period?.today
                              )}
                            </span>
                            <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--text-secondary)]">
                              <span
                                className="h-1.5 w-1.5 shrink-0 rounded-full"
                                style={{
                                  backgroundColor: getCategoryColor(
                                    transientExpense.category,
                                    theme
                                  ),
                                }}
                              />
                              {copy.categories[transientExpense.category] ??
                                transientExpense.category}
                            </span>
                          </div>
                          <div className="mt-1 flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5 sm:mt-0.5">
                            <span className="truncate text-[15px] font-semibold text-[var(--text-primary)]">
                              {transientExpense.merchant}
                            </span>
                            <span className="truncate text-[13px] text-[var(--text-tertiary)]">
                              {activeTranscript
                                ? `“${maskCurrencyInText(activeTranscript, privacyMode)}”`
                                : maskCurrencyInText(
                                    localizeDemoNote(
                                      transientExpense.merchant,
                                      transientExpense.notes,
                                      language
                                    ) || copy.savedToLedger,
                                    privacyMode
                                  )}
                            </span>
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center justify-between gap-3 border-t border-[var(--border-hairline)] pt-2.5 sm:shrink-0 sm:justify-end sm:border-t-0 sm:pt-0">
                        <span className="tabular-nums-strict font-mono text-[18px] font-semibold text-[var(--text-primary)]">
                          {maskMoney(formatINR(transientExpense.amount), privacyMode)}
                        </span>
                        <div className="flex items-center gap-1.5">
                          {sampleClipUrl && (
                            <button
                              type="button"
                              onClick={() => {
                                if (playingSampleClip) {
                                  stopSampleClipPlayback(false);
                                } else {
                                  playSampleClipUrl(sampleClipUrl);
                                }
                              }}
                              className="pressable inline-flex h-8 items-center gap-1 rounded-full border border-[var(--accent-sage-border)] bg-[var(--accent-sage-soft)] px-2.5 text-[12px] font-medium text-[var(--accent-sage)]"
                            >
                              {playingSampleClip ? (
                                <Square className="h-2.5 w-2.5 fill-current" />
                              ) : (
                                <Play className="h-3 w-3 fill-current" />
                              )}
                              <span>{playingSampleClip ? copy.stop : copy.hearSampleClip}</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => openInlineEditor(transientExpense)}
                            className="pressable inline-flex h-8 items-center gap-1 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 text-[12px] font-medium text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                          >
                            <Pencil className="h-3 w-3" strokeWidth={1.9} />
                            <span>{copy.edit}</span>
                          </button>
                          <button
                            type="button"
                            disabled={removing}
                            onClick={handleRemoveTransient}
                            className="pressable inline-flex h-8 items-center gap-1 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 text-[12px] font-medium text-[var(--text-secondary)] hover:border-[var(--accent-terracotta-border)] hover:text-[var(--accent-terracotta-text)] disabled:opacity-45"
                          >
                            <Trash2 className="h-3 w-3" strokeWidth={1.9} />
                            <span>{copy.remove}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              stopSampleClipPlayback(true);
                              setTransientLog(null);
                              requestAnimationFrame(() => commandInputRef.current?.focus());
                            }}
                            aria-label={copy.dismiss}
                            className="pressable flex h-8 w-8 items-center justify-center rounded-full border border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                          >
                            <X className="h-3.5 w-3.5" strokeWidth={2} />
                          </button>
                        </div>
                      </div>
                    </div>

                    <PipelineDisclosure
                      steps={transientLog?.pipeline_trace}
                      language={language}
                    />
                  </motion.div>
                ))}
            </AnimatePresence>
          </div>
        )}
      </AnimatePresence>
    </section>
  );
}
