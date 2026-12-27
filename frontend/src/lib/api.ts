import type {
  DashboardData,
  ImpulseCheckResponse,
  LanguageCode,
  ScanReceiptResponse,
  VoiceCoachResponse,
  VoiceLogResponse,
} from "./types";

const API_BASE = import.meta.env.VITE_API_BASE ?? "";

async function handleResponse<T>(res: Response): Promise<T> {
  if (!res.ok) {
    let message = `Request failed (${res.status})`;
    try {
      const data = await res.json();
      if (data?.detail) {
        message = typeof data.detail === "string" ? data.detail : JSON.stringify(data.detail);
      }
    } catch {
      const txt = await res.text().catch(() => "");
      if (txt) message = txt;
    }
    throw new Error(message);
  }
  return res.json() as Promise<T>;
}

export async function fetchDashboard(): Promise<DashboardData> {
  const res = await fetch(`${API_BASE}/api/dashboard`);
  return handleResponse<DashboardData>(res);
}

export async function updateMonthlyBudget(monthly_budget: number): Promise<DashboardData> {
  const res = await fetch(`${API_BASE}/api/budget`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ monthly_budget }),
  });
  return handleResponse<DashboardData>(res);
}

export async function updateExpenseById(
  id: number,
  updates: { amount?: number; category?: string; merchant?: string; notes?: string }
): Promise<{ expense: import("./types").Expense; dashboard: DashboardData }> {
  const res = await fetch(`${API_BASE}/api/expenses/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(updates),
  });
  return handleResponse<{ expense: import("./types").Expense; dashboard: DashboardData }>(res);
}

export async function deleteExpenseById(id: number): Promise<DashboardData> {
  const res = await fetch(`${API_BASE}/api/expenses/${id}`, {
    method: "DELETE",
  });
  return handleResponse<DashboardData>(res);
}

export async function submitVoiceLog(
  audioBlob: Blob,
  language: LanguageCode,
  filename = "voice-note.wav"
): Promise<VoiceLogResponse> {
  const form = new FormData();
  form.append("file", audioBlob, filename);
  form.append("language", language);

  const res = await fetch(`${API_BASE}/api/voice-log`, {
    method: "POST",
    body: form,
  });
  return handleResponse<VoiceLogResponse>(res);
}

export async function submitVoiceAskText(
  query: string,
  language: LanguageCode
): Promise<VoiceLogResponse> {
  const res = await fetch(`${API_BASE}/api/voice-ask-text`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ query, language }),
  });
  return handleResponse<VoiceLogResponse>(res);
}

export async function submitReceiptScan(
  file: File,
  language: LanguageCode
): Promise<ScanReceiptResponse> {
  const form = new FormData();
  form.append("file", file, file.name);
  form.append("language", language);

  const res = await fetch(`${API_BASE}/api/scan-receipt`, {
    method: "POST",
    body: form,
  });
  return handleResponse<ScanReceiptResponse>(res);
}

export async function runImpulseCheck(
  item: string,
  price: number,
  language: LanguageCode
): Promise<ImpulseCheckResponse> {
  const res = await fetch(`${API_BASE}/api/impulse-check`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ item, price, language }),
  });
  return handleResponse<ImpulseCheckResponse>(res);
}

export async function fetchVoiceCoach(
  language: LanguageCode
): Promise<VoiceCoachResponse> {
  const res = await fetch(`${API_BASE}/api/voice-coach`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ language }),
  });
  return handleResponse<VoiceCoachResponse>(res);
}
