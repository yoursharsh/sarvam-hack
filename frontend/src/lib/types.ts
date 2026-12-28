export type LanguageCode =
  | "hi-IN"
  | "te-IN"
  | "ta-IN"
  | "kn-IN"
  | "ml-IN"
  | "bn-IN"
  | "gu-IN"
  | "mr-IN"
  | "pa-IN"
  | "od-IN"
  | "en-IN";

export type SpeechLanguageOption = "auto" | LanguageCode;

export interface LanguageOption {
  code: LanguageCode;
  native: string;
  english: string;
  samplePrompt: string;
}

export interface Expense {
  id: number;
  amount: number;
  category: string;
  merchant: string;
  date: string;
  notes: string;
  source: "voice" | "text" | "receipt" | "seed" | "manual" | string;
  language: string;
  created_at?: string;
  in_active_month?: boolean;
  receipt_item_count?: number;
}

export interface CategoryBreakdownItem {
  category: string;
  amount: number;
  count: number;
  percent: number;
}

export interface PeriodInfo {
  timezone: string;
  year: number;
  month: number;
  month_start: string;
  next_month_start: string;
  today: string;
  current_day: number;
  days_in_month: number;
  days_remaining: number;
  reset_year: number;
  reset_month: number;
  reset_day: number;
}

export type BudgetStatus =
  | "on_track"
  | "watch_pace"
  | "low_headroom"
  | "exhausted"
  | "over_budget";

export type SarvamProductId =
  | "saaras_v4"
  | "prism"
  | "sarvam_105b"
  | "mayura"
  | "sarvam_translate"
  | "bulbul_v4"
  | "doc_ai";

export interface PipelineStep {
  product_id: SarvamProductId | string;
  action_code: string;
  duration_ms: number;
  confidence?: number | null;
  detail?: string | null;
}

export interface DashboardData {
  monthly_budget: number;
  total_spent: number;
  remaining_budget: number;
  spent_percent: number;
  budget_status: BudgetStatus;
  daily_safe_allowance: number;
  avg_transaction_amount: number;
  gullak_fill_percent: number;
  projected_month_end_spend: number;
  projected_month_end_left: number;
  transaction_count: number;
  all_time_transaction_count: number;
  historical_transaction_count: number;
  category_breakdown: CategoryBreakdownItem[];
  recent_transactions: Expense[];
  period: PeriodInfo;
  is_demo_session?: boolean;
  deleted?: Expense;
}

export interface ExpenseListResponse {
  items: Expense[];
  total: number;
  limit: number;
  offset: number;
  has_more: boolean;
  scope: "all" | "current_month";
  period: PeriodInfo;
}

export interface VoiceLogExpenseResponse {
  intent: "LOG_EXPENSE";
  top_probability?: number;
  confidence?: number;
  transcript: string;
  detected_language: string;
  expense: Expense;
  dashboard: DashboardData;
  pipeline_trace?: PipelineStep[];
}

export interface QaEvidence {
  query_type: string;
  count: number;
  comparison_count?: number | null;
  period: string;
  specific_date?: string | null;
  category?: string | null;
  merchant?: string | null;
}

export interface VoiceAskResponse {
  intent: "ASK_QUESTION";
  top_probability?: number;
  confidence?: number;
  transcript: string;
  detected_language?: string;
  query_type?: string;
  evidence?: QaEvidence | null;
  answer_text: string;
  answer_english: string;
  translation_fallback?: boolean;
  translation_provider?: string;
  audio_base64: string | null;
  audio_available?: boolean;
  audio_error_code?: string | null;
  mime_type?: string | null;
  speaker: string;
  language?: string;
  pipeline_trace?: PipelineStep[];
}

export interface VoiceCorrectExpenseResponse {
  intent: "CORRECT_LAST_EXPENSE";
  top_probability?: number;
  confidence?: number;
  transcript: string;
  detected_language?: string;
  original_expense: Expense;
  expense: Expense;
  changes: Record<string, { from: string | number; to: string | number }>;
  dashboard: DashboardData;
  answer_text: string;
  answer_english: string;
  translation_fallback?: boolean;
  translation_provider?: string;
  audio_base64: string | null;
  audio_available?: boolean;
  audio_error_code?: string | null;
  mime_type?: string | null;
  speaker: string;
  language?: string;
  pipeline_trace?: PipelineStep[];
}

export interface VoiceCheckPurchaseResponse {
  intent: "CHECK_PURCHASE";
  top_probability?: number;
  confidence?: number;
  transcript: string;
  detected_language?: string;
  impulse_evaluation: ImpulseCheckResponse;
  answer_text: string;
  answer_english: string;
  translation_fallback?: boolean;
  translation_provider?: string;
  audio_base64: string | null;
  audio_available?: boolean;
  audio_error_code?: string | null;
  mime_type?: string | null;
  speaker: string;
  language?: string;
  pipeline_trace?: PipelineStep[];
}

export interface VoiceClarifyResponse {
  intent: "CLARIFY";
  clarification_reason?: string;
  candidates?: Array<{
    id: number;
    merchant: string;
    amount: number;
    category: string;
    date: string;
  }>;
  top_probability?: number;
  confidence?: number;
  transcript: string;
  detected_language?: string;
  answer_text: string;
  answer_english: string;
  translation_fallback?: boolean;
  translation_provider?: string;
  audio_base64: string | null;
  audio_available?: boolean;
  audio_error_code?: string | null;
  mime_type?: string | null;
  speaker: string;
  language?: string;
  pipeline_trace?: PipelineStep[];
}

export type VoiceLogResponse =
  | VoiceLogExpenseResponse
  | VoiceAskResponse
  | VoiceCorrectExpenseResponse
  | VoiceCheckPurchaseResponse
  | VoiceClarifyResponse;

export interface ReceiptItem {
  id?: number;
  position?: number;
  name: string;
  quantity?: number | null;
  unit_price?: number | null;
  line_total?: number | null;
  mismatch?: boolean;
}

export interface ReceiptWarning {
  code:
    | "PARTIAL_OCR_RESULT"
    | "LOW_EXTRACTION_CONFIDENCE"
    | "MISSING_MERCHANT"
    | "MISSING_DATE"
    | "PREVIOUS_MONTH_RECEIPT"
    | "NON_INR_CURRENCY"
    | "LINE_ITEM_MATH_MISMATCH"
    | "SUBTOTAL_ITEMS_MISMATCH"
    | "MISSING_GRAND_TOTAL"
    | "TOTAL_MISMATCH"
    | "POTENTIAL_DUPLICATE"
    | string;
  severity: "info" | "warning" | "error" | string;
  details?: Record<string, unknown>;
}

export interface ReceiptDuplicateCheck {
  is_potential_duplicate: boolean;
  match_reason: "same_document" | "same_transaction" | null;
  existing_expense_id: number | null;
  existing_merchant: string | null;
  existing_amount: number | null;
  existing_date: string | null;
}

export interface ExtractedReceiptData {
  merchant: string | null;
  date: string | null;
  suggested_date: string;
  date_detected: boolean;
  category: string;
  currency: string | null;
  subtotal: number | null;
  tax_total: number | null;
  discount_total: number | null;
  grand_total: number | null;
  items_sum: number | null;
  tax_mode: "tax_inclusive" | "tax_exclusive" | "no_tax" | "unknown" | string;
  notes: string;
  items: ReceiptItem[];
}

export interface ReceiptReconciliation {
  status: "matched" | "needs_review" | "mismatch" | "missing_total" | string;
  tax_mode: string;
  warnings: ReceiptWarning[];
  requires_total_input: boolean;
  has_warnings: boolean;
  was_long_receipt_windowed?: boolean;
}

export interface ScanReceiptResponse {
  status: "review_required";
  draft_id: string;
  job_id: string;
  doc_ai_status: "completed" | "partially_completed" | string;
  is_partial: boolean;
  document_language: string;
  file_sha256: string;
  detected_format: "png" | "jpeg" | "webp" | "pdf" | string;
  pdf_page_count: number | null;
  pages_processed?: number | null;
  merchant: string | null;
  category: string;
  total: number | null;
  extracted: ExtractedReceiptData;
  reconciliation: ReceiptReconciliation;
  duplicate_check: ReceiptDuplicateCheck;
  in_active_month: boolean;
  stages?: {
    validated_ms: number;
    doc_ai_submit_ms: number;
    doc_ai_poll_ms: number;
    doc_ai_download_ms: number;
    polls_count: number;
    extracted_ms: number;
    total_ms: number;
  };
  pipeline_trace?: PipelineStep[];
}

export interface ReceiptRecord {
  id: number;
  expense_id: number;
  doc_ai_job_id: string;
  doc_ai_status: string;
  currency: string;
  subtotal: number | null;
  tax_total: number | null;
  discount_total: number | null;
  grand_total: number;
  tax_mode: string;
  reconciliation_status: string;
  warning_codes: string[];
  created_at?: string;
}

export interface ConfirmReceiptRequestPayload {
  draft_id?: string | null;
  merchant: string;
  amount: number;
  category: string;
  date: string;
  notes?: string;
  language: LanguageCode;
  currency?: string | null;
  subtotal?: number | null;
  tax_total?: number | null;
  discount_total?: number | null;
  tax_mode?: string;
  items: ReceiptItem[];
  allow_duplicate?: boolean;
}

export interface ConfirmReceiptResponse {
  confirmed: boolean;
  already_confirmed: boolean;
  expense: Expense;
  receipt_record: ReceiptRecord | null;
  items: ReceiptItem[];
  in_active_month: boolean;
  dashboard: DashboardData;
}

export interface ExpenseReceiptDetailsResponse {
  receipt_record: ReceiptRecord;
  items: ReceiptItem[];
}

export type BudgetShareStatus =
  | "within_remaining"
  | "exceeds_remaining"
  | "budget_exhausted"
  | "over_budget";

export interface ImpulseCheckResponse {
  item: string;
  price: number;
  verdict: "BUY" | "WAIT" | "SKIP" | string;
  prism_verdict?: "BUY" | "WAIT" | "SKIP" | string;
  guardrail_applied?: boolean;
  guardrail_reason?: string | null;
  probabilities: Record<string, number>;
  top_probability: number;
  confidence: number;
  score: number;
  score_confidence?: number;
  score_legend: string;
  reason: string;
  reason_english: string;
  translation_fallback?: boolean;
  translation_provider?: string;
  budget_percent: number | null;
  budget_share_status: BudgetShareStatus;
  monthly_budget_percent: number;
  remaining_after: number;
  daily_safe_before?: number;
  daily_safe_after?: number;
  equivalent_safe_days?: number | null;
  exceeds_budget?: boolean;
  days_remaining?: number;
  language: string;
  pipeline_trace?: PipelineStep[];
}

export interface VoiceCoachResponse {
  language: string;
  speaker: string;
  english_text: string;
  text: string;
  translation_fallback?: boolean;
  translation_provider?: string;
  audio_base64: string | null;
  audio_available?: boolean;
  audio_error_code?: string | null;
  mime_type: string | null;
  cached?: boolean;
  revision_hash?: string;
  pipeline_trace?: PipelineStep[];
}

export interface TtsRetryResponse {
  language: string;
  speaker: string;
  audio_base64: string;
  audio_available: boolean;
  mime_type: string;
  pipeline_trace?: PipelineStep[];
}

export interface DemoResetResponse {
  reset: boolean;
  session_id: string;
  dashboard: DashboardData;
}

export interface HealthResponse {
  status: "ok" | "degraded" | "unhealthy";
  service: string;
  version: string;
  checks: {
    database: { ok: boolean; transactions?: number; error_code?: string };
    sarvam_config: { configured: boolean; missing: string[] };
  };
}
