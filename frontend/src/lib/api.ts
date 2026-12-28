import { getLocalizedErrorMessage, type SafeErrorCode } from "./errorMessages.ts";
import { UI_COPY } from "./i18n.ts";
import { isPersonalModeRequested } from "./session.ts";
import type {
  ConfirmReceiptRequestPayload,
  ConfirmReceiptResponse,
  DashboardData,
  DemoResetResponse,
  Expense,
  ExpenseListResponse,
  ExpenseReceiptDetailsResponse,
  HealthResponse,
  ImpulseCheckResponse,
  LanguageCode,
  ScanReceiptResponse,
  SpeechLanguageOption,
  TtsRetryResponse,
  VoiceCoachResponse,
  VoiceLogResponse,
} from "./types";

const API_BASE =
  (import.meta as ImportMeta & { env?: Record<string, string | undefined> }).env
    ?.VITE_API_BASE ?? "";

export const TIMEOUT_MS = {
  crud: 12_000,
  voiceAsk: 42_000,
  voiceLog: 58_000,
  impulse: 42_000,
  voiceCoach: 48_000,
  receiptScan: 95_000,
  ttsRetry: 24_000,
} as const;

export class ApiClientError extends Error {
  readonly code: SafeErrorCode;
  readonly status: number;
  readonly retryable: boolean;
  readonly retryAfterSeconds: number | null;
  readonly correlationId: string | null;
  readonly details: Record<string, unknown> | null;

  constructor(params: {
    code: SafeErrorCode;
    message: string;
    status: number;
    retryable?: boolean;
    retryAfterSeconds?: number | null;
    correlationId?: string | null;
    details?: Record<string, unknown> | null;
  }) {
    super(params.message);
    this.name = "ApiClientError";
    this.code = params.code;
    this.status = params.status;
    this.retryable = Boolean(params.retryable);
    this.retryAfterSeconds = params.retryAfterSeconds ?? null;
    this.correlationId = params.correlationId ?? null;
    this.details = params.details ?? null;
  }
}

export function createIdempotencyKey(prefix: string): string {
  const rand =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${rand}`;
}

export function formatClientError(err: unknown, language: LanguageCode): string {
  if (err instanceof ApiClientError) {
    const base = getLocalizedErrorMessage(err.code, language);
    if (
      err.code === "RATE_LIMITED" &&
      err.retryAfterSeconds !== null &&
      err.retryAfterSeconds > 0
    ) {
      const copy = UI_COPY[language] ?? UI_COPY["en-IN"];
      return `${base} ${copy.retryAfterHint(Math.ceil(err.retryAfterSeconds))}`;
    }
    return base;
  }
  return getLocalizedErrorMessage("UNKNOWN", language);
}

function mapStatusToSafeCode(status: number): SafeErrorCode {
  if (status === 401) return "SESSION_INVALID";
  if (status === 403) return "FORBIDDEN_ORIGIN";
  if (status === 404) return "NOT_FOUND";
  if (status === 409) return "DUPLICATE_REQUEST";
  if (status === 413) return "PAYLOAD_TOO_LARGE";
  if (status === 429) return "RATE_LIMITED";
  if (status === 503) return "SERVICE_NOT_CONFIGURED";
  if (status === 504) return "UPSTREAM_TIMEOUT";
  if (status >= 500) return "UPSTREAM_UNAVAILABLE";
  if (status === 400 || status === 415 || status === 422) {
    return "INVALID_INPUT";
  }
  return "UNKNOWN";
}

async function requestJson<T>(
  path: string,
  options: RequestInit & { timeoutMs?: number; idempotencyKey?: string } = {}
): Promise<T> {
  const { timeoutMs = TIMEOUT_MS.crud, idempotencyKey, signal: externalSignal, ...init } = options;

  const controller = new AbortController();
  let timedOut = false;

  const timer = window.setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      window.clearTimeout(timer);
      controller.abort();
    } else {
      externalSignal.addEventListener("abort", onExternalAbort, { once: true });
    }
  }

  const headers = new Headers(init.headers);
  if (isPersonalModeRequested()) {
    headers.set("X-Hisab-Mode", "personal");
  }
  if (idempotencyKey) {
    headers.set("X-Idempotency-Key", idempotencyKey);
  }

  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      ...init,
      credentials: API_BASE ? "include" : "same-origin",
      headers,
      signal: controller.signal,
    });
  } catch (err) {
    window.clearTimeout(timer);
    if (externalSignal) externalSignal.removeEventListener("abort", onExternalAbort);

    if (timedOut) {
      throw new ApiClientError({
        code: "REQUEST_TIMEOUT",
        message: "Request timed out",
        status: 504,
        retryable: true,
      });
    }
    if (err instanceof DOMException && err.name === "AbortError") {
      throw err;
    }
    throw new ApiClientError({
      code: "NETWORK_ERROR",
      message: "Network unavailable",
      status: 0,
      retryable: true,
    });
  } finally {
    window.clearTimeout(timer);
    if (externalSignal) externalSignal.removeEventListener("abort", onExternalAbort);
  }

  if (!res.ok) {
    let code: SafeErrorCode = mapStatusToSafeCode(res.status);
    let message = `Request failed (${res.status})`;
    let retryable = res.status === 429 || res.status >= 500;
    let retryAfterSeconds: number | null = null;
    let correlationId: string | null = res.headers.get("X-Correlation-ID");
    let details: Record<string, unknown> | null = null;

    try {
      const data = await res.json();
      if (data?.error && typeof data.error === "object") {
        if (typeof data.error.code === "string") {
          code = data.error.code as SafeErrorCode;
        }
        if (typeof data.error.message === "string") {
          message = data.error.message;
        }
        if (typeof data.error.retryable === "boolean") {
          retryable = data.error.retryable;
        }
        if (typeof data.error.retry_after_seconds === "number") {
          retryAfterSeconds = data.error.retry_after_seconds;
        }
        if (typeof data.error.correlation_id === "string") {
          correlationId = data.error.correlation_id;
        }
        if (data.error.details && typeof data.error.details === "object") {
          details = data.error.details as Record<string, unknown>;
        }
      } else if (typeof data?.detail === "string") {
        message = data.detail;
      }
    } catch {
      // Malformed non-JSON error body — keep safe mapped code
    }

    throw new ApiClientError({
      code,
      message,
      status: res.status,
      retryable,
      retryAfterSeconds,
      correlationId,
      details,
    });
  }

  try {
    return (await res.json()) as T;
  } catch {
    throw new ApiClientError({
      code: "MALFORMED_AI_RESPONSE",
      message: "Malformed server response",
      status: 502,
      retryable: true,
    });
  }
}

export async function fetchHealth(signal?: AbortSignal): Promise<HealthResponse> {
  return requestJson<HealthResponse>("/api/health", {
    timeoutMs: TIMEOUT_MS.crud,
    signal,
  });
}

export async function fetchDashboard(signal?: AbortSignal): Promise<DashboardData> {
  return requestJson<DashboardData>("/api/dashboard", {
    timeoutMs: TIMEOUT_MS.crud,
    signal,
  });
}

export async function fetchExpensesPage(
  params: {
    limit?: number;
    offset?: number;
    scope?: "all" | "current_month";
  } = {},
  signal?: AbortSignal
): Promise<ExpenseListResponse> {
  const search = new URLSearchParams();
  if (params.limit !== undefined) search.set("limit", String(params.limit));
  if (params.offset !== undefined) search.set("offset", String(params.offset));
  if (params.scope) search.set("scope", params.scope);
  return requestJson<ExpenseListResponse>(`/api/expenses?${search.toString()}`, {
    timeoutMs: TIMEOUT_MS.crud,
    signal,
  });
}

export async function createExpense(
  payload: {
    amount: number;
    category: string;
    merchant: string;
    date?: string;
    notes?: string;
    source?: string;
    language?: string;
  },
  idempotencyKey?: string
): Promise<{ expense: Expense; in_active_month: boolean; dashboard: DashboardData }> {
  return requestJson<{
    expense: Expense;
    in_active_month: boolean;
    dashboard: DashboardData;
  }>("/api/expenses", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    timeoutMs: TIMEOUT_MS.crud,
    idempotencyKey: idempotencyKey ?? createIdempotencyKey("exp"),
  });
}

export async function updateMonthlyBudget(monthly_budget: number): Promise<DashboardData> {
  return requestJson<DashboardData>("/api/budget", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ monthly_budget }),
    timeoutMs: TIMEOUT_MS.crud,
  });
}

export async function updateExpenseById(
  id: number,
  updates: {
    amount?: number;
    category?: string;
    merchant?: string;
    date?: string;
    notes?: string;
  }
): Promise<{ expense: Expense; dashboard: DashboardData }> {
  return requestJson<{ expense: Expense; dashboard: DashboardData }>(`/api/expenses/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(updates),
    timeoutMs: TIMEOUT_MS.crud,
  });
}

export async function deleteExpenseById(id: number): Promise<DashboardData> {
  return requestJson<DashboardData>(`/api/expenses/${id}`, {
    method: "DELETE",
    timeoutMs: TIMEOUT_MS.crud,
  });
}

export async function submitVoiceLog(
  audioBlob: Blob,
  language: LanguageCode,
  filename = "voice-note.wav",
  speechLanguage: SpeechLanguageOption = "auto",
  idempotencyKey?: string
): Promise<VoiceLogResponse> {
  const form = new FormData();
  form.append("file", audioBlob, filename);
  form.append("language", language);
  form.append("speech_language", speechLanguage);

  return requestJson<VoiceLogResponse>("/api/voice-log", {
    method: "POST",
    body: form,
    timeoutMs: TIMEOUT_MS.voiceLog,
    idempotencyKey: idempotencyKey ?? createIdempotencyKey("voice"),
  });
}

export async function submitVoiceAskText(
  query: string,
  language: LanguageCode,
  idempotencyKey?: string
): Promise<VoiceLogResponse> {
  return requestJson<VoiceLogResponse>("/api/voice-ask-text", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ query, language }),
    timeoutMs: TIMEOUT_MS.voiceAsk,
    idempotencyKey: idempotencyKey ?? createIdempotencyKey("ask"),
  });
}

export async function submitReceiptScan(
  file: File,
  language: LanguageCode,
  documentLanguage: SpeechLanguageOption = "auto",
  idempotencyKey?: string
): Promise<ScanReceiptResponse> {
  const form = new FormData();
  form.append("file", file, file.name);
  form.append("language", language);
  form.append("document_language", documentLanguage);

  return requestJson<ScanReceiptResponse>("/api/scan-receipt", {
    method: "POST",
    body: form,
    timeoutMs: TIMEOUT_MS.receiptScan,
    idempotencyKey: idempotencyKey ?? createIdempotencyKey("rcpt"),
  });
}

export async function confirmReceiptExpense(
  payload: ConfirmReceiptRequestPayload,
  idempotencyKey?: string
): Promise<ConfirmReceiptResponse> {
  return requestJson<ConfirmReceiptResponse>("/api/receipts/confirm", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    timeoutMs: TIMEOUT_MS.crud,
    idempotencyKey: idempotencyKey ?? createIdempotencyKey("rcpt_confirm"),
  });
}

export async function cancelReceiptDraft(draftId: string): Promise<void> {
  await requestJson<{ cancelled: boolean }>(
    `/api/receipts/drafts/${encodeURIComponent(draftId)}`,
    {
      method: "DELETE",
      timeoutMs: TIMEOUT_MS.crud,
    }
  ).catch(() => {
    // Non-fatal draft cleanup on cancel
  });
}

export async function fetchExpenseReceiptDetails(
  expenseId: number
): Promise<ExpenseReceiptDetailsResponse> {
  return requestJson<ExpenseReceiptDetailsResponse>(
    `/api/expenses/${expenseId}/receipt`,
    {
      timeoutMs: TIMEOUT_MS.crud,
    }
  );
}

export async function runImpulseCheck(
  item: string,
  price: number,
  language: LanguageCode
): Promise<ImpulseCheckResponse> {
  return requestJson<ImpulseCheckResponse>("/api/impulse-check", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ item, price, language }),
    timeoutMs: TIMEOUT_MS.impulse,
  });
}

export async function fetchVoiceCoach(
  language: LanguageCode,
  forceRefresh = false
): Promise<VoiceCoachResponse> {
  return requestJson<VoiceCoachResponse>("/api/voice-coach", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ language, force_refresh: forceRefresh }),
    timeoutMs: TIMEOUT_MS.voiceCoach,
  });
}

export async function retryTtsAudio(
  text: string,
  language: LanguageCode
): Promise<TtsRetryResponse> {
  return requestJson<TtsRetryResponse>("/api/tts-retry", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text, language }),
    timeoutMs: TIMEOUT_MS.ttsRetry,
  });
}

export async function resetDemoSession(): Promise<DemoResetResponse> {
  return requestJson<DemoResetResponse>("/api/demo/reset", {
    method: "POST",
    timeoutMs: TIMEOUT_MS.crud,
  });
}
