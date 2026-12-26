import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { Check, CheckCircle2, Loader2, Mic, RotateCcw, Square, Upload, X } from "lucide-react";
import { toast } from "sonner";
import { deleteExpenseById, submitVoiceLog, updateExpenseById } from "../lib/api";
import { convertBlobToWav } from "../lib/audio";
import { UI_COPY } from "../lib/i18n";
import { CATEGORIES, LANGUAGES, formatINR } from "../lib/languages";
import type { DashboardData, LanguageCode, VoiceLogResponse } from "../lib/types";
import { VoiceOrb3D, type OrbVisualStage } from "./VoiceOrb3D";

interface VoiceOrbProps {
  language: LanguageCode;
  onLogged: (dashboard: DashboardData) => void;
  onStageChange?: (stage: OrbVisualStage) => void;
}

type InternalStage = "idle" | "listening" | "processing" | "saved";

const CRITICALLY_DAMPED = { type: "spring" as const, bounce: 0, duration: 0.34 };
const PRESS_SPRING = { type: "spring" as const, stiffness: 520, damping: 32, mass: 0.7 };

export function VoiceOrb({ language, onLogged, onStageChange }: VoiceOrbProps) {
  const [stage, setStage] = useState<InternalStage>("idle");
  const [elapsedSec, setElapsedSec] = useState(0);
  const [lastResult, setLastResult] = useState<VoiceLogResponse | null>(null);

  // Editable inline confirmation fields
  const [editMerchant, setEditMerchant] = useState("");
  const [editAmount, setEditAmount] = useState("");
  const [editCategory, setEditCategory] = useState<string>("Other");
  const [savingEdit, setSavingEdit] = useState(false);
  const [undoing, setUndoing] = useState(false);

  const prefersReduced = Boolean(useReducedMotion());

  // Live audio level ref read directly by the 3D shader at 60fps (zero React re-renders)
  const audioLevelRef = useRef<number>(0);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<BlobPart[]>([]);
  const rafRef = useRef<number | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const timerRef = useRef<number | null>(null);
  const savedTimerRef = useRef<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const abortedRef = useRef(false);

  const activeLang = LANGUAGES.find((l) => l.code === language) ?? LANGUAGES[0];
  const copy = UI_COPY[language] ?? UI_COPY["en-IN"];

  useEffect(() => {
    onStageChange?.(stage);
  }, [stage, onStageChange]);

  useEffect(() => {
    return () => {
      cleanupRecording();
      if (savedTimerRef.current) window.clearTimeout(savedTimerRef.current);
    };
  }, []);

  function syncEditFields(res: VoiceLogResponse) {
    setEditMerchant(res.expense.merchant);
    setEditAmount(String(res.expense.amount));
    setEditCategory(res.expense.category);
  }

  function triggerSavedFlash() {
    setStage("saved");
    if (savedTimerRef.current) window.clearTimeout(savedTimerRef.current);
    savedTimerRef.current = window.setTimeout(() => {
      setStage((prev) => (prev === "saved" ? "idle" : prev));
    }, 1500);
  }

  function cleanupRecording() {
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    rafRef.current = null;
    if (timerRef.current) window.clearInterval(timerRef.current);
    timerRef.current = null;
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    audioLevelRef.current = 0;
    setElapsedSec(0);
  }

  async function processAudioBlob(rawBlob: Blob, originalName = "recording.wav") {
    const toastId = toast.loading(`Listening in ${activeLang.native}...`, {
      description: "Converting your speech into an expense entry",
    });

    setStage("processing");

    try {
      const wavBlob =
        rawBlob.type === "audio/wav" ? rawBlob : await convertBlobToWav(rawBlob);
      const fname = wavBlob.type === "audio/wav" ? "voice-log.wav" : originalName;
      const result = await submitVoiceLog(wavBlob, language, fname);

      setLastResult(result);
      syncEditFields(result);
      onLogged(result.dashboard);
      triggerSavedFlash();

      toast.success(
        `Logged ${formatINR(result.expense.amount)} · ${result.expense.merchant}`,
        {
          id: toastId,
          description: `${result.expense.category} · You can edit or undo below`,
        }
      );
    } catch (err) {
      setStage("idle");
      const msg = err instanceof Error ? err.message : "Voice log failed";
      toast.error("Couldn't log voice expense", {
        id: toastId,
        description: msg,
      });
    }
  }

  async function startRecording() {
    abortedRef.current = false;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;

      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const audioCtx = new AudioCtx();
      audioCtxRef.current = audioCtx;
      const source = audioCtx.createMediaStreamSource(stream);
      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.72;
      source.connect(analyser);

      const dataArray = new Uint8Array(analyser.frequencyBinCount);
      const tick = () => {
        analyser.getByteTimeDomainData(dataArray);
        let sumSquares = 0;
        for (let i = 0; i < dataArray.length; i++) {
          const norm = (dataArray[i] - 128) / 128;
          sumSquares += norm * norm;
        }
        const rms = Math.sqrt(sumSquares / dataArray.length);
        audioLevelRef.current = prefersReduced ? 0 : Math.min(1, rms * 4.5);
        rafRef.current = requestAnimationFrame(tick);
      };
      tick();

      chunksRef.current = [];
      const preferredMime = MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
        ? "audio/webm;codecs=opus"
        : MediaRecorder.isTypeSupported("audio/webm")
        ? "audio/webm"
        : "";

      const recorder = preferredMime
        ? new MediaRecorder(stream, { mimeType: preferredMime })
        : new MediaRecorder(stream);
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunksRef.current.push(ev.data);
      };

      recorder.onstop = async () => {
        const wasAborted = abortedRef.current;
        const blob = new Blob(chunksRef.current, {
          type: recorder.mimeType || "audio/webm",
        });
        cleanupRecording();
        if (wasAborted) {
          setStage("idle");
          return;
        }
        if (blob.size < 256) {
          toast.error("Recording too short", {
            description: "Speak for at least 1 second to capture your expense.",
          });
          setStage("idle");
          return;
        }
        await processAudioBlob(blob);
      };

      recorder.start();
      setStage("listening");
      setElapsedSec(0);
      timerRef.current = window.setInterval(() => {
        setElapsedSec((s) => s + 1);
      }, 1000);
    } catch {
      toast.error("Microphone unavailable", {
        description: "Allow microphone access or upload an audio clip below.",
      });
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
    toast("Recording cancelled", { duration: 1800 });
  }

  function handleOrbClick() {
    if (stage === "idle" || stage === "saved") {
      startRecording();
    } else if (stage === "listening") {
      stopRecording();
    }
  }

  async function handleFileUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    await processAudioBlob(file, file.name);
  }

  const isEdited =
    lastResult !== null &&
    (editMerchant.trim() !== lastResult.expense.merchant ||
      Number(editAmount) !== lastResult.expense.amount ||
      editCategory !== lastResult.expense.category);

  async function handleSaveEdit(e: React.FormEvent) {
    e.preventDefault();
    if (!lastResult || !isEdited) return;
    const numericAmount = Number(editAmount);
    if (!editMerchant.trim() || !Number.isFinite(numericAmount) || numericAmount <= 0) {
      toast.error("Enter a valid merchant name and amount");
      return;
    }

    setSavingEdit(true);
    const toastId = toast.loading("Saving changes...");
    try {
      const updated = await updateExpenseById(lastResult.expense.id, {
        merchant: editMerchant.trim(),
        amount: numericAmount,
        category: editCategory,
      });
      setLastResult({
        ...lastResult,
        expense: updated.expense,
        dashboard: updated.dashboard,
      });
      onLogged(updated.dashboard);
      triggerSavedFlash();
      toast.success(
        `Updated to ${formatINR(updated.expense.amount)} · ${updated.expense.merchant}`,
        { id: toastId }
      );
    } catch (err) {
      toast.error("Could not save edit", {
        id: toastId,
        description: err instanceof Error ? err.message : "Try again",
      });
    } finally {
      setSavingEdit(false);
    }
  }

  async function handleUndo() {
    if (!lastResult) return;
    setUndoing(true);
    const toastId = toast.loading("Undoing voice entry...");
    try {
      const updatedDashboard = await deleteExpenseById(lastResult.expense.id);
      onLogged(updatedDashboard);
      setLastResult(null);
      setStage("idle");
      toast.success("Voice entry undone", {
        id: toastId,
        description: `${formatINR(updatedDashboard.remaining_budget)} remaining`,
      });
    } catch (err) {
      toast.error("Could not undo entry", {
        id: toastId,
        description: err instanceof Error ? err.message : "Try again",
      });
    } finally {
      setUndoing(false);
    }
  }

  const isBusy = stage === "processing";
  const isListening = stage === "listening";
  const isSaved = stage === "saved";

  const statusPill = isListening
    ? {
        label: copy.listeningStatus,
        dot: "bg-accent-teal animate-pulse",
        border: "border-accent-teal/50 bg-accent-teal/15 text-[#72f7d0]",
      }
    : isBusy
    ? {
        label: copy.processingStatus,
        dot: "bg-primary-bright animate-pulse",
        border: "border-primary-bright/50 bg-primary/18 text-[#c2c6ff]",
      }
    : isSaved
    ? {
        label: copy.savedStatus,
        dot: "bg-[#4effcf]",
        border: "border-accent-teal/55 bg-accent-teal/20 text-[#72f7d0]",
      }
    : {
        label: `${activeLang.native} · ${copy.readyStatus}`,
        dot: "bg-accent-teal/85",
        border: "border-white/14 bg-white/[0.05] text-[#d3dae2]",
      };

  const formattedTime = `00:${String(elapsedSec).padStart(2, "0")}`;

  return (
    <section
      aria-label={copy.voiceTitle}
      className={`relative flex h-full flex-col justify-between overflow-hidden rounded-[24px] border bg-[#0d1014] p-6 transition-shadow duration-300 sm:p-7 ${
        isListening
          ? "border-accent-teal/45 shadow-[0_28px_80px_-24px_rgba(0,168,126,0.34)]"
          : isBusy
          ? "border-primary-bright/40 shadow-[0_28px_80px_-24px_rgba(79,85,241,0.32)]"
          : isSaved
          ? "border-accent-teal/50 shadow-[0_28px_80px_-24px_rgba(0,168,126,0.4)]"
          : "border-white/14 shadow-[0_28px_72px_-28px_rgba(0,0,0,0.95)]"
      }`}
    >
      {/* Dynamic spotlight glow behind the 3D Orb */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-96 transition-opacity duration-500"
        style={{
          background: isListening
            ? "radial-gradient(circle at 50% 46%, rgba(0,168,126,0.34), rgba(0,168,126,0.06) 44%, transparent 70%)"
            : isBusy
            ? "radial-gradient(circle at 50% 46%, rgba(79,85,241,0.32), rgba(79,85,241,0.06) 44%, transparent 70%)"
            : isSaved
            ? "radial-gradient(circle at 50% 46%, rgba(52,245,197,0.36), transparent 66%)"
            : "radial-gradient(circle at 50% 44%, rgba(0,168,126,0.14), transparent 64%)",
        }}
      />

      {/* Header row */}
      <div className="relative z-10 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-display text-[24px] font-semibold tracking-[-0.028em] text-white sm:text-[27px]">
            {copy.voiceTitle}
          </h1>
          <p className="mt-1 text-[14px] leading-[1.5] text-[#a5aeb8]">
            {copy.voiceSubtitle}
          </p>
        </div>

        {/* Accessible live status pill */}
        <div role="status" aria-live="polite" className="flex min-h-[34px] items-center">
          <AnimatePresence mode="popLayout" initial={false}>
            <motion.div
              key={stage + (stage === "idle" ? language : "")}
              initial={{ opacity: 0, y: -4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 4 }}
              transition={{ duration: 0.16, ease: [0.23, 1, 0.32, 1] }}
              className={`inline-flex min-w-[170px] items-center justify-center gap-2 rounded-full border px-3.5 py-1.5 text-[12px] font-medium whitespace-nowrap ${statusPill.border}`}
            >
              <span className={`h-2 w-2 shrink-0 rounded-full ${statusPill.dot}`} />
              <span>{statusPill.label}</span>
              {isListening && (
                <span className="tabular-nums-strict ml-0.5 w-[38px] text-right font-mono text-[11.5px] text-white">
                  {formattedTime}
                </span>
              )}
            </motion.div>
          </AnimatePresence>
        </div>
      </div>

      {/* Signature 3D Voice Orb Stage */}
      <div className="relative z-10 my-4 flex flex-1 flex-col items-center justify-center py-2">
        <div className="relative flex h-60 w-60 items-center justify-center sm:h-64 sm:w-64">
          {/* Emerald saved flash burst ring */}
          <AnimatePresence>
            {isSaved && !prefersReduced && (
              <motion.div
                initial={{ scale: 0.78, opacity: 0.9 }}
                animate={{ scale: 1.38, opacity: 0 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.85, ease: [0.23, 1, 0.32, 1] }}
                className="pointer-events-none absolute inset-4 rounded-full border-2 border-[#4effcf]"
              />
            )}
          </AnimatePresence>

          {/* Custom GLSL R3F 3D Sphere */}
          <VoiceOrb3D
            stage={stage}
            audioLevelRef={audioLevelRef}
            reducedMotion={prefersReduced}
          />

          {/* Interactive tactile button anchored directly over the 3D sphere */}
          <motion.button
            type="button"
            disabled={isBusy}
            onClick={handleOrbClick}
            whileHover={!isBusy ? { scale: 1.03 } : undefined}
            whileTap={!isBusy ? { scale: 0.94 } : undefined}
            transition={PRESS_SPRING}
            aria-label={isListening ? copy.stopLabel : copy.speakLabel}
            className="group absolute flex h-44 w-44 cursor-pointer flex-col items-center justify-center rounded-full text-white focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent-teal disabled:cursor-wait"
          >
            <div className="flex h-14 w-14 items-center justify-center rounded-full border border-white/25 bg-black/38 backdrop-blur-md shadow-[0_8px_24px_rgba(0,0,0,0.45)] transition-transform duration-150 group-hover:scale-105">
              {isBusy ? (
                <Loader2 className="h-6 w-6 animate-spin text-white" strokeWidth={2} />
              ) : isListening ? (
                <Square className="h-5 w-5 fill-white text-white" strokeWidth={2} />
              ) : isSaved ? (
                <Check className="h-6 w-6 text-[#58ffd1]" strokeWidth={2.5} />
              ) : (
                <Mic className="h-6 w-6 text-white" strokeWidth={2} />
              )}
            </div>
            <span className="mt-2.5 rounded-full bg-black/55 px-3 py-0.5 text-[11px] font-semibold tracking-[0.06em] uppercase text-white backdrop-blur-sm">
              {isListening
                ? copy.stopLabel
                : isBusy
                ? copy.processingStatus
                : isSaved
                ? copy.savedStatus
                : copy.speakLabel}
            </span>
          </motion.button>
        </div>

        {/* Fixed-height 11-script example prompt (zero vertical CLS across scripts) */}
        <div className="mt-1 flex min-h-[46px] w-full max-w-md items-center justify-center px-2">
          <AnimatePresence mode="wait" initial={false}>
            <motion.p
              key={language}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.16 }}
              className="text-center text-[13.5px] leading-[1.6] text-[#9ea7b2]"
            >
              Try saying:{" "}
              <span className="font-medium text-white/95">{activeLang.samplePrompt}</span>
            </motion.p>
          </AnimatePresence>
        </div>

        {/* Secondary controls row */}
        <div className="mt-2.5 flex h-9 items-center justify-center gap-2">
          <input
            ref={fileInputRef}
            type="file"
            accept="audio/*"
            onChange={handleFileUpload}
            className="hidden"
          />
          {isListening ? (
            <button
              type="button"
              onClick={cancelRecording}
              className="pressable inline-flex h-8 items-center gap-1.5 rounded-full border border-white/18 bg-[#161a20] px-3.5 text-[12px] font-medium text-[#d5dce4] hover:border-accent-danger/55 hover:text-white"
            >
              <X className="h-3.5 w-3.5" strokeWidth={2} />
              <span>{copy.cancel}</span>
            </button>
          ) : (
            <button
              type="button"
              disabled={isBusy}
              onClick={() => fileInputRef.current?.click()}
              className="pressable inline-flex h-8 items-center gap-1.5 rounded-full border border-white/14 bg-[#14181e] px-3.5 text-[12px] font-medium text-[#c8d0da] hover:border-white/28 hover:text-white disabled:opacity-45"
            >
              <Upload className="h-3.5 w-3.5" strokeWidth={1.75} />
              <span>{copy.uploadAudio}</span>
            </button>
          )}
        </div>
      </div>

      {/* Inline Editable Voice Confirmation Card (or calm benefit footer) */}
      <div className="relative z-10 min-h-[126px]">
        <AnimatePresence mode="wait" initial={false}>
          {lastResult ? (
            <motion.form
              key={lastResult.expense.id}
              onSubmit={handleSaveEdit}
              initial={{ opacity: 0, y: 12, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -6, scale: 0.98 }}
              transition={CRITICALLY_DAMPED}
              className="rounded-[16px] border border-accent-teal/40 bg-[#0e1716] p-4 shadow-[0_14px_34px_-16px_rgba(0,168,126,0.35)]"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-[12.5px] font-medium text-[#6cf4cb]">
                  <CheckCircle2 className="h-4 w-4 shrink-0" strokeWidth={2} />
                  <span className="truncate">“{lastResult.transcript}”</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={undoing || savingEdit}
                    onClick={handleUndo}
                    className="pressable inline-flex h-7 items-center gap-1 rounded-full border border-white/15 bg-white/[0.06] px-2.5 text-[11.5px] font-medium text-[#d5dce4] hover:border-accent-danger/55 hover:text-[#ff8590] disabled:opacity-45"
                  >
                    <RotateCcw className="h-3 w-3" strokeWidth={2} />
                    <span>{copy.undo}</span>
                  </button>
                  <button
                    type="submit"
                    disabled={!isEdited || savingEdit || undoing}
                    className={`pressable inline-flex h-7 items-center gap-1 rounded-full px-3 text-[11.5px] font-semibold transition-colors ${
                      isEdited
                        ? "bg-white text-black hover:bg-white/90"
                        : "border border-accent-teal/35 bg-accent-teal/15 text-[#72f7d0] opacity-80"
                    }`}
                  >
                    <Check className="h-3 w-3" strokeWidth={2.3} />
                    <span>{savingEdit ? "Saving..." : isEdited ? copy.save : "Saved"}</span>
                  </button>
                </div>
              </div>

              {/* Inline editable Merchant, Amount & Category fields */}
              <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-12">
                <div className="sm:col-span-5">
                  <label
                    htmlFor="voice-edit-merchant"
                    className="mb-1 block text-[11px] font-medium text-[#a3acb7]"
                  >
                    Merchant
                  </label>
                  <input
                    id="voice-edit-merchant"
                    type="text"
                    value={editMerchant}
                    onChange={(e) => setEditMerchant(e.target.value)}
                    className="h-9 w-full rounded-[10px] border border-white/14 bg-[#090d0e] px-2.5 text-[13px] text-white outline-none focus-visible:border-accent-teal"
                  />
                </div>

                <div className="sm:col-span-3">
                  <label
                    htmlFor="voice-edit-amount"
                    className="mb-1 block text-[11px] font-medium text-[#a3acb7]"
                  >
                    Amount (₹)
                  </label>
                  <input
                    id="voice-edit-amount"
                    type="number"
                    min={1}
                    step="any"
                    value={editAmount}
                    onChange={(e) => setEditAmount(e.target.value)}
                    className="tabular-nums-strict h-9 w-full rounded-[10px] border border-white/14 bg-[#090d0e] px-2.5 font-mono text-[13px] text-white outline-none focus-visible:border-accent-teal"
                  />
                </div>

                <div className="sm:col-span-4">
                  <label
                    htmlFor="voice-edit-category"
                    className="mb-1 block text-[11px] font-medium text-[#a3acb7]"
                  >
                    Category
                  </label>
                  <select
                    id="voice-edit-category"
                    value={editCategory}
                    onChange={(e) => setEditCategory(e.target.value)}
                    className="h-9 w-full rounded-[10px] border border-white/14 bg-[#090d0e] px-2 text-[13px] text-white outline-none focus-visible:border-accent-teal"
                  >
                    {CATEGORIES.map((cat) => (
                      <option key={cat} value={cat} className="bg-[#0e1116] text-white">
                        {cat}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </motion.form>
          ) : (
            <motion.div
              key="benefit-footer"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.16 }}
              className="flex min-h-[126px] flex-col justify-center rounded-[16px] border border-white/[0.08] bg-[#0a0d11]/85 px-5 py-4"
            >
              <div className="text-[13.5px] font-medium text-white">
                Instant hands-free bookkeeping
              </div>
              <p className="mt-1 text-[13px] leading-[1.55] text-[#9ea7b2]">
                Mention the amount and where you spent — HisabVoice fills in the merchant, category, and lets you tweak or undo right here.
              </p>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </section>
  );
}
