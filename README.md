# HisabVoice — बोलिए, हिसाब रखिए।

A multilingual, voice-first Indian personal finance companion that records expenses, scans GST receipts, evaluates impulse purchases, answers spending questions with deterministic ledger math, and delivers spoken financial coaching across **11 languages** using **six Sarvam AI products**.

> **Try HisabVoice Live:** [**https://hisabvoice.pages.dev**](https://hisabvoice.pages.dev) *(redirects to direct app URL: [https://hisabvoice.up.railway.app/](https://hisabvoice.up.railway.app/))*
>
> **Demo Video:** Pending final recording upload prior to hackathon submission.

---

## 90-Second Judge Walkthrough

No microphone, personal receipt, account, or sign-in is required. Opening HisabVoice automatically provisions an isolated, signed browser demo session preloaded with five synthetic Indian transactions (`₹3,000` spent against a `₹25,000` monthly budget — `₹22,000` remaining).

1. **Log a voice expense without a mic (~15s):** Click **Try sample voice** under the command bar. A bundled 16 kHz WAV clip (`"आज मैंने ऑटो के लिए एक सौ पचास रुपये दिए।"`) runs through **Saaras v4 → Sarvam Prism → Sarvam-105B**, saves the expense, animates the **₹** balance and clay **Gullak**, and opens an inline Edit / Undo confirmation strip.
2. **Ask a financial question (~15s):** Click **How much on food?**, **Biggest spend?**, or **Daily limit?** (or type a question in any of the 11 languages). **Prism** routes to **Sarvam-105B** query interpretation → **deterministic SQLite aggregation** → **Mayura** localization → **Bulbul v4-flash** spoken playback, complete with an evidence badge (e.g., *"Based on 4 expenses this month"*).
3. **Correct an expense conversationally (~10s):** Type `"Actually make that 120 rupees"` or `"नहीं, 120 रुपये थे।"`. **Prism** classifies `CORRECT_LAST_EXPENSE` and updates the existing transaction in place (preserving its ID) with one-click Undo.
4. **Scan and review a GST receipt (~20s):** In **Receipt Scanner**, click **Try sample receipt**. A synthetic Indian restaurant GST receipt PNG (4 items, CGST + SGST, `₹588.00` grand total) is submitted to **Document AI** and parsed by **Sarvam-105B** into an editable **Review & Confirm** card with integer-paise math reconciliation. Confirm to write the expense and inspect its persisted line items in the ledger.
5. **Weigh an impulse buy (~10s):** In **Should I Buy This?**, click **Running shoes ₹5,499** or **Headphones ₹14,999**. **Sarvam Prism** returns a calibrated `BUY / WAIT / SKIP` verdict, probability distribution, and 1–10 impact gauge paired with exact daily safe-spending consequences and shortfall guardrails.
6. **Listen to your spoken Voice Money Coach (~10s):** Click **Brief me** in the Insights bar to generate a concise spoken briefing via **Sarvam-105B → Mayura → Bulbul v4-flash** with a live audio-reactive waveform.
7. **Switch languages & inspect the stack (~10s):** Switch the header language selector across any of the 11 scripts, open any **How this worked** disclosure to inspect the real Sarvam models executed and their timings, and click **Reset demo** anytime to restore the clean `₹22,000` baseline for your session only.

---

## The Problem & Why Voice-First Vernacular Finance Matters

### The Indian Consumer Problem
Daily household spending in India is fragmented across instant UPI payments (Swiggy, Zepto, Blinkit, auto-rickshaws, broadband AutoPay), cash transactions, and paper GST thermal bills. Most personal finance apps assume users will manually fill English-only forms, categorize every item by hand, and calculate how a purchase changes their remaining daily budget. In practice, that friction leads to abandoned trackers within days.

### Why Voice-First Vernacular AI
- **Speaking is faster than form-filling:** Saying *"आज ज़ेप्टो पर सब्ज़ी के लिए 420 रुपये दिए"* or *"ஆட்டோவுக்கு 150 ரூபாய் கொடுத்தேன்"* takes three seconds and requires zero category pickers or English literacy.
- **Natural two-way control:** Users should not have to switch screens to log an expense, fix a misheard amount, ask how much they spent on Swiggy, or check whether they can afford a pair of headphones.
- **Audio feedback completes the loop:** Reading dense tables on a phone is tiring; hearing a 2-sentence spending answer or coaching briefing in one's own language makes financial awareness accessible across Bharat.

---

## Feature Highlights

- **Two-Way Voice & Text Command Bar:** Live microphone capture (28s auto-stop aligned with Saaras v4's 30s REST limit, client-side 16 kHz PCM WAV conversion), audio file upload, and natural-language text input routed through a **5-way Sarvam Prism intent classifier** (`LOG_EXPENSE`, `ASK_QUESTION`, `CORRECT_LAST_EXPENSE`, `CHECK_PURCHASE`, `UNCLEAR`).
- **Neuro-Symbolic Deterministic Financial Q&A:** Financial questions never rely on an LLM guessing arithmetic over a truncated list. Sarvam-105B emits a strict allowlisted `FinancialQuerySchema`, the backend runs parameterized SQLite integer-paise aggregation across the full session ledger, and Sarvam-105B explains only the verified numbers.
- **Conversational Expense Correction:** Follow-up corrections update the existing transaction record in place, display before/after values, ask for clarification when multiple recent entries match, and support one-click Undo.
- **Two-Step Intelligent Receipt Review:** Document AI OCR + Sarvam-105B structured extraction never silently inserts unverified bills. Receipts go through format/magic-byte/PDF-page validation, footer-preserving text windowing, GST-aware integer-paise reconciliation, duplicate detection, and an editable review card before persisting both the expense and all line items.
- **Impulse-Buy Oracle & Live Affordability Simulator:** Pair a zero-API-cost live price slider and before/after daily-pace preview with Sarvam Prism's calibrated `BUY / WAIT / SKIP` decision, 1–10 impact gauge, equivalent safe-spending days, and a transparent guardrail preventing a `BUY` recommendation when a purchase exceeds remaining budget.
- **Spoken Voice Money Coach & Filterable Activity Ledger:** Generates concise 2–3 sentence coaching summaries strictly from active-month metrics (cached per session/language/ledger revision with graceful text-only `/api/tts-retry` fallback), paired with an interactive Spend Mix donut and a date-grouped (`Today` / `Yesterday` / `Earlier`), searchable, category-filterable Activity Ledger.
- **True Monthly Accounting & Interactive 3D Gullak:** Strictly isolates active calendar-month expenditure in `Asia/Kolkata` timezone using integer-paise arithmetic (`backend/accounting.py`), keeps historical transactions accessible via pagination without distorting monthly totals, and visualizes remaining headroom through a procedural Three.js/React Three Fiber **3D Gullak** (`frameloop="demand"`, 5 handcrafted finishes, stone plinth with inlaid budget channel, and automatic SVG fallback when WebGL is unavailable).
- **Editorial Dual-Theme UI, Personalization & Privacy Mode:** Warm Alabaster (light) and Warm Obsidian (dark) themes, 5 Gullak finishes, 5 WCAG-checked accent themes, a device-local **Personalization** drawer, consistent **Privacy Mode** (`₹•••••` masking with explicit per-answer Reveal/Hide controls and suppressed TTS autoplay), WAI-ARIA APG keyboard listbox navigation, `prefers-reduced-motion` support, and Indic numeral normalization (`०-९`, `০-৯`, `౪-౯`, etc.).

---

## Genuine Sarvam AI Product Integration

HisabVoice integrates all six Sarvam AI products server-side through the official `sarvamai` async Python SDK (`AsyncSarvamAI`, `sarvamai==0.1.52`) with explicit timeouts, bounded retries, and zero mocked fallbacks.

| # | Sarvam Product | Model ID / Mode | SDK Method | Purpose in HisabVoice | Source Location |
|---|---|---|---|---|---|
| 1 | **Saaras v4** | `saaras:v4` | `client.speech_to_text.transcribe(...)` | Multilingual speech recognition with automatic language detection (`unknown`) or explicit Indian language selection (`<=30s` audio). | [`backend/sarvam_service.py`](backend/sarvam_service.py) (`transcribe_audio`) |
| 2 | **Sarvam Prism** | `sarvam-prism` | `client.decisions.create(...)` | Calibrated 5-way utterance intent routing (`choice`) with probability gating, plus Impulse Oracle `BUY / WAIT / SKIP` verdicts and 1–10 impact scoring (`score`). | [`backend/sarvam_service.py`](backend/sarvam_service.py) (`run_prism_decision`), [`backend/main.py`](backend/main.py) (`classify_voice_intent`, `_evaluate_impulse_purchase`) |
| 3 | **Sarvam-105B Conversations** | `sarvam-105b-conversations` | `client.chat.completions_v2(...)` | Strict Pydantic-validated JSON extraction (expenses, receipts, financial query plans, corrections, purchase checks) and concise natural-language Q&A, impulse reasoning, and coaching briefings. | [`backend/sarvam_service.py`](backend/sarvam_service.py) (`chat_105b_structured`, `chat_105b_text`), [`backend/main.py`](backend/main.py) |
| 4 | **Document AI (Sarvam Vision)** | Parse (`output_format="md"`) | `client.doc_ai.parse(...)`, `get_status(...)`, `get_download_url(...)` | Asynchronous Indian receipt image and PDF digitization (`<=20` pages) with monotonic-deadline polling, safe anti-zip-bomb extraction, and partial-completion detection. | [`backend/sarvam_service.py`](backend/sarvam_service.py) (`parse_receipt_document`), [`backend/receipt_engine.py`](backend/receipt_engine.py) |
| 5 | **Mayura** *(with Sarvam Translate fallback)* | `mayura:v1` *(fallback: `sarvam-translate:v1`)* | `client.text.translate(...)` | Modern-colloquial translation of financial Q&A answers, corrections, impulse advice, and coaching summaries across Indian languages. | [`backend/sarvam_service.py`](backend/sarvam_service.py) (`translate_with_fallback`) |
| 6 | **Bulbul v4-flash** | `bulbul:v4-flash` | `client.text_to_speech.convert(...)` | Persona-matched spoken replies for financial Q&A, expense corrections, purchase checks, and Voice Money Coach briefings, with text-only degradation and `/api/tts-retry`. | [`backend/sarvam_service.py`](backend/sarvam_service.py) (`synthesize_speech_optional`, `BULBUL_V4_SPEAKERS`) |

Every AI response also returns a real `pipeline_trace` array recording only the Sarvam products actually called for that request, along with measured durations and real Prism probability values where applicable.

---

## End-to-End Workflows

### 1. Two-Way Voice & Text Pipeline (5-Way Prism Routing + Deterministic Q&A)

```mermaid
flowchart LR
    U["User Voice or Text Input"] --> STT["Saaras v4 (Voice only)"]
    STT --> P["Sarvam Prism (5-Way Intent Router)"]
    U --> P

    P -->|"LOG_EXPENSE"| EXT["Sarvam-105B Structured Expense JSON"]
    EXT --> DBW["SQLite Write + Paise Validation"]

    P -->|"ASK_QUESTION"| QPLAN["Sarvam-105B Allowlisted Query Schema"]
    QPLAN --> SQL["Deterministic SQLite Aggregation"]
    SQL --> QEXP["Sarvam-105B Grounded Explanation"]
    QEXP --> TR["Mayura / Sarvam Translate"]
    TR --> TTS["Bulbul v4-flash Audio"]

    P -->|"CORRECT_LAST_EXPENSE"| CORR["Sarvam-105B Correction Parser -> Session PATCH"]
    CORR --> TR

    P -->|"CHECK_PURCHASE"| IMP["Prism BUY/WAIT/SKIP + Shortfall Guardrail"]
    IMP --> TR

    P -->|"UNCLEAR / Low Probability"| CLAR["Clarification Prompt (Never Silently Logged)"]
    CLAR --> TR
```

### 2. Two-Step Receipt Scanning & Reconciliation Flow

```mermaid
flowchart LR
    UP["Receipt Photo or PDF"] --> VAL["Magic Bytes, Size & PDF Page Validation"]
    VAL --> DOC["Document AI Async Parse, Poll & Safe ZIP Extract"]
    DOC --> WIN["Footer-Preserving Text Windowing"]
    WIN --> LLM["Sarvam-105B Strict Receipt Extraction"]
    LLM --> REC["Integer-Paise GST Reconciliation & Duplicate Check"]
    REC --> REV["Editable User Review Card (Draft Only)"]
    REV -->|"User Confirms"| SAVE["Atomic SQLite Write: Expense + Receipt Record + Line Items"]
```

---

## Architecture Overview

HisabVoice is designed for **single-URL deployment**: one FastAPI application serves the compiled React/Vite frontend, static demo assets, `/api/*` endpoints, and `/api/health` + `/api/ready` operational probes while keeping `SARVAM_API_KEY` strictly server-side.

```text
sarvam-hack/
├── backend/
│   ├── main.py                # FastAPI routes, middleware, single-URL SPA & asset serving
│   ├── security.py            # HMAC-signed HttpOnly cookies, CSRF/CORS, rate & concurrency gates
│   ├── sarvam_service.py      # AsyncSarvamAI reliability layer for all 6 Sarvam products
│   ├── accounting.py          # Asia/Kolkata monthly boundaries & exact integer-paise arithmetic
│   ├── financial_qa.py        # Allowlisted SQLite Q&A executor, correction resolver, coach cache
│   ├── receipt_engine.py      # Binary/PDF validation, anti-zip-bomb reader, GST reconciliation
│   ├── run_prod.py            # Single-worker uvicorn production entrypoint (PORT/HOST aware)
│   ├── requirements.txt       # Pinned tested Python runtime dependencies
│   └── tests/                 # 52 isolated offline unit/API/security tests + opt-in live smoke test
├── frontend/
│   ├── public/
│   │   ├── init-theme.js      # CSP-safe pre-hydration theme, accent & language initializer
│   │   └── demo/              # Bundled 16 kHz WAV judge demo voice clip
│   ├── src/
│   │   ├── App.tsx            # Root shell, monotonic dashboard state, footer privacy notice
│   │   ├── components/        # TopBar, HeroStage, GullakShowcase, Gullak3DCanvas (lazy R3F),
│   │   │                      # PersonalizationPanel, ImpulseOracle, ReceiptScanner,
│   │   │                      # BentoInsights, VoiceWaveCanvas, PipelineDisclosure
│   │   ├── lib/               # api.ts, i18n.ts + i18nPhase10.ts (11 locales), errorMessages.ts (39 codes),
│   │   │                      # affordability.ts, preferences.ts, languages.ts, audio.ts, audioPlayer.ts,
│   │   │                      # demoAssets.ts, session.ts
│   │   └── styles/tokens.css  # Warm Alabaster / Warm Obsidian dual-theme + 5-accent tokens
│   ├── tests/                 # 15 Node native tests (11-locale coverage, privacy, math, API, a11y)
│   ├── package.json
│   └── vite.config.ts         # Dev /api proxy + manual vendor chunk splitting (lazy vendor-3d)
├── scripts/
│   ├── check_all.py           # One-command offline backend + frontend verification runner
│   └── generate_demo_voice.py # Optional developer helper to regenerate sample WAV via Bulbul
├── docs/screenshots/          # Genuine UI screenshots (dark, light, Telugu, mobile Hindi, brass, simulator)
├── Dockerfile                 # Multi-stage Node 22 + Python 3.12 non-root single-URL container
├── .dockerignore
├── .env.example
└── .gitignore
```

---

## Supported Languages (11 Total)

All 228 UI copy keys, 8 expense categories, 39 error codes, and 13 pipeline trace descriptors are localized across all 11 languages with automated mixed-script checks and on-demand Noto Sans script font loading.

| Language | Native Script | Code | Bulbul v4-flash Speaker | Example Voice / Text Input |
|---|---|---|---|---|
| Hindi | हिन्दी | `hi-IN` | `aparna_hi_customer` | “आज ज़ेप्टो पर सब्ज़ी के लिए 420 रुपये दिए” |
| English (India) | English | `en-IN` | `simran_en_customer` | “Paid 260 rupees for filter coffee and dosa at MTR” |
| Telugu | తెలుగు | `te-IN` | `kavitha_te_conversation` | “ఆటోకి 150 రూపాయలు ఇచ్చాను” |
| Tamil | தமிழ் | `ta-IN` | `gokul_ta_narration` | “இன்று காபிக்கு 120 ரூபாய் செலவானது” |
| Kannada | ಕನ್ನಡ | `kn-IN` | `chaitra_kn_conversation` | “ಸ್ವಿಗ್ಗಿಯಲ್ಲಿ ಊಟಕ್ಕೆ 350 ರೂಪಾಯಿ ಕೊಟ್ಟೆ” |
| Malayalam | മലയാളം | `ml-IN` | `simran_en_customer`\* | “ചായക്കും പലഹാരത്തിനും 180 രൂപ ചെലവായി” |
| Bengali | বাংলা | `bn-IN` | `roopa_bn_conversational` | “আজ বাজারে ৩২০ টাকা খরচ হলো” |
| Gujarati | ગુજરાતી | `gu-IN` | `bhavik_gu_conversation` | “આજે નાસ્તા માટે 250 રૂપિયા આપ્યા” |
| Marathi | मराठी | `mr-IN` | `ishita_mr_conversational` | “आज रिक्षासाठी 140 रुपये दिले” |
| Punjabi | ਪੰਜਾਬੀ | `pa-IN` | `anand_pa_conversation` | “ਅੱਜ ਕਰਿਆਨੇ ਤੇ 650 ਰੁਪਏ ਖਰਚ ਕੀਤੇ” |
| Odia | ଓଡ଼ିଆ | `od-IN` | `aparna_hi_customer`\* | “ଆଜି ଚା ଏବଂ ଜଳଖିଆ ପାଇଁ 160 ଟଙ୍କା ଦେଲି” |

\* *Verified against `sarvamai==0.1.52` Literal speaker definitions (see [Honest Technical Limitations](#honest-technical-limitations)).*

### Example Multilingual Interactions

- **Hindi (`hi-IN`) — Log & Correct:**
  - User: *"मैंने ऑटो में 150 रुपये खर्च किए।"* → Logs `₹150` under Transport (`Auto`).
  - Follow-up: *"नहीं, 120 रुपये थे।"* → Updates the exact same entry from `₹150` to `₹120` and speaks confirmation in Hindi.
- **English (`en-IN`) — Purchase Evaluation:**
  - User: *"Should I buy running shoes for ₹5,499?"* → Prism returns `WAIT` / `SKIP` with probability, 1–10 impact gauge, and exact before/after daily allowance.
- **Telugu (`te-IN`) — Deterministic Spending Q&A:**
  - User: *"ఈ నెలలో భోజనానికి ఎంత ఖర్చు చేశాను?"* → Queries SQLite `Food & Dining` total for the active IST month, translates the grounded answer via Mayura, and speaks it via `kavitha_te_conversation`.
- **Tamil (`ta-IN`) — Daily Safe Allowance Q&A:**
  - User: *"இன்று முதல் எவ்வளவு பாதுகாப்பாக செலவு செய்யலாம்?"* → Computes deterministic `remaining_budget / days_remaining` in IST, localizes into Tamil, and plays spoken guidance via `gokul_ta_narration`.

---

## Screenshots

### Warm Obsidian (Dark Mode) — Hero, Command Dock & Sculpted 3D Terracotta Gullak
![HisabVoice Dark Mode](docs/screenshots/hero-dark.png)

### Warm Alabaster (Light Mode)
![HisabVoice Light Mode](docs/screenshots/hero-light.png)

### Affordability Simulator & Tactile Paper Receipt Scanner (Light Mode)
![Affordability Simulator and Receipt Scanner](docs/screenshots/simulator-receipt.png)

### Vernacular Experience (Telugu `te-IN`) & Personalization (Brushed Brass + Ocean Blue)
![HisabVoice Telugu UI](docs/screenshots/vernacular-telugu.png)

![HisabVoice Brushed Brass and Ocean Blue Personalization](docs/screenshots/personalized-brass.png)

### Mobile-First Hindi Experience (`390×844`)
<img src="docs/screenshots/mobile-hindi.png" alt="HisabVoice Mobile Hindi Experience" width="360" />

---

## Local Setup (Fresh Clone)

### Tested Prerequisites
- **Python:** Tested locally on **Python 3.14.8** (Docker production runtime uses `python:3.12-slim`; Python 3.11+ recommended).
- **Node.js & npm:** Tested locally on **Node.js v24.21.0** and **npm 11.19.0** (Docker builder uses `node:22-alpine`; Node 22+ recommended for native `node --test` TypeScript execution).
- **Sarvam AI API key:** Required for live AI endpoints (the dashboard, ledger CRUD, and all offline automated tests run without an API key).

### 1. Clone and Install Dependencies

**Windows (PowerShell):**
```powershell
git clone https://github.com/yoursharsh/sarvam-hack.git
cd sarvam-hack

# Backend virtual environment
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r backend\requirements.txt

# Frontend dependencies (reproducible lockfile install)
npm --prefix frontend ci
```

**macOS / Linux:**
```bash
git clone https://github.com/yoursharsh/sarvam-hack.git
cd sarvam-hack

python3 -m venv .venv
.venv/bin/python -m pip install -r backend/requirements.txt

npm --prefix frontend ci
```

### 2. Configure Environment Safely

Copy `.env.example` to `.env` and set your `SARVAM_API_KEY`:

```powershell
Copy-Item .env.example .env
```

Key environment variables (see [`.env.example`](.env.example) for the complete list):

| Variable | Default | Purpose |
|---|---|---|
| `SARVAM_API_KEY` | *(required for AI)* | Server-side Sarvam AI subscription key. Never commit `.env` or expose with `VITE_`. |
| `HISAB_ENV` | `development` | Set to `production` to enforce strict same-origin CORS, `Secure` cookies, disabled `/docs`, and required static bundle readiness. |
| `HISAB_DB_PATH` | `backend/hisab.db` | SQLite path (parent directories auto-created; use `/data/hisab.db` on persistent volumes). |
| `HISAB_SESSION_SECRET` | *(auto-persisted in SQLite)* | Explicit `>=32`-char secret for HMAC-SHA256 session cookie signing in production. |
| `HISAB_TRUST_PROXY` | `0` (`1` in Docker) | Honors `X-Forwarded-Proto` and `X-Forwarded-For` (right-to-left) only from trusted reverse-proxy peers (`HISAB_FORWARDED_ALLOW_IPS`, defaulting to loopback + RFC1918/CGNAT/ULA private CIDRs). |
| `HISAB_ALLOW_PERSONAL_MODE` | `1` in dev, `0` in prod | Allows local loopback `?mode=personal` access to the `'default'` ledger. Always `0` in public deployments. |
| `HISAB_RATE_*` / `HISAB_MAX_*` | See `.env.example` | Per-session & per-IP sliding-window rate limits and concurrent AI/OCR job caps. |

### 3. Run in Development Mode (Hot Reload)

Start the FastAPI backend on `:8000` and the Vite dev server on `:5173` (which proxies `/api/*` to `:8000`):

```powershell
# Terminal 1 — FastAPI backend
.\.venv\Scripts\python.exe -m uvicorn main:app --host 127.0.0.1 --port 8000 --app-dir backend --reload

# Terminal 2 — Vite frontend
npm --prefix frontend run dev
```

Open `http://127.0.0.1:5173` in your browser.

### 4. Production Build & Single-URL Serving

Build the frontend and serve both the React SPA and `/api/*` from one origin on port `8000` (or platform `$PORT`):

```powershell
npm --prefix frontend run build
.\.venv\Scripts\python.exe backend\run_prod.py
```

Open `http://127.0.0.1:8000`.

**Container build (optional):**
```bash
docker build -t hisabvoice:local .
docker run --rm -p 8000:8000 --env-file .env -v hisab-data:/data hisabvoice:local
```

---

## Deployment Architecture

HisabVoice is live as a **single-container HTTPS deployment** on Railway (Singapore region) with a persistent `/data` SQLite volume, fronted by a free Cloudflare Pages short-link redirect:

- **Primary live demo URL:** [https://hisabvoice.pages.dev](https://hisabvoice.pages.dev) *(Cloudflare Pages static HTTP `302` redirect)*
- **Direct application URL:** [https://hisabvoice.up.railway.app/](https://hisabvoice.up.railway.app/)
- **Single origin:** FastAPI serves `frontend/dist` at `/`, immutable hashed assets at `/assets/*` (`Cache-Control: public, max-age=31536000, immutable`), SPA HTML with `Cache-Control: no-cache, must-revalidate` + strict `Content-Security-Policy` (`script-src 'self'`), and `/api/*` with `Cache-Control: no-store, private` + `Vary: Cookie`. Unknown `/api/*` paths always return JSON `404 NOT_FOUND` rather than `index.html`.
- **HTTPS requirement:** Browser microphone capture (`getUserMedia`) and `Secure` session cookies require HTTPS in public deployments (provided automatically by Railway's TLS reverse proxy with `HISAB_TRUST_PROXY=1`).
- **Single-worker constraint:** `backend/run_prod.py` intentionally runs `workers=1` because SQLite WAL writes and in-memory rate-limiting, concurrency gates, idempotency guards, and Voice Coach caching are process-local.
- **Health & timeout configuration:** Liveness checks point to `GET /api/health` and readiness checks to `GET /api/ready` (neither triggers paid Sarvam API calls). Platform request timeouts should be `>=100s` so multi-page Document AI scans (85s server deadline) are not cut off early.
- **Free-tier hosting notice:** The public demo runs on Railway's included Trial credits (`500 MB` persistent `/data` volume, automatic suspension rather than overage billing when trial credits or the 30-day window expire) and Cloudflare Pages' free static tier. Cold starts or brief wake-up pauses may occur during periods of inactivity.

---

## Testing

All automated tests run **100% offline** using temporary SQLite databases and mocked Sarvam responses — they never touch `backend/hisab.db` and never consume paid API credits.

### Run Everything at Once
```powershell
.\.venv\Scripts\python.exe scripts\check_all.py
```

### Individual Commands

| Command | Scope |
|---|---|
| `.\.venv\Scripts\python.exe -m unittest discover -s backend/tests -v` | **52 backend tests**: monthly/IST/leap-year accounting, paise precision, CRUD & pagination, Sarvam retries/timeouts/fallbacks, judge demo isolation, 15+ receipt validation & reconciliation cases, neuro-symbolic Q&A & 5-way Prism routing, signed cookies, IDOR, CSRF, trusted-proxy XFF spoofing defense, rate limits, and single-URL serving. |
| `npm --prefix frontend run typecheck` | Strict TypeScript check (`strict`, `noUnusedLocals`, `noUnusedParameters`). |
| `npm --prefix frontend test` | **15 frontend tests**: 11-language 100% key/category/error coverage (`228` keys × `11` locales), zero mixed Indic scripts, zero unused `UI_COPY` keys, INR & date formatting, API error/Retry-After/timeout handling, single-speaker audio coordination, reconciled synthetic receipt preview math, Privacy Mode shielding & masking contracts, local Affordability Simulator math, and WCAG/security/WebGL-fallback invariants. |
| `npm --prefix frontend run build` | Fresh `tsc -b && vite build` production bundle check. |
| `npm --prefix frontend run check` | Runs `typecheck`, `test`, and `build` sequentially. |

### Optional Live Sarvam API Smoke Test (Opt-In Only)
This test is intentionally excluded from `unittest discover` and skipped unless `HISAB_RUN_LIVE_SARVAM_SMOKE=1` is set:

```powershell
$env:HISAB_RUN_LIVE_SARVAM_SMOKE="1"
.\.venv\Scripts\python.exe -m unittest backend/tests/integration_sarvam_smoke.py -v
```

---

## Privacy & Data Handling

- **Isolated browser sessions:** Public visitors receive a server-issued, HMAC-SHA256-signed `HttpOnly; SameSite=Lax` cookie (`hisab_session`). Separate browsers cannot view, edit, delete, or reset each other's ledgers. Expired anonymous demo sessions are automatically purged after 7 days (`HISAB_SESSION_TTL_SECONDS`).
- **Sarvam AI processing disclosure:** Voice recordings, uploaded receipts, and AI questions are transmitted server-side to Sarvam AI APIs for transcription, OCR, reasoning, translation, and speech synthesis. This is disclosed in all 11 languages in the application footer.
- **Minimal retention & privacy-safe logs:** Raw uploaded receipt bytes are dropped from memory once Document AI finishes; only confirmed structured fields and line items are persisted. Structured server logs record correlation IDs, operation names, durations, and safe error codes — never API keys, transcripts, receipt text, or financial amounts.

---

## Error Handling & Graceful Degradation

- **Bounded retries without compounding:** The `AsyncSarvamAI` client is initialized with `max_retries=0`, and a single centralized reliability layer (`backend/sarvam_service.py`) handles per-operation timeouts, `Retry-After` headers, and at most one retry for transient `429`/`5xx`/network failures (never retrying `400`/`401`/`402`/`403`/`422`).
- **Graceful translation fallback:** If `mayura:v1` fails for a transient reason, HisabVoice falls back to `sarvam-translate:v1`; if both fail, it preserves the verified English financial answer and surfaces an explicit fallback badge rather than failing the request.
- **Graceful TTS fallback:** If `bulbul:v4-flash` is unavailable, Q&A and Voice Coach still return the localized text immediately with an accessible manual **Retry voice** button calling `/api/tts-retry`.
- **Honest outage UI:** If the backend is unreachable, HisabVoice displays a localized error alert with a Retry action rather than rendering a misleading default `₹25,000` balance.

---

## Honest Technical Limitations

1. **Single-instance SQLite architecture:** Because SQLite WAL storage and in-memory rate limits, concurrency gates, idempotency records, and Voice Coach caching live in one process, production deployments must run a single instance (`workers=1`).
2. **REST audio duration cap:** Saaras v4 REST transcription enforces a 30-second clip limit; the browser automatically stops live recording at 28 seconds with a visible countdown.
3. **Speaker persona coverage:** In `sarvamai==0.1.52`, Malayalam (`ml-IN`) and Odia (`od-IN`) do not expose dedicated native Bulbul v4-flash persona IDs in the SDK's literal speaker list, so they use verified fallback speakers (`simran_en_customer` and `aparna_hi_customer`).
4. **Regional translation review:** All 11 UI dictionaries pass automated completeness, non-English fallback, and Unicode mixed-script purity tests, but regional copy has not yet undergone formal review by native linguists for every language.
5. **No bank / SMS sync or user accounts:** HisabVoice intentionally focuses on zero-friction, anonymous voice-and-receipt capture without requiring OAuth sign-in, bank credentials, or SMS permissions.

---

## Future Improvements

- **Semantic Merchant & Category Retrieval (Sarvam Embeddings):** Evaluate integrating `embeddinggemma-2` (`/v2/embeddings`) for multilingual merchant/category fuzzy matching once users accumulate multi-month ledgers where lexical substring search falls short.
- **Multi-Month Insights & Recurring Bills:** Month-over-month category trend views, recurring AutoPay tracking, and downloadable CSV/PDF monthly statements.
- **Horizontal Scaling Path:** Swap SQLite and in-memory guards for PostgreSQL + Redis when moving beyond single-instance hackathon traffic.
- **Installable PWA & Share-Sheet Integration:** Offline voice/receipt queueing and direct "Share receipt to HisabVoice" support on mobile devices.

---

## Hackathon Details

- **Event:** Sarvam AI Year-End Hackathon
- **Focus:** Multilingual Indian consumer fintech powered by six genuine Sarvam AI integrations (`saaras:v4`, `sarvam-prism`, `sarvam-105b-conversations`, Document AI, `mayura:v1`, and `bulbul:v4-flash`).
- **Team & Submission Links:** Maintainer repository [`yoursharsh/sarvam-hack`](https://github.com/yoursharsh/sarvam-hack) · Live demo: [https://hisabvoice.pages.dev](https://hisabvoice.pages.dev) (direct: [https://hisabvoice.up.railway.app/](https://hisabvoice.up.railway.app/)) · Demo video link pending prior to final submission.
