import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { CheckCircle2, FileText, ScanLine, UploadCloud } from "lucide-react";
import { toast } from "sonner";
import { submitReceiptScan } from "../lib/api";
import { UI_COPY } from "../lib/i18n";
import { formatINR } from "../lib/languages";
import type { DashboardData, LanguageCode, ScanReceiptResponse } from "../lib/types";

interface ReceiptScannerProps {
  language: LanguageCode;
  onScanned: (dashboard: DashboardData) => void;
}

const LINE_ITEM_DELAYS = [0.04, 0.085, 0.12, 0.15, 0.175];
const EASE_OUT_STRONG = [0.23, 1, 0.32, 1] as const;

export function ReceiptScanner({ language, onScanned }: ReceiptScannerProps) {
  const [dragging, setDragging] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [stageLabel, setStageLabel] = useState("Reading your bill...");
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewFileName, setPreviewFileName] = useState<string | null>(null);
  const [isPdf, setIsPdf] = useState(false);
  const [result, setResult] = useState<ScanReceiptResponse | null>(null);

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
      toast.error("Unsupported file format", {
        description: "Upload a PNG, JPG, WEBP, or PDF receipt.",
      });
      return;
    }

    if (previewUrl) URL.revokeObjectURL(previewUrl);
    const pdf = file.type === "application/pdf" || /\.pdf$/i.test(file.name);
    setIsPdf(pdf);
    setPreviewFileName(file.name);
    setPreviewUrl(pdf ? null : URL.createObjectURL(file));
    setResult(null);
    setScanning(true);
    setStageLabel("Reading your bill...");

    const toastId = toast.loading("Scanning receipt...", {
      description: file.name,
    });

    const stageTimer = window.setTimeout(() => {
      setStageLabel("Extracting line items & total...");
      toast.loading("Extracting items & GST total...", {
        id: toastId,
        description: "Organizing merchant & amounts for your ledger",
      });
    }, 3000);

    try {
      const data = await submitReceiptScan(file, language);
      window.clearTimeout(stageTimer);
      setResult(data);
      onScanned(data.dashboard);
      toast.success(`Scanned ${data.merchant} · ${formatINR(data.total)}`, {
        id: toastId,
        description: `${data.items.length || 1} item(s) saved to ledger`,
      });
    } catch (err) {
      window.clearTimeout(stageTimer);
      toast.error("Couldn't read receipt", {
        id: toastId,
        description:
          err instanceof Error ? err.message : "Try a clearer photo or PDF of the bill",
      });
    } finally {
      setScanning(false);
    }
  }

  return (
    <section
      aria-label={copy.receiptTitle}
      className="flex flex-1 flex-col justify-between rounded-[22px] border border-white/[0.08] bg-[#090b0e] p-5 sm:p-6"
    >
      <div>
        <h2 className="font-display text-[19px] font-semibold tracking-[-0.02em] text-white">
          {copy.receiptTitle}
        </h2>
        <p className="mt-1 text-[13.5px] leading-[1.45] text-[#a5aeb8]">
          {copy.receiptSubtitle}
        </p>
      </div>

      {/* Native accessible file input + button dropzone */}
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
        className={`pressable relative mt-4 flex min-h-[184px] flex-1 w-full cursor-pointer flex-col items-center justify-center overflow-hidden rounded-[16px] border border-dashed text-center ${
          dragging
            ? "border-accent-teal bg-accent-teal/12"
            : scanning
            ? "border-accent-teal/60 bg-[#081210]"
            : "border-white/18 bg-[#10141a] hover:border-white/32 hover:bg-[#141920]"
        }`}
      >
        {/* Image or PDF preview */}
        {previewUrl ? (
          <img
            src={previewUrl}
            alt="Uploaded receipt preview"
            className={`max-h-[176px] w-full object-contain p-2.5 outline-1 -outline-offset-1 outline-white/10 transition-opacity duration-200 ${
              scanning ? "opacity-55" : "opacity-92"
            }`}
          />
        ) : isPdf && previewFileName ? (
          <div className="flex flex-col items-center gap-2 px-4">
            <div className="flex h-12 w-12 items-center justify-center rounded-[14px] border border-accent-teal/35 bg-accent-teal/12">
              <FileText className="h-6 w-6 text-accent-teal" strokeWidth={1.75} />
            </div>
            <span className="max-w-[240px] truncate font-mono text-[12.5px] text-white">
              {previewFileName}
            </span>
            <span className="text-[12px] text-[#a5aeb8]">
              {scanning ? "Reading document pages..." : "Click to scan another bill"}
            </span>
          </div>
        ) : (
          <div className="flex flex-col items-center px-5 py-4">
            <div className="flex h-11 w-11 items-center justify-center rounded-[12px] border border-white/14 bg-[#171c24]">
              <UploadCloud className="h-5 w-5 text-white" strokeWidth={1.75} />
            </div>
            <p className="mt-3 text-[13.5px] font-medium text-white">{copy.dropBill}</p>
            <p className="mt-1 text-[12px] text-[#9ea7b2]">{copy.dropBillSub}</p>
          </div>
        )}

        {/* GPU Neon Laser-Scan Overlay */}
        <AnimatePresence>
          {scanning && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.2 }}
              className="pointer-events-none absolute inset-0 bg-black/45"
            >
              <motion.span
                animate={{ opacity: [0.55, 1, 0.55] }}
                transition={{ duration: 1.4, repeat: Infinity, ease: "easeInOut" }}
                className="absolute left-3.5 top-3.5 h-4 w-4 rounded-tl-[4px] border-l-2 border-t-2 border-[#3ef7c8]"
              />
              <motion.span
                animate={{ opacity: [0.55, 1, 0.55] }}
                transition={{ duration: 1.4, repeat: Infinity, ease: "easeInOut", delay: 0.15 }}
                className="absolute right-3.5 top-3.5 h-4 w-4 rounded-tr-[4px] border-r-2 border-t-2 border-[#3ef7c8]"
              />
              <motion.span
                animate={{ opacity: [0.55, 1, 0.55] }}
                transition={{ duration: 1.4, repeat: Infinity, ease: "easeInOut", delay: 0.3 }}
                className="absolute bottom-3.5 left-3.5 h-4 w-4 rounded-bl-[4px] border-b-2 border-l-2 border-[#3ef7c8]"
              />
              <motion.span
                animate={{ opacity: [0.55, 1, 0.55] }}
                transition={{ duration: 1.4, repeat: Infinity, ease: "easeInOut", delay: 0.45 }}
                className="absolute bottom-3.5 right-3.5 h-4 w-4 rounded-br-[4px] border-b-2 border-r-2 border-[#3ef7c8]"
              />

              <div className="animate-laser-sweep-gpu absolute inset-x-3 top-0">
                <div className="h-[2px] w-full rounded-full bg-[#4effcf] shadow-[0_0_14px_3px_rgba(0,168,126,0.95),0_0_28px_8px_rgba(0,168,126,0.45)]" />
                <div className="h-7 w-full bg-gradient-to-b from-accent-teal/28 to-transparent" />
              </div>

              <div className="absolute inset-x-0 bottom-3 flex justify-center">
                <div className="glass-surface inline-flex items-center gap-2 rounded-full border border-accent-teal/45 bg-black/82 px-3.5 py-1 text-[12px] font-medium text-[#6cf4cb] backdrop-blur-md">
                  <ScanLine className="h-3.5 w-3.5 animate-pulse" strokeWidth={2} />
                  <span>{stageLabel}</span>
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </button>

      {/* Extracted Receipt Line Items */}
      <AnimatePresence mode="wait">
        {result && (
          <motion.div
            key={result.job_id}
            initial={{ opacity: 0, y: 10, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ type: "spring", bounce: 0, duration: 0.3 }}
            className="mt-3.5 rounded-[14px] border border-accent-teal/35 bg-[#0f1716] p-3.5"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2">
                <CheckCircle2 className="h-4 w-4 shrink-0 text-accent-teal" strokeWidth={2} />
                <span className="truncate text-[13.5px] font-semibold text-white">
                  {result.merchant}
                </span>
              </div>
              <span className="tabular-nums-strict shrink-0 font-mono text-[14.5px] font-semibold text-[#54f0c5]">
                {formatINR(result.total)}
              </span>
            </div>

            {result.items.length > 0 && (
              <ul className="mt-2.5 divide-y divide-white/[0.07] border-t border-white/[0.08] pt-1.5">
                {result.items.slice(0, 5).map((line, i) => (
                  <motion.li
                    key={`${line.name}-${i}`}
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{
                      delay: LINE_ITEM_DELAYS[i] ?? 0.18,
                      duration: 0.2,
                      ease: EASE_OUT_STRONG,
                    }}
                    className="flex items-center justify-between py-1.5 text-[12.5px] text-[#cfd6df]"
                  >
                    <span className="truncate pr-3">
                      {line.qty && line.qty > 1 ? `${line.qty}× ` : ""}
                      {line.name}
                    </span>
                    <span className="tabular-nums-strict shrink-0 font-mono text-white">
                      {formatINR(Number(line.price || 0))}
                    </span>
                  </motion.li>
                ))}
              </ul>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  );
}
