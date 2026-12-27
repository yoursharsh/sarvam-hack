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
  source: "voice" | "receipt" | "seed" | "manual" | string;
  language: string;
  created_at?: string;
}

export interface CategoryBreakdownItem {
  category: string;
  amount: number;
  count: number;
  percent: number;
}

export interface DashboardData {
  monthly_budget: number;
  total_spent: number;
  remaining_budget: number;
  spent_percent: number;
  transaction_count: number;
  category_breakdown: CategoryBreakdownItem[];
  recent_transactions: Expense[];
}

export interface VoiceLogExpenseResponse {
  intent: "LOG_EXPENSE";
  confidence?: number;
  transcript: string;
  detected_language: string;
  expense: Expense;
  dashboard: DashboardData;
}

export interface VoiceAskResponse {
  intent: "ASK_QUESTION";
  confidence?: number;
  transcript: string;
  detected_language?: string;
  answer_text: string;
  answer_english: string;
  audio_base64: string;
  mime_type?: string;
  speaker: string;
  language?: string;
}

export type VoiceLogResponse = VoiceLogExpenseResponse | VoiceAskResponse;

export interface ReceiptItem {
  name: string;
  qty?: number;
  price: number;
}

export interface ScanReceiptResponse {
  job_id: string;
  merchant: string;
  category: string;
  total: number;
  items: ReceiptItem[];
  raw_markdown: string;
  expense: Expense;
  dashboard: DashboardData;
}

export interface ImpulseCheckResponse {
  item: string;
  price: number;
  verdict: "BUY" | "WAIT" | "SKIP" | string;
  probabilities: Record<string, number>;
  top_probability: number;
  confidence: number;
  score: number;
  score_legend: string;
  reason: string;
  reason_english: string;
  budget_percent: number;
  remaining_after: number;
  language: string;
}

export interface VoiceCoachResponse {
  language: string;
  speaker: string;
  english_text: string;
  text: string;
  audio_base64: string;
  mime_type: string;
}
