import io
import json
import os
import re
import sqlite3
import time
import zipfile
from datetime import date, timedelta
from pathlib import Path
from typing import Any, Dict, List, Optional

import httpx
from dotenv import load_dotenv
from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field
from sarvamai import SarvamAI

# Load SARVAM_API_KEY from project root .env
ROOT_DIR = Path(__file__).resolve().parent.parent
load_dotenv(ROOT_DIR / ".env")

SARVAM_API_KEY = os.getenv("SARVAM_API_KEY")
if not SARVAM_API_KEY:
    raise RuntimeError("SARVAM_API_KEY not found in .env")

sarvam = SarvamAI(api_subscription_key=SARVAM_API_KEY)

DB_PATH = Path(__file__).resolve().parent / "hisab.db"
DEFAULT_BUDGET = 25000.0

CATEGORIES = [
    "Food & Dining",
    "Groceries",
    "Transport",
    "Shopping",
    "Bills & Utilities",
    "Entertainment",
    "Health",
    "Other",
]

# Live-verified bulbul:v4-flash persona IDs (from text-to-speech skill)
# Note: ml-IN and od-IN have no dedicated v4 persona IDs, and any v4-flash persona
# speaks ml-IN / od-IN when language_code is set explicitly.
BULBUL_V4_SPEAKERS: Dict[str, str] = {
    "en-IN": "simran_en_customer",
    "hi-IN": "aparna_hi_customer",
    "te-IN": "kavitha_te_conversation",
    "ta-IN": "gokul_ta_narration",
    "kn-IN": "chaitra_kn_conversation",
    "ml-IN": "simran_en_customer",
    "bn-IN": "roopa_bn_conversational",
    "gu-IN": "bhavik_gu_conversation",
    "mr-IN": "ishita_mr_conversational",
    "pa-IN": "anand_pa_conversation",
    "od-IN": "aparna_hi_customer",
}

SUPPORTED_LANGUAGES = set(BULBUL_V4_SPEAKERS.keys())

app = FastAPI(title="HisabVoice API", version="1.0.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


# ---------------------------------------------------------------------------
# SQLite helpers
# ---------------------------------------------------------------------------
def get_conn() -> sqlite3.Connection:
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    return conn


def init_db() -> None:
    with get_conn() as conn:
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS expenses (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                amount REAL NOT NULL,
                category TEXT NOT NULL,
                merchant TEXT NOT NULL,
                date TEXT NOT NULL,
                notes TEXT DEFAULT '',
                source TEXT NOT NULL,
                language TEXT DEFAULT 'en-IN',
                created_at TEXT DEFAULT CURRENT_TIMESTAMP
            )
            """
        )
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            )
            """
        )
        conn.execute(
            "INSERT OR IGNORE INTO settings (key, value) VALUES ('monthly_budget', ?)",
            (str(DEFAULT_BUDGET),),
        )
        count = conn.execute("SELECT COUNT(*) FROM expenses").fetchone()[0]
        if count == 0:
            today = date.today()
            seed_rows = [
                (
                    380.0,
                    "Food & Dining",
                    "Swiggy · Meghana Foods",
                    (today - timedelta(days=0)).isoformat(),
                    "UPI · Chicken biryani & masala chaas",
                    "seed",
                    "en-IN",
                ),
                (
                    1240.0,
                    "Groceries",
                    "Zepto",
                    (today - timedelta(days=1)).isoformat(),
                    "UPI · Weekly sabzi, milk, atta & paneer",
                    "seed",
                    "hi-IN",
                ),
                (
                    215.0,
                    "Transport",
                    "Uber Auto",
                    (today - timedelta(days=2)).isoformat(),
                    "Cash · Indiranagar to Koramangala",
                    "seed",
                    "kn-IN",
                ),
                (
                    699.0,
                    "Bills & Utilities",
                    "JioFiber",
                    (today - timedelta(days=3)).isoformat(),
                    "UPI AutoPay · Monthly broadband bill",
                    "seed",
                    "en-IN",
                ),
            ]
            conn.executemany(
                """
                INSERT INTO expenses (amount, category, merchant, date, notes, source, language)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                seed_rows,
            )
        conn.commit()


init_db()


def get_monthly_budget(conn: sqlite3.Connection) -> float:
    row = conn.execute(
        "SELECT value FROM settings WHERE key = 'monthly_budget'"
    ).fetchone()
    return float(row["value"]) if row else DEFAULT_BUDGET


def insert_expense(
    amount: float,
    category: str,
    merchant: str,
    expense_date: str,
    notes: str,
    source: str,
    language: str,
) -> Dict[str, Any]:
    clean_category = category if category in CATEGORIES else "Other"
    with get_conn() as conn:
        cur = conn.execute(
            """
            INSERT INTO expenses (amount, category, merchant, date, notes, source, language)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (
                round(float(amount), 2),
                clean_category,
                merchant.strip() or "Unknown Merchant",
                expense_date or date.today().isoformat(),
                notes.strip(),
                source,
                language,
            ),
        )
        expense_id = cur.lastrowid
        row = conn.execute(
            "SELECT * FROM expenses WHERE id = ?", (expense_id,)
        ).fetchone()
        conn.commit()
    return dict(row)


def build_dashboard() -> Dict[str, Any]:
    with get_conn() as conn:
        budget = get_monthly_budget(conn)
        rows = conn.execute(
            "SELECT * FROM expenses ORDER BY date DESC, id DESC"
        ).fetchall()

    transactions = [dict(r) for r in rows]
    total_spent = round(sum(t["amount"] for t in transactions), 2)
    remaining = round(budget - total_spent, 2)
    spent_percent = round((total_spent / budget) * 100, 1) if budget > 0 else 0.0

    cat_totals: Dict[str, Dict[str, Any]] = {}
    for t in transactions:
        cat = t["category"]
        if cat not in cat_totals:
            cat_totals[cat] = {"category": cat, "amount": 0.0, "count": 0}
        cat_totals[cat]["amount"] = round(cat_totals[cat]["amount"] + t["amount"], 2)
        cat_totals[cat]["count"] += 1

    category_breakdown = sorted(
        cat_totals.values(), key=lambda x: x["amount"], reverse=True
    )
    for item in category_breakdown:
        item["percent"] = (
            round((item["amount"] / total_spent) * 100, 1) if total_spent > 0 else 0.0
        )

    return {
        "monthly_budget": budget,
        "total_spent": total_spent,
        "remaining_budget": remaining,
        "spent_percent": spent_percent,
        "transaction_count": len(transactions),
        "category_breakdown": category_breakdown,
        "recent_transactions": transactions[:25],
    }


# ---------------------------------------------------------------------------
# Sarvam AI helpers
# ---------------------------------------------------------------------------
def call_sarvam_105b(
    messages: List[Dict[str, str]],
    *,
    json_mode: bool = False,
    max_tokens: int = 1024,
    temperature: float = 0.3,
) -> str:
    kwargs: Dict[str, Any] = {
        "model": "sarvam-105b-conversations",
        "messages": messages,
        "max_tokens": max_tokens,
        "temperature": temperature,
    }
    if json_mode:
        kwargs["response_format"] = {"type": "json_object"}

    resp = sarvam.chat.completions_v2(**kwargs)
    msg = resp.choices[0].message
    content = (msg.content or "").strip()
    if not content:
        # Retry once without max_tokens cap if content came back empty
        kwargs.pop("max_tokens", None)
        resp = sarvam.chat.completions_v2(**kwargs)
        content = (resp.choices[0].message.content or "").strip()
    if not content:
        raise HTTPException(status_code=502, detail="Sarvam-105B returned empty response")
    return content


def parse_json_payload(raw_text: str) -> Dict[str, Any]:
    cleaned = re.sub(r"^```(?:json)?\s*|\s*```$", "", raw_text.strip(), flags=re.IGNORECASE)
    try:
        return json.loads(cleaned)
    except json.JSONDecodeError:
        match = re.search(r"\{.*\}", cleaned, flags=re.DOTALL)
        if match:
            return json.loads(match.group(0))
        raise HTTPException(
            status_code=502,
            detail=f"Failed to parse structured JSON from Sarvam-105B: {cleaned[:200]}",
        )


def translate_text(text: str, target_language: str) -> str:
    if target_language == "en-IN" or not text.strip():
        return text
    try:
        resp = sarvam.text.translate(
            input=text,
            source_language_code="en-IN",
            target_language_code=target_language,
            model="mayura:v1",
            mode="modern-colloquial",
        )
        return resp.translated_text
    except Exception:
        resp = sarvam.text.translate(
            input=text,
            source_language_code="en-IN",
            target_language_code=target_language,
            model="sarvam-translate:v1",
            mode="formal",
        )
        return resp.translated_text


# ---------------------------------------------------------------------------
# Request schemas
# ---------------------------------------------------------------------------
class BudgetUpdate(BaseModel):
    monthly_budget: float = Field(..., gt=0, description="Monthly budget in INR")


class ExpenseUpdate(BaseModel):
    amount: Optional[float] = Field(None, gt=0)
    category: Optional[str] = None
    merchant: Optional[str] = Field(None, min_length=1, max_length=200)
    notes: Optional[str] = None


class ImpulseCheckRequest(BaseModel):
    item: str = Field(..., min_length=1, max_length=200)
    price: float = Field(..., gt=0)
    language: str = Field("en-IN")


class VoiceCoachRequest(BaseModel):
    language: str = Field("hi-IN")


class VoiceAskTextRequest(BaseModel):
    query: str = Field(..., min_length=1, max_length=400)
    language: str = Field("hi-IN")


def classify_voice_intent(transcript: str) -> tuple[str, float]:
    """Classify a spoken or typed utterance via Sarvam Prism: LOG_EXPENSE vs ASK_QUESTION."""
    try:
        resp = sarvam.decisions.create(
            model="sarvam-prism",
            state={"user_utterance": transcript},
            questions={
                "intent": {
                    "type": "choice",
                    "instructions": (
                        "Decide whether the user is logging/reporting an expense they paid "
                        "OR asking a question about their spending, budget, or past expenses."
                    ),
                    "criteria": {
                        "LOG_EXPENSE": (
                            "The user is reporting or recording a completed purchase, payment, or "
                            "expense they made (e.g. 'Paid 150 for coffee', 'Auto ko 140 rupaye diye', "
                            "'Zepto pe 420 kharch kiye')."
                        ),
                        "ASK_QUESTION": (
                            "The user is asking a question or requesting totals, category breakdowns, "
                            "remaining budget, biggest spend, or financial insights (e.g. 'How much "
                            "did I spend on food?', 'Swiggy pe kitna kharch hua?', 'What is my biggest expense?')."
                        ),
                    },
                }
            },
        )
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Sarvam Prism intent error: {exc}") from exc

    ans = resp.answers["intent"]
    intent = str(ans.choice)
    top_prob = float(ans.probabilities.get(intent, 0.0))
    return intent, round(top_prob, 4)


def extract_and_save_expense(transcript: str, detected_language: str) -> Dict[str, Any]:
    today_str = date.today().isoformat()
    extraction_prompt = (
        f"Extract the expense from this Indian spoken transcript into strict JSON.\n"
        f"Today's date is {today_str}.\n"
        f"Allowed categories: {', '.join(CATEGORIES)}.\n"
        f"Return ONLY a JSON object with keys: "
        f'"amount" (number in INR, default 0 if unclear), '
        f'"category" (one of the allowed categories), '
        f'"merchant" (short merchant or payee name, e.g. "Chai Tapri", "Swiggy", "Auto"), '
        f'"date" (YYYY-MM-DD, default "{today_str}"), '
        f'"notes" (concise English summary of what was bought).\n'
        f"Transcript ({detected_language}): {transcript}"
    )

    raw_json = call_sarvam_105b(
        [
            {
                "role": "system",
                "content": "You are a precise Indian personal finance parser. Output valid JSON only.",
            },
            {"role": "user", "content": extraction_prompt},
        ],
        json_mode=True,
        max_tokens=400,
    )
    parsed = parse_json_payload(raw_json)

    amount = float(parsed.get("amount") or 0)
    if amount <= 0:
        raise HTTPException(
            status_code=422,
            detail=f"Heard: '{transcript}', but couldn't detect a valid rupee amount.",
        )

    expense = insert_expense(
        amount=amount,
        category=str(parsed.get("category") or "Other"),
        merchant=str(parsed.get("merchant") or "Voice Expense"),
        expense_date=str(parsed.get("date") or today_str),
        notes=str(parsed.get("notes") or transcript),
        source="voice",
        language=detected_language,
    )
    return {"expense": expense, "dashboard": build_dashboard()}


def answer_spending_question(query: str, target_language: str) -> Dict[str, Any]:
    lang = target_language if target_language in SUPPORTED_LANGUAGES else "hi-IN"
    dash = build_dashboard()

    ledger_lines = [
        f"- {t['date']} | {t['merchant']} | {t['category']} | Rs {t['amount']:,.0f} | {t['notes']}"
        for t in dash["recent_transactions"]
    ]
    cat_lines = [
        f"- {c['category']}: Rs {c['amount']:,.0f} ({c['count']} txns, {c['percent']}%)"
        for c in dash["category_breakdown"]
    ]

    qa_prompt = (
        f"User question: {query}\n\n"
        f"Real ledger data (use ONLY these exact numbers):\n"
        f"- Monthly budget: Rs {dash['monthly_budget']:,.0f}\n"
        f"- Total spent: Rs {dash['total_spent']:,.0f} ({dash['spent_percent']}%)\n"
        f"- Remaining budget: Rs {dash['remaining_budget']:,.0f}\n"
        f"- Total transactions: {dash['transaction_count']}\n"
        f"Category totals:\n" + ("\n".join(cat_lines) or "- None") + "\n"
        f"Transactions:\n" + ("\n".join(ledger_lines) or "- None") + "\n\n"
        f"Answer the user's question accurately in clear English in 1 to 2 crisp spoken sentences (max 45 words). "
        f"Cite exact rupee amounts (using ₹). If a merchant/category has no spend, state ₹0 clearly. "
        f"Plain spoken prose only — no markdown, no bullet points, no emojis."
    )

    answer_english = call_sarvam_105b(
        [
            {
                "role": "system",
                "content": (
                    "You are HisabVoice, a sharp, warm Indian personal finance voice assistant. "
                    "Answer strictly from the provided SQLite ledger data with exact arithmetic."
                ),
            },
            {"role": "user", "content": qa_prompt},
        ],
        max_tokens=220,
        temperature=0.2,
    )

    answer_text = translate_text(answer_english, lang)
    speaker = BULBUL_V4_SPEAKERS[lang]

    try:
        tts_resp = sarvam.text_to_speech.convert(
            text=answer_text,
            language_code=lang,
            model="bulbul:v4-flash",
            speaker=speaker,
            enable_preprocessing=True,
        )
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Bulbul TTS error: {exc}") from exc

    if not tts_resp.audios:
        raise HTTPException(status_code=502, detail="Bulbul TTS returned no audio")

    return {
        "answer_text": answer_text,
        "answer_english": answer_english,
        "audio_base64": tts_resp.audios[0],
        "mime_type": "audio/wav",
        "speaker": speaker,
        "language": lang,
    }


# ---------------------------------------------------------------------------
# Endpoints
# ---------------------------------------------------------------------------
@app.get("/api/health")
def health() -> Dict[str, str]:
    return {"status": "ok", "service": "HisabVoice"}


@app.get("/api/dashboard")
def get_dashboard() -> Dict[str, Any]:
    return build_dashboard()


@app.post("/api/budget")
def update_budget(payload: BudgetUpdate) -> Dict[str, Any]:
    with get_conn() as conn:
        conn.execute(
            "INSERT INTO settings (key, value) VALUES ('monthly_budget', ?) "
            "ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            (str(round(payload.monthly_budget, 2)),),
        )
        conn.commit()
    return build_dashboard()


@app.patch("/api/expenses/{expense_id}")
def update_expense(expense_id: int, payload: ExpenseUpdate) -> Dict[str, Any]:
    with get_conn() as conn:
        existing = conn.execute(
            "SELECT * FROM expenses WHERE id = ?", (expense_id,)
        ).fetchone()
        if not existing:
            raise HTTPException(status_code=404, detail="Expense not found")

        next_amount = (
            round(float(payload.amount), 2)
            if payload.amount is not None
            else existing["amount"]
        )
        next_category = (
            payload.category
            if payload.category in CATEGORIES
            else existing["category"]
        )
        next_merchant = (
            payload.merchant.strip()
            if payload.merchant is not None and payload.merchant.strip()
            else existing["merchant"]
        )
        next_notes = (
            payload.notes.strip()
            if payload.notes is not None
            else existing["notes"]
        )

        conn.execute(
            """
            UPDATE expenses
            SET amount = ?, category = ?, merchant = ?, notes = ?
            WHERE id = ?
            """,
            (next_amount, next_category, next_merchant, next_notes, expense_id),
        )
        updated = conn.execute(
            "SELECT * FROM expenses WHERE id = ?", (expense_id,)
        ).fetchone()
        conn.commit()
    return {"expense": dict(updated), "dashboard": build_dashboard()}


@app.delete("/api/expenses/{expense_id}")
def delete_expense(expense_id: int) -> Dict[str, Any]:
    with get_conn() as conn:
        cur = conn.execute("DELETE FROM expenses WHERE id = ?", (expense_id,))
        conn.commit()
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="Expense not found")
    return build_dashboard()


@app.post("/api/voice-log")
async def voice_log(
    file: UploadFile = File(...),
    language: str = Form("hi-IN"),
) -> Dict[str, Any]:
    audio_bytes = await file.read()
    if not audio_bytes:
        raise HTTPException(status_code=400, detail="Empty audio upload")

    filename = file.filename or "recording.wav"
    content_type = file.content_type or "audio/wav"
    lang_param = language if language in SUPPORTED_LANGUAGES else "unknown"

    try:
        stt_resp = sarvam.speech_to_text.transcribe(
            file=(filename, io.BytesIO(audio_bytes), content_type),
            model="saaras:v4",
            mode="transcribe",
            language_code=lang_param,
        )
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Saaras STT error: {exc}") from exc

    transcript = (stt_resp.transcript or "").strip()
    detected_language = getattr(stt_resp, "language_code", None) or language
    if not transcript:
        raise HTTPException(
            status_code=422,
            detail="Could not transcribe any speech from the audio clip. Try speaking clearly closer to the mic.",
        )

    intent, confidence = classify_voice_intent(transcript)
    target_lang = (
        language
        if language in SUPPORTED_LANGUAGES
        else (detected_language if detected_language in SUPPORTED_LANGUAGES else "hi-IN")
    )

    if intent == "ASK_QUESTION":
        answer = answer_spending_question(transcript, target_lang)
        return {
            "intent": "ASK_QUESTION",
            "confidence": confidence,
            "transcript": transcript,
            "detected_language": detected_language,
            **answer,
        }

    saved = extract_and_save_expense(transcript, detected_language)
    return {
        "intent": "LOG_EXPENSE",
        "confidence": confidence,
        "transcript": transcript,
        "detected_language": detected_language,
        **saved,
    }


@app.post("/api/voice-ask-text")
def voice_ask_text(payload: VoiceAskTextRequest) -> Dict[str, Any]:
    query = payload.query.strip()
    if not query:
        raise HTTPException(status_code=400, detail="Empty query")

    lang = payload.language if payload.language in SUPPORTED_LANGUAGES else "hi-IN"
    intent, confidence = classify_voice_intent(query)

    if intent == "LOG_EXPENSE":
        saved = extract_and_save_expense(query, lang)
        return {
            "intent": "LOG_EXPENSE",
            "confidence": confidence,
            "transcript": query,
            "detected_language": lang,
            **saved,
        }

    answer = answer_spending_question(query, lang)
    return {
        "intent": "ASK_QUESTION",
        "confidence": confidence,
        "transcript": query,
        "detected_language": lang,
        **answer,
    }


@app.post("/api/scan-receipt")
async def scan_receipt(
    file: UploadFile = File(...),
    language: str = Form("en-IN"),
) -> Dict[str, Any]:
    raw_bytes = await file.read()
    if not raw_bytes:
        raise HTTPException(status_code=400, detail="Empty receipt upload")

    filename = file.filename or "receipt.png"
    content_type = file.content_type or "image/png"
    doc_lang = language if language in SUPPORTED_LANGUAGES else "en-IN"

    try:
        # Doc AI expects `file` as a list of (filename, fileobj, content_type) tuples
        job = sarvam.doc_ai.parse(
            file=[(filename, io.BytesIO(raw_bytes), content_type)],
            language=doc_lang,
            output_format="md",
        )
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Document AI submit failed: {exc}") from exc

    terminal = {"completed", "partially_completed", "failed", "rejected"}
    status_value = "pending"
    for _ in range(40):
        st = sarvam.doc_ai.get_status(job_id=job.job_id)
        status_value = st.status.lower()
        if status_value in terminal:
            break
        time.sleep(1.5)

    if status_value not in {"completed", "partially_completed"}:
        raise HTTPException(
            status_code=502,
            detail=f"Document AI job {job.job_id} ended with status: {status_value}",
        )

    # Parse jobs must use get_download_url (ZIP), never get_results
    dl = sarvam.doc_ai.get_download_url(job_id=job.job_id)
    async with httpx.AsyncClient(timeout=30.0, follow_redirects=True) as http_client:
        zip_resp = await http_client.get(dl.url)
        zip_resp.raise_for_status()

    extracted_chunks: List[str] = []
    with zipfile.ZipFile(io.BytesIO(zip_resp.content)) as zf:
        names = zf.namelist()
        preferred = [n for n in names if n.lower().endswith(".md")]
        fallback = [n for n in names if n.lower().endswith((".txt", ".html", ".htm"))]
        for target_name in (preferred or fallback or names):
            try:
                text_part = zf.read(target_name).decode("utf-8", errors="ignore").strip()
                if text_part:
                    extracted_chunks.append(text_part)
            except Exception:
                continue

    parsed_markdown = "\n\n".join(extracted_chunks).strip()
    if not parsed_markdown:
        raise HTTPException(
            status_code=422, detail="Document AI parsed no readable text from this receipt."
        )

    today_str = date.today().isoformat()
    receipt_prompt = (
        f"Extract the receipt details and line items from this OCR markdown into strict JSON.\n"
        f"Allowed categories: {', '.join(CATEGORIES)}.\n"
        f"Return ONLY JSON with keys:\n"
        f'- "merchant": string (store/restaurant name)\n'
        f'- "date": string (YYYY-MM-DD, fallback "{today_str}")\n'
        f'- "category": string (one of allowed categories)\n'
        f'- "total": number (grand total in INR)\n'
        f'- "items": array of {{"name": string, "qty": number, "price": number}}\n'
        f'- "notes": short 1-line summary of purchased items\n\n'
        f"OCR Content:\n{parsed_markdown[:6000]}"
    )

    raw_json = call_sarvam_105b(
        [
            {
                "role": "system",
                "content": "You are an expert Indian receipt and GST bill parser. Return valid JSON only.",
            },
            {"role": "user", "content": receipt_prompt},
        ],
        json_mode=True,
        max_tokens=900,
    )
    parsed = parse_json_payload(raw_json)

    items = parsed.get("items") if isinstance(parsed.get("items"), list) else []
    total = float(parsed.get("total") or 0)
    if total <= 0 and items:
        total = round(sum(float(i.get("price") or 0) for i in items), 2)
    if total <= 0:
        raise HTTPException(
            status_code=422, detail="Could not detect a valid total amount on this receipt."
        )

    item_names = [str(i.get("name", "")).strip() for i in items if i.get("name")]
    notes = str(parsed.get("notes") or "").strip() or (
        "Receipt · " + ", ".join(item_names[:4]) if item_names else "Scanned receipt"
    )

    expense = insert_expense(
        amount=total,
        category=str(parsed.get("category") or "Shopping"),
        merchant=str(parsed.get("merchant") or "Scanned Bill"),
        expense_date=str(parsed.get("date") or today_str),
        notes=notes,
        source="receipt",
        language=doc_lang,
    )

    return {
        "job_id": job.job_id,
        "merchant": expense["merchant"],
        "category": expense["category"],
        "total": expense["amount"],
        "items": items,
        "raw_markdown": parsed_markdown[:1500],
        "expense": expense,
        "dashboard": build_dashboard(),
    }


@app.post("/api/impulse-check")
def impulse_check(payload: ImpulseCheckRequest) -> Dict[str, Any]:
    dash = build_dashboard()
    remaining = dash["remaining_budget"]
    budget = dash["monthly_budget"]
    budget_share_pct = round((payload.price / remaining) * 100, 1) if remaining > 0 else 999.0
    total_budget_pct = round((payload.price / budget) * 100, 1) if budget > 0 else 100.0

    decision_state = {
        "proposed_purchase": payload.item,
        "price_inr": payload.price,
        "monthly_budget_inr": budget,
        "spent_so_far_inr": dash["total_spent"],
        "remaining_budget_inr": remaining,
        "percent_of_remaining_budget": budget_share_pct,
        "percent_of_monthly_budget": total_budget_pct,
        "remaining_after_purchase_inr": round(remaining - payload.price, 2),
        "top_spending_categories": dash["category_breakdown"][:3],
    }

    score_levels = [
        "1 - Negligible impact, effortless to absorb",
        "2 - Very low impact on monthly budget",
        "3 - Low impact, fits comfortably",
        "4 - Mild impact, noticeable discretionary spend",
        "5 - Moderate impact, worth pausing briefly",
        "6 - Meaningful dent in remaining budget",
        "7 - High impact, restricts rest-of-month flexibility",
        "8 - Heavy strain on remaining budget",
        "9 - Severe impact, risks busting monthly budget",
        "10 - Critical overload, exceeds or wipes out remaining budget",
    ]

    try:
        prism_resp = sarvam.decisions.create(
            model="sarvam-prism",
            state=decision_state,
            questions={
                "verdict": {
                    "type": "choice",
                    "instructions": (
                        "Act as a strict, practical Indian personal finance coach. "
                        "Should the user BUY, WAIT, or SKIP this purchase given their remaining monthly budget?"
                    ),
                    "criteria": {
                        "BUY": (
                            "Essential need or affordable treat using under ~15% of remaining budget "
                            "while keeping healthy financial cushion."
                        ),
                        "WAIT": (
                            "Discretionary want taking roughly 15-40% of remaining budget where "
                            "cooling off for 48 hours or comparing prices is smarter."
                        ),
                        "SKIP": (
                            "Impulsive luxury or unaffordable purchase taking over ~40% of remaining budget, "
                            "exceeding remaining budget, or threatening monthly savings."
                        ),
                    },
                },
                "impact": {
                    "type": "score",
                    "instructions": "Rate the financial strain and impulse risk of this purchase on the user's remaining monthly budget.",
                    "criteria": score_levels,
                },
            },
        )
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Sarvam Prism error: {exc}") from exc

    verdict_ans = prism_resp.answers["verdict"]
    impact_ans = prism_resp.answers["impact"]

    verdict = str(verdict_ans.choice)
    probabilities = {k: round(float(v), 4) for k, v in verdict_ans.probabilities.items()}
    top_probability = probabilities.get(verdict, 0.0)
    # Prism score is expected index in [0..9]; shift to 1..10 gauge
    impact_score = round(min(10.0, max(1.0, float(impact_ans.score) + 1.0)), 1)
    legend_idx = str(min(9, max(0, round(float(impact_ans.score)))))
    score_legend = impact_ans.legend.get(legend_idx, score_levels[int(legend_idx)])

    reason_en = call_sarvam_105b(
        [
            {
                "role": "system",
                "content": (
                    "You are HisabVoice, a crisp, empathetic Indian money coach. "
                    "Write ONE punchy 1-2 sentence explanation (max 32 words) justifying the verdict. "
                    "Use ₹ for rupees. Plain text only, no markdown."
                ),
            },
            {
                "role": "user",
                "content": (
                    f"Item: {payload.item}, Price: ₹{payload.price:,.0f}. "
                    f"Remaining budget: ₹{remaining:,.0f} of ₹{budget:,.0f} ({budget_share_pct}% of remaining). "
                    f"Calibrated Verdict: {verdict} ({round(top_probability * 100)}% probability), "
                    f"Impact Score: {impact_score}/10."
                ),
            },
        ],
        max_tokens=160,
        temperature=0.3,
    )

    target_lang = payload.language if payload.language in SUPPORTED_LANGUAGES else "en-IN"
    reason_localized = translate_text(reason_en, target_lang)

    return {
        "item": payload.item,
        "price": payload.price,
        "verdict": verdict,
        "probabilities": probabilities,
        "top_probability": top_probability,
        "confidence": round(float(verdict_ans.confidence), 4),
        "score": impact_score,
        "score_legend": score_legend,
        "reason": reason_localized,
        "reason_english": reason_en,
        "budget_percent": budget_share_pct,
        "remaining_after": round(remaining - payload.price, 2),
        "language": target_lang,
    }


@app.post("/api/voice-coach")
def voice_coach(payload: VoiceCoachRequest) -> Dict[str, Any]:
    lang = payload.language if payload.language in SUPPORTED_LANGUAGES else "hi-IN"
    dash = build_dashboard()

    top_cat = (
        f"{dash['category_breakdown'][0]['category']} (Rs {dash['category_breakdown'][0]['amount']:,.0f})"
        if dash["category_breakdown"]
        else "no expenses yet"
    )

    briefing_prompt = (
        f"Write a punchy, warm, practical 2 to 3 sentence financial coaching briefing (max 55 words) "
        f"for an Indian user based on their live spending data:\n"
        f"- Monthly budget: Rs {dash['monthly_budget']:,.0f}\n"
        f"- Total spent so far: Rs {dash['total_spent']:,.0f} ({dash['spent_percent']}%)\n"
        f"- Remaining budget: Rs {dash['remaining_budget']:,.0f}\n"
        f"- Transactions logged: {dash['transaction_count']}\n"
        f"- Top spend category: {top_cat}\n"
        f"Give one concrete tip to stay on track. Plain spoken prose only — no bullet points, no markdown, no emojis."
    )

    english_briefing = call_sarvam_105b(
        [
            {
                "role": "system",
                "content": "You are HisabVoice, a sharp, encouraging Indian personal finance voice coach.",
            },
            {"role": "user", "content": briefing_prompt},
        ],
        max_tokens=220,
        temperature=0.4,
    )

    spoken_text = translate_text(english_briefing, lang)
    speaker = BULBUL_V4_SPEAKERS[lang]

    try:
        tts_resp = sarvam.text_to_speech.convert(
            text=spoken_text,
            language_code=lang,
            model="bulbul:v4-flash",
            speaker=speaker,
            enable_preprocessing=True,
        )
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Bulbul TTS error: {exc}") from exc

    if not tts_resp.audios:
        raise HTTPException(status_code=502, detail="Bulbul TTS returned no audio")

    return {
        "language": lang,
        "speaker": speaker,
        "english_text": english_briefing,
        "text": spoken_text,
        "audio_base64": tts_resp.audios[0],
        "mime_type": "audio/wav",
    }
