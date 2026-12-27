import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { CheckCircle2, FileText, ScanLine, UploadCloud } from "lucide-react";
import { toast } from "sonner";
import { submitReceiptScan } from "../lib/api";
import { UI_COPY } from "../lib/i18n";
import { formatINR } from "../lib/languages";
import type { ResolvedTheme } from "../lib/theme";
import type { DashboardData, LanguageCode, ScanReceiptResponse } from "../lib/types";
import { SpotlightCard } from "./SpotlightCard";

interface ReceiptScannerProps {
  language: LanguageCode;
  theme: ResolvedTheme;
  onScanned: (dashboard: DashboardData) => void;
}

const LINE_ITEM_DELAYS = [0.04, 0.085, 0.12, 0.15, 0.175];
const EASE_OUT_STRONG = [0.23, 1, 0.32, 1] as const;

export function ReceiptScanner({
  language,
  theme,
  onScanned,
}: ReceiptScannerProps) {
  const [dragging, setDragging] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [scanPhase, setScanPhase] = useState<"reading" | "extracting">("reading");
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewFileName, setPreviewFileName] = useState<string | null>(null);
  const [isPdf, setIsPdf] = useState(false);
  const [result, setResult] = useState<ScanReceiptResponse | null>(null);

  const prefersReduced = Boolean(useReducedMotion());
  const inputRef = useRef<HTMLInputElement | null>(null);
  const copy = UI_COPY[language] ?? UI_COPY["en-IN"];

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  async function handleFile(file: File) {
    const valid =
      file.type.startsWith("image/") ||
      file.type === "application/pdf" ||
      /\.(png|jpe?g|webp|pdf)$/i.test(file.name);
    if (!valid) {
      toast.error(copy.dropBillSub);
      return;
    }

    if (previewUrl) URL.revokeObjectURL(previewUrl);
    const pdf = file.type === "application/pdf" || /\.pdf$/i.test(file.name);
    setIsPdf(pdf);
    setPreviewFileName(file.name);
    setPreviewUrl(pdf ? null : URL.createObjectURL(file));
    setResult(null);
    setScanning(true);
    setScanPhase("reading");

    const toastId = toast.loading(copy.readingBill, { description: file.name });

    const stageTimer = window.setTimeout(() => {
      setScanPhase("extracting");
      toast.loading(copy.extractingBill, { id: toastId });
    }, 3000);

    try {
      const data = await submitReceiptScan(file, language);
      window.clearTimeout(stageTimer);
      setResult(data);
      onScanned(data.dashboard);
      toast.success(`${data.merchant} · ${formatINR(data.total)}`, {
        id: toastId,
        description: copy.categories[data.category] ?? data.category,
      });
    } catch (err) {
      window.clearTimeout(stageTimer);
      toast.error(err instanceof Error ? err.message : "Could not read receipt", {
        id: toastId,
      });
    } finally {
      setScanning(false);
    }
  }

  const stageLabel = scanPhase === "reading" ? copy.readingBill : copy.extractingBill;

  return (
    <SpotlightCard
      as="section"
      ariaLabel={copy.receiptTitle}
      theme={theme}
      tiltMax={2.4}
      spotlightTone="sage"
      className="h-full"
      innerClassName="flex flex-col border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6"
      style={{ boxShadow: "var(--shadow-card)" }}
    >
      <div className="relative z-10">
        <h2 className="font-editorial text-[23px] font-medium tracking-[-0.02em] text-[var(--text-primary)]">
          {copy.receiptTitle}
        </h2>
        <p className="mt-1 text-[13.5px] leading-[1.5] text-[var(--text-secondary)]">
          {copy.receiptSubtitle}
        </p>
      </div>

      <input
        ref={inputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,application/pdf"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (f) handleFile(f);
        }}
        className="hidden"
      />

      <button
        type="button"
        disabled={scanning}
        onClick={() => inputRef.current?.click()}
        onDragOver={(e) => {
          e.preventDefault();
          if (!scanning) setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          if (scanning) return;
          const f = e.dataTransfer.files?.[0];
          if (f) handleFile(f);
        }}
        aria-label={copy.dropBill}
        className={`dropzone-interactive pressable relative z-10 mt-5 flex min-h-[154px] flex-1 w-full cursor-pointer flex-col items-center justify-center overflow-hidden rounded-[16px] border border-dashed text-center ${
          dragging
            ? "border-[var(--accent-sage)] bg-[var(--accent-sage-soft)]"
            : scanning
            ? "border-[var(--accent-sage)] bg-[var(--bg-subtle)]"
            : "border-[var(--border-strong)] bg-[var(--bg-subtle)]/70 hover:border-[var(--accent-sage)] hover:bg-[var(--bg-subtle)]"
        }`}
      >
        {previewUrl ? (
          <img
            src={previewUrl}
            alt="Uploaded receipt preview"
            className={`max-h-[164px] w-full object-contain p-2.5 outline-1 -outline-offset-1 outline-black/10 dark:outline-white/10 transition-opacity duration-200 ${
              scanning ? "opacity-55" : "opacity-95"
            }`}
          />
        ) : isPdf && previewFileName ? (
          <div className="flex flex-col items-center gap-2 px-4 py-3">
            <div className="dropzone-icon flex h-11 w-11 items-center justify-center rounded-[12px] border border-[var(--accent-sage-border)] bg-[var(--accent-sage-soft)] text-[var(--accent-sage)]">
              <FileText className="h-5 w-5" strokeWidth={1.8} />
            </div>
            <span className="max-w-[240px] truncate font-mono text-[12.5px] font-medium text-[var(--text-primary)]">
              {previewFileName}
            </span>
            <span className="text-[12px] text-[var(--text-tertiary)]">
              {scanning ? copy.readingBill : copy.scanAnotherBill}
            </span>
          </div>
        ) : (
          <div className="flex flex-col items-center px-5 py-4">
            <div className="dropzone-icon flex h-11 w-11 items-center justify-center rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--accent-sage)]">
              <UploadCloud className="h-5 w-5" strokeWidth={1.8} />
            </div>
            <p className="mt-3 text-[14px] font-semibold text-[var(--text-primary)]">
              {copy.dropBill}
            </p>
            <p className="mt-0.5 text-[12.5px] text-[var(--text-tertiary)]">
              {copy.dropBillSub}
            </p>
          </div>
        )}

        {/* Glowing Holographic Laser-Scan Overlay */}
        <AnimatePresence>
          {scanning && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.2 }}
              className="pointer-events-none absolute inset-0 bg-gradient-to-b from-[#0F0E0C]/40 via-[#1F5E4B]/20 to-[#0F0E0C]/45"
            >
              {/* Subtle holographic scanline grid */}
              <div
                aria-hidden="true"
                className="absolute inset-0 opacity-25"
                style={{
                  backgroundImage:
                    "repeating-linear-gradient(0deg, rgba(116,211,165,0.22) 0px, rgba(116,211,165,0.22) 1px, transparent 1px, transparent 6px)",
                }}
              />

              <motion.span
                animate={{ opacity: [0.6, 1, 0.6] }}
                transition={{ duration: 1.4, repeat: Infinity, ease: "easeInOut" }}
                className="absolute left-3.5 top-3.5 h-4 w-4 rounded-tl-[4px] border-l-2 border-t-2 border-[#74D3A5]"
              />
              <motion.span
                animate={{ opacity: [0.6, 1, 0.6] }}
                transition={{ duration: 1.4, repeat: Infinity, ease: "easeInOut", delay: 0.15 }}
                className="absolute right-3.5 top-3.5 h-4 w-4 rounded-tr-[4px] border-r-2 border-t-2 border-[#74D3A5]"
              />
              <motion.span
                animate={{ opacity: [0.6, 1, 0.6] }}
                transition={{ duration: 1.4, repeat: Infinity, ease: "easeInOut", delay: 0.3 }}
                className="absolute bottom-3.5 left-3.5 h-4 w-4 rounded-bl-[4px] border-b-2 border-l-2 border-[#74D3A5]"
              />
              <motion.span
                animate={{ opacity: [0.6, 1, 0.6] }}
                transition={{ duration: 1.4, repeat: Infinity, ease: "easeInOut", delay: 0.45 }}
                className="absolute bottom-3.5 right-3.5 h-4 w-4 rounded-br-[4px] border-b-2 border-r-2 border-[#74D3A5]"
              />

              <div className="animate-laser-sweep-gpu absolute inset-x-3 top-0">
                <div className="h-[2.5px] w-full rounded-full bg-gradient-to-r from-[#52B788] via-[#E5FCEF] to-[#E5A93C] shadow-[0_0_16px_3px_rgba(82,183,136,0.95),0_0_32px_8px_rgba(31,94,75,0.5)]" />
                <div className="h-9 w-full bg-gradient-to-b from-[#52B788]/35 via-[#E5A93C]/10 to-transparent" />
              </div>

              <div className="absolute inset-x-0 bottom-3 flex justify-center">
                <div className="glass-surface inline-flex items-center gap-2 rounded-full border border-[#52B788]/50 bg-[#0F0E0C]/85 px-3.5 py-1 text-[12px] font-medium text-[#A7E9C8] backdrop-blur-md">
                  <ScanLine className="h-3.5 w-3.5 animate-pulse" strokeWidth={2} />
                  <span>{stageLabel}</span>
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </button>

      {/* Staggered Slide-In for Extracted Receipt Line Items */}
      <AnimatePresence mode="wait">
        {result && (
          <motion.div
            key={result.job_id}
            initial={{ opacity: 0, y: 10, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ type: "spring", bounce: 0, duration: 0.3 }}
            className="relative z-10 mt-4 rounded-[14px] border border-[var(--accent-sage-border)] bg-[var(--accent-sage-soft)] p-3.5"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2">
                <CheckCircle2
                  className="h-4 w-4 shrink-0 text-[var(--accent-sage)]"
                  strokeWidth={2}
                />
                <span className="truncate text-[13.5px] font-semibold text-[var(--text-primary)]">
                  {result.merchant}
                </span>
              </div>
              <span className="tabular-nums-strict shrink-0 font-mono text-[14.5px] font-semibold text-[var(--accent-sage)]">
                {formatINR(result.total)}
              </span>
            </div>

            {result.items.length > 0 && (
              <ul className="mt-2.5 divide-y divide-[var(--border-hairline)] border-t border-[var(--border-hairline)] pt-1.5">
                {result.items.slice(0, 5).map((line, i) => (
                  <motion.li
                    key={`${line.name}-${i}`}
                    initial={prefersReduced ? { opacity: 0 } : { opacity: 0, x: -8 }}
                    animate={{ opacity: 1, x: 0 }}
                    transition={{
                      delay: prefersReduced ? 0 : (LINE_ITEM_DELAYS[i] ?? 0.18),
                      duration: 0.22,
                      ease: EASE_OUT_STRONG,
                    }}
                    className="flex items-center justify-between py-1.5 text-[12.5px] text-[var(--text-secondary)]"
                  >
                    <span className="truncate pr-3">
                      {line.qty && line.qty > 1 ? `${line.qty}× ` : ""}
                      {line.name}
                    </span>
                    <span className="tabular-nums-strict shrink-0 font-mono font-medium text-[var(--text-primary)]">
                      {formatINR(Number(line.price || 0))}
                    </span>
                  </motion.li>
                ))}
              </ul>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </SpotlightCard>
  );
}
