import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import {
  AlertCircle,
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  FileText,
  Info,
  Languages,
  Loader2,
  Receipt,
  RefreshCw,
  ScanLine,
  UploadCloud,
  X,
} from "lucide-react";
import { toast } from "sonner";
import {
  ApiClientError,
  cancelReceiptDraft,
  confirmReceiptExpense,
  createIdempotencyKey,
  formatClientError,
  submitReceiptScan,
} from "../lib/api";
import {
  generateSyntheticReceiptFile,
  getSyntheticReceiptPreviewBreakdown,
} from "../lib/demoAssets";
import { getLocalizedErrorMessage } from "../lib/errorMessages";
import { UI_COPY } from "../lib/i18n";
import {
  CATEGORIES,
  LANGUAGES,
  formatINR,
  parseLocalizedNumber,
} from "../lib/languages";
import { maskMoney } from "../lib/preferences";
import type {
  ConfirmReceiptResponse,
  DashboardData,
  LanguageCode,
  ReceiptDuplicateCheck,
  ReceiptItem,
  ScanReceiptResponse,
  SpeechLanguageOption,
} from "../lib/types";
import { PipelineDisclosure } from "./PipelineDisclosure";

interface ReceiptScannerProps {
  language: LanguageCode;
  privacyMode: boolean;
  reducedAnimation: boolean;
  activeDateIso?: string;
  resetKey?: number;
  externalSampleTriggerKey?: number;
  onConfirmed: (dashboard: DashboardData, meta: { inActiveMonth: boolean }) => void;
}

const MAX_RECEIPT_BYTES = 15 * 1024 * 1024;
const INITIAL_VISIBLE_ITEMS = 5;

async function hasValidReceiptMagicBytes(file: File): Promise<boolean> {
  try {
    const buf = await file.slice(0, 16).arrayBuffer();
    const b = new Uint8Array(buf);
    if (b.length < 4) return false;
    if (
      b.length >= 8 &&
      b[0] === 0x89 &&
      b[1] === 0x50 &&
      b[2] === 0x4e &&
      b[3] === 0x47 &&
      b[4] === 0x0d &&
      b[5] === 0x0a &&
      b[6] === 0x1a &&
      b[7] === 0x0a
    ) {
      return true;
    }
    if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) {
      return true;
    }
    if (
      b.length >= 12 &&
      b[0] === 0x52 &&
      b[1] === 0x49 &&
      b[2] === 0x46 &&
      b[3] === 0x46 &&
      b[8] === 0x57 &&
      b[9] === 0x45 &&
      b[10] === 0x42 &&
      b[11] === 0x50
    ) {
      return true;
    }
    if (
      b.length >= 5 &&
      b[0] === 0x25 &&
      b[1] === 0x50 &&
      b[2] === 0x44 &&
      b[3] === 0x46 &&
      b[4] === 0x2d
    ) {
      return true;
    }
    return false;
  } catch {
    return true;
  }
}

function formatQty(qty: number): string {
  return Number.isInteger(qty) ? String(qty) : qty.toFixed(2).replace(/\.?0+$/, "");
}

export function ReceiptScanner({
  language,
  privacyMode,
  reducedAnimation,
  activeDateIso,
  resetKey = 0,
  externalSampleTriggerKey = 0,
  onConfirmed,
}: ReceiptScannerProps) {
  const [dragging, setDragging] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [confirmError, setConfirmError] = useState<string | null>(null);

  const [documentLanguage, setDocumentLanguage] = useState<SpeechLanguageOption>("auto");
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewFileName, setPreviewFileName] = useState<string | null>(null);
  const [isPdf, setIsPdf] = useState(false);

  const [reviewDraft, setReviewDraft] = useState<ScanReceiptResponse | null>(null);
  const [confirmedResult, setConfirmedResult] = useState<{
    response: ConfirmReceiptResponse;
    pipelineTrace: ScanReceiptResponse["pipeline_trace"];
  } | null>(null);

  const [draftMerchant, setDraftMerchant] = useState("");
  const [draftAmount, setDraftAmount] = useState("");
  const [draftCategory, setDraftCategory] = useState("Shopping");
  const [draftDate, setDraftDate] = useState("");
  const [draftNotes, setDraftNotes] = useState("");
  const [draftItems, setDraftItems] = useState<ReceiptItem[]>([]);
  const [showAllReviewItems, setShowAllReviewItems] = useState(false);
  const [showAllConfirmedItems, setShowAllConfirmedItems] = useState(false);

  const [duplicateInfo, setDuplicateInfo] = useState<ReceiptDuplicateCheck | null>(null);
  const [allowDuplicate, setAllowDuplicate] = useState(false);

  const prefersReduced = Boolean(useReducedMotion()) || reducedAnimation;
  const inputRef = useRef<HTMLInputElement | null>(null);
  const lastFileRef = useRef<File | null>(null);
  const scanInFlightRef = useRef(false);
  const confirmInFlightRef = useRef(false);
  const confirmIdemKeyRef = useRef<string | null>(null);
  const lastSampleTriggerRef = useRef(externalSampleTriggerKey);
  const copy = UI_COPY[language] ?? UI_COPY["en-IN"];

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  useEffect(() => {
    if (resetKey === 0) return;
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setPreviewUrl(null);
    setPreviewFileName(null);
    setIsPdf(false);
    setReviewDraft(null);
    setConfirmedResult(null);
    setScanError(null);
    setConfirmError(null);
    setDuplicateInfo(null);
    setAllowDuplicate(false);
    lastFileRef.current = null;
    confirmIdemKeyRef.current = null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resetKey]);

  // Allow Hero quick action ("Sample receipt") to trigger real Document AI sample scan cleanly
  useEffect(() => {
    if (externalSampleTriggerKey > lastSampleTriggerRef.current) {
      lastSampleTriggerRef.current = externalSampleTriggerKey;
      handleTrySampleReceipt();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [externalSampleTriggerKey]);

  function resetToDropzone() {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setPreviewUrl(null);
    setPreviewFileName(null);
    setIsPdf(false);
    setReviewDraft(null);
    setConfirmedResult(null);
    setScanError(null);
    setConfirmError(null);
    setDuplicateInfo(null);
    setAllowDuplicate(false);
    setShowAllReviewItems(false);
    setShowAllConfirmedItems(false);
    confirmIdemKeyRef.current = null;
  }

  async function handleTrySampleReceipt() {
    if (scanInFlightRef.current || scanning || confirming) return;
    try {
      const fallbackToday = new Date().toISOString().slice(0, 10);
      const sampleFile = await generateSyntheticReceiptFile(
        activeDateIso || fallbackToday
      );
      await handleFile(sampleFile);
    } catch (err) {
      const msg = formatClientError(err, language);
      setScanError(msg);
      toast.error(msg);
    }
  }

  async function handleFile(file: File) {
    if (scanInFlightRef.current || confirming) return;

    if (file.size === 0) {
      const msg = getLocalizedErrorMessage("RECEIPT_EMPTY", language);
      setScanError(msg);
      toast.error(msg);
      return;
    }
    if (file.size > MAX_RECEIPT_BYTES) {
      const msg = getLocalizedErrorMessage("RECEIPT_TOO_LARGE", language);
      setScanError(msg);
      toast.error(msg);
      return;
    }

    const validType =
      file.type === "image/png" ||
      file.type === "image/jpeg" ||
      file.type === "image/jpg" ||
      file.type === "image/webp" ||
      file.type === "application/pdf" ||
      /\.(png|jpe?g|webp|pdf)$/i.test(file.name);
    if (!validType) {
      const msg = getLocalizedErrorMessage("RECEIPT_UNSUPPORTED_FORMAT", language);
      setScanError(msg);
      toast.error(msg);
      return;
    }

    const validSignature = await hasValidReceiptMagicBytes(file);
    if (!validSignature) {
      const msg = getLocalizedErrorMessage("RECEIPT_CORRUPT_FILE", language);
      setScanError(msg);
      toast.error(msg);
      return;
    }

    scanInFlightRef.current = true;
    lastFileRef.current = file;
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    const pdf = file.type === "application/pdf" || /\.pdf$/i.test(file.name);
    setIsPdf(pdf);
    setPreviewFileName(file.name);
    setPreviewUrl(pdf ? null : URL.createObjectURL(file));
    setReviewDraft(null);
    setConfirmedResult(null);
    setScanError(null);
    setConfirmError(null);
    setDuplicateInfo(null);
    setAllowDuplicate(false);
    setShowAllReviewItems(false);
    setScanning(true);

    const toastId = toast.loading(copy.scanningReceiptStatus, { description: file.name });

    try {
      const data = await submitReceiptScan(file, language, documentLanguage);
      const ext = data.extracted;
      setReviewDraft(data);
      setDraftMerchant(ext.merchant ?? "");
      setDraftAmount(ext.grand_total !== null ? String(ext.grand_total) : "");
      setDraftCategory(ext.category || "Shopping");
      setDraftDate(ext.suggested_date || activeDateIso || new Date().toISOString().slice(0, 10));
      setDraftNotes(ext.notes || "");
      setDraftItems(ext.items || []);
      setDuplicateInfo(
        data.duplicate_check?.is_potential_duplicate ? data.duplicate_check : null
      );
      setAllowDuplicate(false);
      confirmIdemKeyRef.current = createIdempotencyKey(`confirm_${data.draft_id}`);
      setScanError(null);

      toast.success(copy.receiptReviewTitle, {
        id: toastId,
        description:
          !privacyMode && ext.merchant && ext.grand_total !== null
            ? `${ext.merchant} · ${formatINR(ext.grand_total)}`
            : copy.receiptReviewHint,
      });
    } catch (err) {
      const msg = formatClientError(err, language);
      setScanError(msg);
      toast.error(msg, { id: toastId });
    } finally {
      setScanning(false);
      scanInFlightRef.current = false;
    }
  }

  async function handleCancelReview() {
    if (confirming) return;
    const draftId = reviewDraft?.draft_id;
    resetToDropzone();
    if (draftId) {
      cancelReceiptDraft(draftId);
    }
  }

  async function handleConfirmExpense(e: React.FormEvent) {
    e.preventDefault();
    if (!reviewDraft || confirmInFlightRef.current || confirming) return;

    const cleanMerchant = draftMerchant.trim();
    const numericAmount = parseLocalizedNumber(draftAmount);
    if (!cleanMerchant || !Number.isFinite(numericAmount) || numericAmount <= 0) {
      const msg = getLocalizedErrorMessage("INVALID_INPUT", language);
      setConfirmError(msg);
      toast.error(msg);
      return;
    }
    if (!draftDate || !/^\d{4}-\d{2}-\d{2}$/.test(draftDate)) {
      const msg = getLocalizedErrorMessage("INVALID_INPUT", language);
      setConfirmError(msg);
      toast.error(msg);
      return;
    }

    if (duplicateInfo?.is_potential_duplicate && !allowDuplicate) {
      const msg = getLocalizedErrorMessage("POTENTIAL_DUPLICATE_RECEIPT", language);
      setConfirmError(msg);
      toast.error(msg);
      return;
    }

    confirmInFlightRef.current = true;
    setConfirming(true);
    setConfirmError(null);

    const idemKey =
      confirmIdemKeyRef.current ?? createIdempotencyKey(`confirm_${reviewDraft.draft_id}`);
    confirmIdemKeyRef.current = idemKey;

    const toastId = toast.loading(copy.confirmingExpense, {
      description: privacyMode
        ? cleanMerchant
        : `${cleanMerchant} · ${formatINR(numericAmount)}`,
    });

    try {
      const res = await confirmReceiptExpense(
        {
          draft_id: reviewDraft.draft_id,
          merchant: cleanMerchant,
          amount: numericAmount,
          category: draftCategory,
          date: draftDate,
          notes: draftNotes.trim(),
          language,
          currency: reviewDraft.extracted.currency || "INR",
          subtotal: reviewDraft.extracted.subtotal,
          tax_total: reviewDraft.extracted.tax_total,
          discount_total: reviewDraft.extracted.discount_total,
          tax_mode: reviewDraft.extracted.tax_mode,
          items: draftItems,
          allow_duplicate: allowDuplicate,
        },
        idemKey
      );

      setConfirmedResult({
        response: res,
        pipelineTrace: reviewDraft.pipeline_trace,
      });
      setReviewDraft(null);
      setDuplicateInfo(null);
      setAllowDuplicate(false);
      setConfirmError(null);
      setShowAllConfirmedItems(false);

      onConfirmed(res.dashboard, { inActiveMonth: res.in_active_month });
      toast.success(
        privacyMode
          ? copy.privacyExpenseSaved
          : `${res.expense.merchant} · ${formatINR(res.expense.amount)}`,
        {
          id: toastId,
          description: copy.categories[res.expense.category] ?? res.expense.category,
        }
      );
    } catch (err) {
      if (err instanceof ApiClientError && err.code === "POTENTIAL_DUPLICATE_RECEIPT") {
        const d = err.details;
        if (d) {
          setDuplicateInfo({
            is_potential_duplicate: true,
            match_reason:
              (d.match_reason as "same_document" | "same_transaction" | null) ??
              "same_transaction",
            existing_expense_id:
              typeof d.existing_expense_id === "number" ? d.existing_expense_id : null,
            existing_merchant:
              typeof d.existing_merchant === "string" ? d.existing_merchant : null,
            existing_amount:
              typeof d.existing_amount === "number" ? d.existing_amount : null,
            existing_date:
              typeof d.existing_date === "string" ? d.existing_date : null,
          });
        }
        confirmIdemKeyRef.current = createIdempotencyKey(`confirm_override_${reviewDraft.draft_id}`);
      }
      const msg = formatClientError(err, language);
      setConfirmError(msg);
      toast.error(msg, { id: toastId });
    } finally {
      setConfirming(false);
      confirmInFlightRef.current = false;
    }
  }

  const visibleReviewItems = showAllReviewItems
    ? draftItems
    : draftItems.slice(0, INITIAL_VISIBLE_ITEMS);

  const confirmedItems = confirmedResult?.response.items ?? [];
  const visibleConfirmedItems = showAllConfirmedItems
    ? confirmedItems
    : confirmedItems.slice(0, INITIAL_VISIBLE_ITEMS);

  const canConfirm =
    Boolean(draftMerchant.trim()) &&
    Number.isFinite(parseLocalizedNumber(draftAmount)) &&
    parseLocalizedNumber(draftAmount) > 0 &&
    Boolean(draftDate) &&
    (!duplicateInfo?.is_potential_duplicate || allowDuplicate);

  const receiptPreview = getSyntheticReceiptPreviewBreakdown(2);

  return (
    <section
      id="receipt-scanner"
      aria-label={copy.receiptTitle}
      className="flex h-full flex-col rounded-[22px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 sm:p-6"
      style={{ boxShadow: "var(--shadow-card)" }}
    >
      <div className="flex flex-wrap items-start justify-between gap-2.5">
        <div className="min-w-0">
          <h2 className="font-editorial text-[22px] font-medium tracking-[-0.02em] text-[var(--text-primary)] sm:text-[23px]">
            {copy.receiptTitle}
          </h2>
          <p className="mt-1 text-[13.5px] leading-[1.5] text-[var(--text-secondary)]">
            {copy.receiptSubtitle}
          </p>
        </div>

        <div className="flex min-w-0 max-w-full flex-wrap items-center gap-1.5">
          <label className="sr-only" htmlFor="receipt-doc-lang-select">
            {copy.receiptDocLangLabel}
          </label>
          <div className="relative inline-flex max-w-full items-center">
            <Languages
              className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-[var(--text-tertiary)]"
              strokeWidth={1.9}
              aria-hidden="true"
            />
            <select
              id="receipt-doc-lang-select"
              value={documentLanguage}
              disabled={scanning || confirming}
              onChange={(e) => setDocumentLanguage(e.target.value as SpeechLanguageOption)}
              aria-label={copy.receiptDocLangLabel}
              className="h-9 max-w-full cursor-pointer appearance-none rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] py-0 pr-3 pl-7 text-[12.5px] font-medium text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] disabled:opacity-45"
            >
              <option value="auto">{copy.receiptDocLangAuto}</option>
              {LANGUAGES.map((l) => (
                <option key={l.code} value={l.code}>
                  {l.native}
                </option>
              ))}
            </select>
          </div>

          <button
            type="button"
            disabled={scanning || confirming}
            onClick={handleTrySampleReceipt}
            className="chip-lift pressable inline-flex min-h-[36px] max-w-full items-center gap-1.5 rounded-[10px] border border-[var(--accent-brand-border)] bg-[var(--accent-brand-soft)] px-3 py-1 text-left text-[12.5px] font-semibold leading-[1.25] text-[var(--accent-brand-text)] hover:border-[var(--accent-brand)] disabled:opacity-45"
          >
            <Receipt className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden="true" />
            <span className="min-w-0 break-words">{copy.trySampleReceipt}</span>
          </button>
        </div>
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

      {/* Physical Paper-Receipt Scanner Surface */}
      {!reviewDraft && (
        <button
          type="button"
          disabled={scanning || confirming}
          onClick={() => inputRef.current?.click()}
          onDragOver={(e) => {
            e.preventDefault();
            if (!scanning && !confirming) setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            if (scanning || confirming) return;
            const f = e.dataTransfer.files?.[0];
            if (f) handleFile(f);
          }}
          aria-label={copy.dropBill}
          className={`dropzone-interactive group pressable relative mt-5 flex min-h-[208px] w-full flex-1 cursor-pointer flex-col items-center justify-center overflow-hidden rounded-[18px] border p-4 text-center transition-colors ${
            dragging
              ? "border-[var(--accent-brand)] bg-[var(--accent-brand-soft)]"
              : scanning
              ? "border-[var(--accent-sage)] bg-[var(--bg-subtle)]"
              : "border-[var(--border-strong)]/60 bg-[var(--bg-subtle)]/80 hover:border-[var(--border-strong)] hover:bg-[var(--bg-subtle)]"
          }`}
        >
          {previewUrl ? (
            <div className="flex w-full min-w-0 flex-col items-center gap-2">
              <img
                src={previewUrl}
                alt={copy.receiptPreviewAlt}
                className={`max-h-[168px] w-full rounded-[10px] border border-[var(--border-hairline)] object-contain transition-opacity duration-200 ${
                  scanning ? "opacity-60" : "opacity-95"
                }`}
              />
              {previewFileName && (
                <span
                  title={previewFileName}
                  className="w-full max-w-full truncate px-2 font-mono text-[11.5px] text-[var(--text-tertiary)]"
                >
                  {previewFileName}
                </span>
              )}
            </div>
          ) : isPdf && previewFileName ? (
            <div className="flex w-full min-w-0 flex-col items-center gap-2 px-4 py-3">
              <div className="dropzone-icon flex h-11 w-11 items-center justify-center rounded-[12px] border border-[var(--accent-brand-border)] bg-[var(--accent-brand-soft)] text-[var(--accent-brand)]">
                <FileText className="h-5 w-5" strokeWidth={1.8} />
              </div>
              <span
                title={previewFileName}
                className="w-full max-w-full truncate font-mono text-[12.5px] font-medium text-[var(--text-primary)]"
              >
                {previewFileName}
              </span>
              <span className="text-[12px] text-[var(--text-tertiary)]">
                {scanning ? copy.scanningReceiptStatus : copy.scanAnotherBill}
              </span>
            </div>
          ) : (
            /* Tactile Paper-Receipt Empty State (Mathematically Reconciled Synthetic Thermal Invoice) */
            <div className="flex w-full flex-col items-center justify-center gap-4 sm:flex-row sm:gap-5">
              {/* Handcrafted Paper Receipt Miniature — derived directly from SYNTHETIC_RECEIPT_DATA */}
              <div
                aria-hidden="true"
                className="w-[172px] shrink-0 select-none text-left transition-transform duration-200 group-hover:-translate-y-0.5"
              >
                <div className="paper-receipt-sheet rounded-t-[10px] px-3 pt-2.5 pb-2">
                  {/* Folded Corner Accent */}
                  <span
                    className="pointer-events-none absolute top-0 right-0 h-3.5 w-3.5 rounded-bl-[4px] border-b border-l border-[var(--border-hairline)] bg-[var(--bg-subtle)]"
                  />
                  <div className="text-[9.5px] font-semibold tracking-[0.05em] text-[var(--text-tertiary)] uppercase">
                    {copy.sampleReceiptPreviewLabel}
                  </div>
                  <div className="mt-1 truncate font-mono text-[10.5px] font-semibold text-[var(--text-primary)]">
                    {receiptPreview.merchant}
                  </div>
                  <div className="my-1.5 border-t border-dashed border-[var(--border-strong)]" />
                  <div className="space-y-1 font-mono text-[10px] text-[var(--text-secondary)]">
                    {receiptPreview.visibleItems.map((row) => (
                      <div key={row.name} className="flex items-center justify-between gap-1.5">
                        <span className="truncate">{row.name}</span>
                        <span className="tabular-nums-strict shrink-0">
                          {maskMoney(formatINR(row.lineTotal), privacyMode)}
                        </span>
                      </div>
                    ))}
                    {receiptPreview.remainingCount > 0 && (
                      <div className="flex items-center justify-between gap-1.5 text-[var(--text-tertiary)]">
                        <span className="truncate">
                          {copy.receiptMoreItems(receiptPreview.remainingCount)}
                        </span>
                        <span className="tabular-nums-strict shrink-0">
                          {maskMoney(formatINR(receiptPreview.remainingSum), privacyMode)}
                        </span>
                      </div>
                    )}
                    {receiptPreview.taxTotal > 0 && (
                      <div className="flex items-center justify-between gap-1.5 text-[var(--text-tertiary)]">
                        <span className="truncate">{copy.receiptTaxLabel}</span>
                        <span className="tabular-nums-strict shrink-0">
                          {maskMoney(formatINR(receiptPreview.taxTotal), privacyMode)}
                        </span>
                      </div>
                    )}
                  </div>
                  <div className="my-1.5 border-t border-dashed border-[var(--border-strong)]" />
                  <div className="flex items-center justify-between font-mono text-[11px] font-bold text-[var(--text-primary)]">
                    <span>{copy.receiptGrandTotalLabel}</span>
                    <span className="tabular-nums-strict">
                      {maskMoney(formatINR(receiptPreview.grandTotal), privacyMode)}
                    </span>
                  </div>
                </div>
                <div className="paper-receipt-serrated" />
              </div>

              {/* Dropzone Invitation Copy */}
              <div className="flex min-w-0 flex-col items-center sm:items-start sm:text-left">
                <div className="dropzone-icon flex h-10 w-10 items-center justify-center rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--accent-brand)]">
                  <UploadCloud className="h-4.5 w-4.5" strokeWidth={1.85} />
                </div>
                <p className="mt-2.5 text-[14.5px] font-semibold text-[var(--text-primary)]">
                  {copy.dropBill}
                </p>
                <p className="mt-0.5 text-[13px] leading-[1.45] text-[var(--text-tertiary)]">
                  {copy.dropBillSub}
                </p>
              </div>
            </div>
          )}

          {/* Controlled Reduced-Motion-Safe Document Scan Overlay */}
          <AnimatePresence>
            {scanning && (
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: prefersReduced ? 0 : 0.18 }}
                style={{
                  background:
                    "linear-gradient(to bottom, var(--scan-scrim-top), var(--scan-scrim-mid), var(--scan-scrim-top))",
                }}
                className="pointer-events-none absolute inset-0"
              >
                <div className="animate-laser-sweep-gpu absolute inset-x-3 top-0">
                  <div
                    className="h-[2px] w-full rounded-full"
                    style={{
                      background:
                        "linear-gradient(to right, transparent, var(--accent-sage), var(--accent-ochre), transparent)",
                    }}
                  />
                  <div
                    className="h-7 w-full"
                    style={{
                      background:
                        "linear-gradient(to bottom, var(--accent-sage-soft), transparent)",
                    }}
                  />
                </div>

                <div className="absolute inset-x-0 bottom-3 flex justify-center px-3">
                  <div
                    role="status"
                    aria-live="polite"
                    style={{
                      backgroundColor: "var(--scan-pill-bg)",
                      color: "var(--scan-pill-fg)",
                    }}
                    className="glass-surface inline-flex max-w-full items-center gap-2 rounded-full border border-[var(--accent-sage-border)] px-3.5 py-1 text-[12px] font-medium backdrop-blur-md"
                  >
                    <ScanLine
                      className={`h-3.5 w-3.5 shrink-0 ${
                        prefersReduced ? "" : "motion-safe:animate-pulse"
                      }`}
                      strokeWidth={2}
                    />
                    <span className="truncate">{copy.scanningReceiptStatus}</span>
                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </button>
      )}

      {/* Inline Scan Failure Recovery Strip */}
      <AnimatePresence>
        {scanError && !scanning && (
          <motion.div
            role="alert"
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: prefersReduced ? 0 : 0.18 }}
            className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-[14px] border border-[var(--accent-terracotta-border)] bg-[var(--accent-terracotta-soft)] px-3.5 py-2.5 text-[12.5px] text-[var(--accent-terracotta-text)]"
          >
            <div className="flex min-w-0 items-center gap-2">
              <AlertCircle className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden="true" />
              <span className="break-words font-medium">{scanError}</span>
            </div>
            {lastFileRef.current && (
              <button
                type="button"
                onClick={() => {
                  if (lastFileRef.current) handleFile(lastFileRef.current);
                }}
                className="pressable inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border border-[var(--accent-terracotta-border)] bg-[var(--bg-surface)] px-3 text-[12px] font-semibold text-[var(--accent-terracotta-text)] hover:opacity-90"
              >
                <RefreshCw className="h-3 w-3" strokeWidth={2.2} aria-hidden="true" />
                <span>{copy.retry}</span>
              </button>
            )}
          </motion.div>
        )}
      </AnimatePresence>

      {/* STEP 2: Paper-Receipt Reconciliation & Confirmation Sheet */}
      <AnimatePresence mode="wait">
        {reviewDraft && (
          <motion.form
            key={`review-${reviewDraft.draft_id}`}
            onSubmit={handleConfirmExpense}
            initial={prefersReduced ? { opacity: 0 } : { opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={prefersReduced ? { opacity: 0 } : { opacity: 0, y: -6 }}
            transition={{ type: "spring", bounce: 0, duration: 0.28 }}
            className="mt-4 flex flex-col"
          >
            <div className="paper-receipt-sheet flex flex-col gap-3.5 rounded-t-[16px] p-4">
              <div className="flex items-start justify-between gap-3">
                <div className="flex min-w-0 items-center gap-3">
                  {previewUrl ? (
                    <img
                      src={previewUrl}
                      alt={copy.receiptPreviewAlt}
                      className="h-12 w-12 shrink-0 rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] object-cover"
                    />
                  ) : (
                    <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-[10px] border border-[var(--accent-brand-border)] bg-[var(--accent-brand-soft)] text-[var(--accent-brand)]">
                      <FileText className="h-5 w-5" strokeWidth={1.85} aria-hidden="true" />
                    </div>
                  )}
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <h3 className="text-[14.5px] font-semibold text-[var(--text-primary)]">
                        {copy.receiptReviewTitle}
                      </h3>
                      {reviewDraft.is_partial && (
                        <span className="inline-flex items-center gap-1 rounded-full border border-[var(--accent-ochre-border)] bg-[var(--accent-ochre-soft)] px-2 py-0.5 text-[10.5px] font-semibold text-[var(--accent-ochre-text)]">
                          <AlertTriangle className="h-3 w-3" strokeWidth={2} aria-hidden="true" />
                          <span>{copy.receiptPartialBadge}</span>
                        </span>
                      )}
                    </div>
                    <p className="mt-0.5 truncate text-[12px] text-[var(--text-secondary)]">
                      {previewFileName || copy.receiptReviewHint}
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  disabled={confirming}
                  onClick={handleCancelReview}
                  aria-label={copy.cancel}
                  className="pressable flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[var(--text-tertiary)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]"
                >
                  <X className="h-4 w-4" strokeWidth={2} />
                </button>
              </div>

              {reviewDraft.reconciliation.warnings.length > 0 && (
                <ul className="space-y-1.5" aria-label={copy.receiptReviewTitle}>
                  {reviewDraft.reconciliation.warnings.map((w) => {
                    const isErr = w.severity === "error";
                    const isInfo = w.severity === "info";
                    const toneClass = isErr
                      ? "border-[var(--accent-terracotta-border)] bg-[var(--accent-terracotta-soft)] text-[var(--accent-terracotta-text)]"
                      : isInfo
                      ? "border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)]"
                      : "border-[var(--accent-ochre-border)] bg-[var(--accent-ochre-soft)] text-[var(--accent-ochre-text)]";
                    const IconComp = isErr ? AlertCircle : isInfo ? Info : AlertTriangle;
                    const text = copy.receiptWarnings[w.code] ?? w.code;

                    return (
                      <li
                        key={w.code}
                        className={`flex items-start gap-2 rounded-[11px] border px-3 py-2 text-[12px] leading-[1.45] ${toneClass}`}
                      >
                        <IconComp
                          className="mt-0.5 h-3.5 w-3.5 shrink-0"
                          strokeWidth={2}
                          aria-hidden="true"
                        />
                        <span className="min-w-0 break-words font-medium">{text}</span>
                      </li>
                    );
                  })}
                </ul>
              )}

              {duplicateInfo?.is_potential_duplicate && (
                <div className="rounded-[12px] border border-[var(--accent-ochre-border)] bg-[var(--accent-ochre-soft)] p-3 text-[12px] text-[var(--accent-ochre-text)]">
                  {duplicateInfo.existing_merchant && duplicateInfo.existing_amount !== null && (
                    <p className="font-semibold">
                      {duplicateInfo.existing_merchant} ·{" "}
                      <span className="tabular-nums-strict font-mono">
                        {maskMoney(formatINR(duplicateInfo.existing_amount), privacyMode)}
                      </span>
                      {duplicateInfo.existing_date ? ` · ${duplicateInfo.existing_date}` : ""}
                    </p>
                  )}
                  <label className="mt-2 flex cursor-pointer items-start gap-2">
                    <input
                      type="checkbox"
                      checked={allowDuplicate}
                      onChange={(e) => {
                        setAllowDuplicate(e.target.checked);
                        setConfirmError(null);
                      }}
                      className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--accent-brand)]"
                    />
                    <span className="font-medium leading-[1.4]">
                      {copy.receiptDuplicateOverride}
                    </span>
                  </label>
                </div>
              )}

              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-12">
                <div className="sm:col-span-7">
                  <label
                    htmlFor="receipt-review-merchant"
                    className="mb-1 block text-[11px] font-medium text-[var(--text-tertiary)]"
                  >
                    {copy.merchantLabel}
                  </label>
                  <input
                    id="receipt-review-merchant"
                    type="text"
                    required
                    value={draftMerchant}
                    onChange={(e) => {
                      setDraftMerchant(e.target.value);
                      setConfirmError(null);
                    }}
                    className="h-9 w-full rounded-[9px] border border-[var(--border-input)] bg-[var(--bg-surface)] px-2.5 text-base text-[var(--text-primary)] outline-none focus-visible:border-[var(--accent-brand)] sm:text-[13px]"
                  />
                </div>

                <div className="sm:col-span-5">
                  <label
                    htmlFor="receipt-review-amount"
                    className="mb-1 block text-[11px] font-medium text-[var(--text-tertiary)]"
                  >
                    {copy.receiptGrandTotalLabel} (₹)
                  </label>
                  <input
                    id="receipt-review-amount"
                    type="text"
                    inputMode="decimal"
                    required
                    placeholder={copy.receiptMissingTotalHint}
                    value={draftAmount}
                    onChange={(e) => {
                      setDraftAmount(e.target.value);
                      setConfirmError(null);
                    }}
                    aria-invalid={reviewDraft.reconciliation.requires_total_input && !draftAmount}
                    className={`tabular-nums-strict h-9 w-full rounded-[9px] border bg-[var(--bg-surface)] px-2.5 font-mono text-base font-semibold text-[var(--text-primary)] outline-none focus-visible:border-[var(--accent-brand)] sm:text-[13.5px] ${
                      reviewDraft.reconciliation.requires_total_input && !draftAmount
                        ? "border-[var(--accent-terracotta-border)]"
                        : "border-[var(--border-input)]"
                    }`}
                  />
                </div>

                <div className="sm:col-span-6">
                  <label
                    htmlFor="receipt-review-category"
                    className="mb-1 block text-[11px] font-medium text-[var(--text-tertiary)]"
                  >
                    {copy.categoryLabel}
                  </label>
                  <select
                    id="receipt-review-category"
                    value={draftCategory}
                    onChange={(e) => setDraftCategory(e.target.value)}
                    className="h-9 w-full rounded-[9px] border border-[var(--border-input)] bg-[var(--bg-surface)] px-2 text-base text-[var(--text-primary)] outline-none focus-visible:border-[var(--accent-brand)] sm:text-[13px]"
                  >
                    {CATEGORIES.map((cat) => (
                      <option key={cat} value={cat}>
                        {copy.categories[cat] ?? cat}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="sm:col-span-6">
                  <label
                    htmlFor="receipt-review-date"
                    className="mb-1 block text-[11px] font-medium text-[var(--text-tertiary)]"
                  >
                    {copy.dateLabel}
                  </label>
                  <input
                    id="receipt-review-date"
                    type="date"
                    required
                    value={draftDate}
                    onChange={(e) => {
                      setDraftDate(e.target.value);
                      setConfirmError(null);
                    }}
                    className="tabular-nums-strict h-9 w-full rounded-[9px] border border-[var(--border-input)] bg-[var(--bg-surface)] px-2 font-mono text-base text-[var(--text-primary)] outline-none focus-visible:border-[var(--accent-brand)] sm:text-[12.5px]"
                  />
                </div>

                <div className="sm:col-span-12">
                  <label
                    htmlFor="receipt-review-notes"
                    className="mb-1 block text-[11px] font-medium text-[var(--text-tertiary)]"
                  >
                    {copy.notesLabel}
                  </label>
                  <input
                    id="receipt-review-notes"
                    type="text"
                    value={draftNotes}
                    onChange={(e) => setDraftNotes(e.target.value)}
                    className="h-9 w-full rounded-[9px] border border-[var(--border-input)] bg-[var(--bg-surface)] px-2.5 text-base text-[var(--text-primary)] outline-none focus-visible:border-[var(--accent-brand)] sm:text-[13px]"
                  />
                </div>
              </div>

              {(reviewDraft.extracted.subtotal !== null ||
                reviewDraft.extracted.tax_total !== null ||
                reviewDraft.extracted.discount_total !== null) && (
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 border-y border-dashed border-[var(--border-strong)] py-2 text-[12px]">
                  {reviewDraft.extracted.subtotal !== null && (
                    <span className="text-[var(--text-secondary)]">
                      {copy.receiptSubtotalLabel}:{" "}
                      <strong className="tabular-nums-strict font-mono text-[var(--text-primary)]">
                        {maskMoney(formatINR(reviewDraft.extracted.subtotal), privacyMode)}
                      </strong>
                    </span>
                  )}
                  {reviewDraft.extracted.tax_total !== null &&
                    reviewDraft.extracted.tax_total > 0 && (
                      <span className="inline-flex items-center gap-1.5 text-[var(--text-secondary)]">
                        <span>
                          {copy.receiptTaxLabel}:{" "}
                          <strong className="tabular-nums-strict font-mono text-[var(--text-primary)]">
                            {maskMoney(formatINR(reviewDraft.extracted.tax_total), privacyMode)}
                          </strong>
                        </span>
                        {(reviewDraft.extracted.tax_mode === "tax_inclusive" ||
                          reviewDraft.extracted.tax_mode === "tax_exclusive") && (
                          <span className="rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-1.5 py-0.2 text-[10px] font-medium text-[var(--text-tertiary)]">
                            {reviewDraft.extracted.tax_mode === "tax_inclusive"
                              ? copy.receiptTaxInclusiveTag
                              : copy.receiptTaxExclusiveTag}
                          </span>
                        )}
                      </span>
                    )}
                  {reviewDraft.extracted.discount_total !== null &&
                    reviewDraft.extracted.discount_total > 0 && (
                      <span className="text-[var(--accent-sage)]">
                        {copy.receiptDiscountLabel}:{" "}
                        <strong className="tabular-nums-strict font-mono">
                          -{maskMoney(formatINR(reviewDraft.extracted.discount_total), privacyMode)}
                        </strong>
                      </span>
                    )}
                </div>
              )}

              {draftItems.length > 0 && (
                <div>
                  <div className="flex items-center justify-between gap-2 pb-1.5">
                    <span className="text-[11.5px] font-semibold text-[var(--text-secondary)]">
                      {copy.receiptItemsCount(draftItems.length)}
                    </span>
                    {draftItems.length > INITIAL_VISIBLE_ITEMS && (
                      <button
                        type="button"
                        aria-expanded={showAllReviewItems}
                        onClick={() => setShowAllReviewItems((v) => !v)}
                        className="inline-flex items-center gap-1 text-[11.5px] font-semibold text-[var(--accent-brand-text)] hover:opacity-85"
                      >
                        <span>
                          {showAllReviewItems
                            ? copy.hideExtraItems
                            : copy.showAllItems(draftItems.length)}
                        </span>
                        {showAllReviewItems ? (
                          <ChevronUp className="h-3.5 w-3.5" strokeWidth={2} />
                        ) : (
                          <ChevronDown className="h-3.5 w-3.5" strokeWidth={2} />
                        )}
                      </button>
                    )}
                  </div>

                  <ul className="divide-y divide-dashed divide-[var(--border-hairline)] border-t border-dashed border-[var(--border-hairline)]">
                    {visibleReviewItems.map((line, idx) => (
                      <li
                        key={`${line.name}-${idx}`}
                        className="flex items-baseline justify-between gap-2 py-1.5 text-[12.5px]"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="break-words font-medium text-[var(--text-primary)]">
                              {line.name}
                            </span>
                            {line.mismatch && (
                              <span className="rounded-full border border-[var(--accent-ochre-border)] bg-[var(--accent-ochre-soft)] px-1.5 py-0.2 text-[10px] font-semibold text-[var(--accent-ochre-text)]">
                                {copy.receiptItemMismatchTag}
                              </span>
                            )}
                          </div>
                          {line.quantity != null && line.unit_price != null && (
                            <div className="tabular-nums-strict font-mono text-[11px] text-[var(--text-tertiary)]">
                              {formatQty(line.quantity)} ×{" "}
                              {maskMoney(formatINR(line.unit_price), privacyMode)}
                            </div>
                          )}
                        </div>
                        <span className="tabular-nums-strict shrink-0 font-mono font-medium text-[var(--text-primary)]">
                          {line.line_total != null
                            ? maskMoney(formatINR(line.line_total), privacyMode)
                            : "—"}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {confirmError && (
                <div
                  role="alert"
                  className="flex items-center gap-2 rounded-[10px] border border-[var(--accent-terracotta-border)] bg-[var(--accent-terracotta-soft)] px-3 py-2 text-[12px] font-medium text-[var(--accent-terracotta-text)]"
                >
                  <AlertCircle className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden="true" />
                  <span>{confirmError}</span>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  disabled={confirming}
                  onClick={handleCancelReview}
                  className="pressable inline-flex h-10 items-center gap-1.5 rounded-[11px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 text-[13px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-45"
                >
                  <X className="h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" />
                  <span>{copy.cancel}</span>
                </button>
                <button
                  type="submit"
                  disabled={confirming || !canConfirm}
                  className="chip-lift pressable inline-flex h-10 items-center gap-1.5 rounded-[11px] bg-[var(--btn-primary-bg)] px-4.5 text-[13px] font-semibold text-[var(--btn-primary-fg)] hover:bg-[var(--btn-primary-bg-hover)] disabled:opacity-45"
                >
                  {confirming ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={2.2} />
                  ) : (
                    <Check className="h-3.5 w-3.5" strokeWidth={2.3} aria-hidden="true" />
                  )}
                  <span>
                    {confirming
                      ? copy.confirmingExpense
                      : duplicateInfo?.is_potential_duplicate && allowDuplicate
                      ? copy.confirmAnyway
                      : copy.confirmExpense}
                  </span>
                </button>
              </div>

              <PipelineDisclosure steps={reviewDraft.pipeline_trace} language={language} />
            </div>
            <div className="paper-receipt-serrated" aria-hidden="true" />
          </motion.form>
        )}

        {/* Confirmed Receipt Summary */}
        {!reviewDraft && confirmedResult && (
          <motion.div
            key={`confirmed-${confirmedResult.response.expense.id}`}
            initial={prefersReduced ? { opacity: 0 } : { opacity: 0, y: 8, scale: 0.99 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ type: "spring", bounce: 0, duration: 0.28 }}
            className="mt-4 rounded-[14px] border border-[var(--accent-sage-border)] bg-[var(--accent-sage-soft)] p-3.5"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2">
                <CheckCircle2
                  className="h-4 w-4 shrink-0 text-[var(--accent-sage)]"
                  strokeWidth={2}
                  aria-hidden="true"
                />
                <div className="min-w-0">
                  <div className="truncate text-[13.5px] font-semibold text-[var(--text-primary)]">
                    {confirmedResult.response.expense.merchant}
                  </div>
                  <div className="text-[11.5px] text-[var(--text-secondary)]">
                    {copy.receiptConfirmedTitle} ·{" "}
                    {copy.categories[confirmedResult.response.expense.category] ??
                      confirmedResult.response.expense.category}
                  </div>
                </div>
              </div>
              <span className="tabular-nums-strict shrink-0 font-mono text-[14.5px] font-semibold text-[var(--accent-sage)]">
                {maskMoney(formatINR(confirmedResult.response.expense.amount), privacyMode)}
              </span>
            </div>

            {confirmedItems.length > 0 && (
              <div className="mt-2.5 border-t border-[var(--border-hairline)] pt-2">
                <ul className="divide-y divide-[var(--border-hairline)]">
                  {visibleConfirmedItems.map((line, i) => (
                    <li
                      key={`${line.name}-${i}`}
                      className="flex items-center justify-between gap-2 py-1 text-[12.5px] text-[var(--text-secondary)]"
                    >
                      <span className="truncate pr-2">
                        {line.quantity != null && line.quantity > 1
                          ? `${formatQty(line.quantity)}× `
                          : ""}
                        {line.name}
                      </span>
                      <span className="tabular-nums-strict shrink-0 font-mono font-medium text-[var(--text-primary)]">
                        {line.line_total != null
                          ? maskMoney(formatINR(line.line_total), privacyMode)
                          : "—"}
                      </span>
                    </li>
                  ))}
                </ul>
                {confirmedItems.length > INITIAL_VISIBLE_ITEMS && (
                  <button
                    type="button"
                    aria-expanded={showAllConfirmedItems}
                    onClick={() => setShowAllConfirmedItems((v) => !v)}
                    className="mt-1.5 inline-flex items-center gap-1 text-[11.5px] font-semibold text-[var(--accent-sage)] hover:opacity-85"
                  >
                    <span>
                      {showAllConfirmedItems
                        ? copy.hideExtraItems
                        : copy.showAllItems(confirmedItems.length)}
                    </span>
                    {showAllConfirmedItems ? (
                      <ChevronUp className="h-3.5 w-3.5" strokeWidth={2} />
                    ) : (
                      <ChevronDown className="h-3.5 w-3.5" strokeWidth={2} />
                    )}
                  </button>
                )}
              </div>
            )}

            <PipelineDisclosure steps={confirmedResult.pipelineTrace} language={language} />
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  );
}
