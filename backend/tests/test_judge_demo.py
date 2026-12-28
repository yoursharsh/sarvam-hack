"""Isolated Phase 3 Judge Demo tests: session isolation, safe demo reset, pipeline trace, and sample asset.

Strictly uses temporary SQLite databases and mocked async Sarvam SDK clients:
- Never touches backend/hisab.db
- Never makes live chargeable Sarvam API calls
"""

from __future__ import annotations

import base64
import io
import json
import os
import sqlite3
import struct
import sys
import tempfile
import unittest
import zipfile
import zlib
from datetime import date
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch

os.environ["HISAB_SKIP_INIT_ON_IMPORT"] = "1"

REPO_ROOT = Path(__file__).resolve().parents[2]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from fastapi.testclient import TestClient  # noqa: E402

from backend import main, sarvam_service, security  # noqa: E402


def make_pcm_wav_bytes(duration_seconds: float, sample_rate: int = 16000) -> bytes:
    num_samples = max(1, int(round(duration_seconds * sample_rate)))
    data_size = num_samples * 2
    header = struct.pack(
        "<4sI4s4sIHHIIHH4sI",
        b"RIFF",
        36 + data_size,
        b"WAVE",
        b"fmt ",
        16,
        1,
        1,
        sample_rate,
        sample_rate * 2,
        2,
        16,
        b"data",
        data_size,
    )
    return header + (b"\x00\x01" * num_samples)


VALID_AUDIO_B64 = base64.b64encode(make_pcm_wav_bytes(0.25)).decode("ascii")


def make_chat_response(content: str) -> SimpleNamespace:
    return SimpleNamespace(
        choices=[SimpleNamespace(message=SimpleNamespace(content=content))]
    )


def make_valid_png_bytes() -> bytes:
    def _chunk(ctype: bytes, data: bytes) -> bytes:
        crc = zlib.crc32(ctype + data) & 0xFFFFFFFF
        return struct.pack(">I", len(data)) + ctype + data + struct.pack(">I", crc)

    return (
        b"\x89PNG\r\n\x1a\n"
        + _chunk(b"IHDR", struct.pack(">IIBBBBB", 2, 2, 8, 2, 0, 0, 0))
        + _chunk(b"IDAT", zlib.compress(b"\x00\xff\xff\xff\xff\xff\xff\x00\xff\xff\xff\xff\xff\xff"))
        + _chunk(b"IEND", b"")
    )


def make_zip_bytes(files: dict[str, str]) -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for name, content in files.items():
            zf.writestr(name, content.encode("utf-8"))
    return buf.getvalue()


class TestPhase3JudgeDemo(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.tmp_db = Path(self._tmp.name) / "phase3_test.db"
        self._orig_db = main.DB_PATH
        main.DB_PATH = self.tmp_db
        main.init_db(self.tmp_db, seed_demo=False)
        sarvam_service.IDEMPOTENCY_GUARD.clear()
        sarvam_service.reset_async_sarvam_client()
        security.RATE_LIMITER.clear()
        security.JOB_GATE.clear()
        security.SECRET_STORE.clear_cache()
        self.client = TestClient(main.app)

    def tearDown(self) -> None:
        sarvam_service.IDEMPOTENCY_GUARD.clear()
        sarvam_service.reset_async_sarvam_client()
        security.RATE_LIMITER.clear()
        security.JOB_GATE.clear()
        security.SECRET_STORE.clear_cache()
        main.DB_PATH = self._orig_db
        self._tmp.cleanup()

    def test_sample_voice_asset_exists_and_passes_backend_validation(self) -> None:
        wav_path = REPO_ROOT / "frontend" / "public" / "demo" / "sample-voice-expense.wav"
        self.assertTrue(wav_path.exists(), "Sample voice WAV asset must exist")
        raw = wav_path.read_bytes()
        clean_name, clean_mime, duration_s = sarvam_service.validate_audio_upload(
            raw, wav_path.name, "audio/wav", "hv_sample_check"
        )
        self.assertEqual(clean_name, "sample-voice-expense.wav")
        self.assertEqual(clean_mime, "audio/wav")
        self.assertIsNotNone(duration_s)
        self.assertGreater(duration_s, 1.0)
        self.assertLessEqual(duration_s, 28.0)

    def test_non_destructive_session_id_migration_preserves_legacy_rows(self) -> None:
        legacy_db = Path(self._tmp.name) / "legacy.db"
        conn = sqlite3.connect(legacy_db)
        conn.execute(
            """
            CREATE TABLE expenses (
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
            "INSERT INTO expenses (amount, category, merchant, date, notes, source, language) "
            "VALUES (240.0, 'Other', 'AI Subscription', '2026-12-27', 'Real user entry', 'voice', 'en-IN')"
        )
        conn.commit()
        conn.close()

        main.DB_PATH = legacy_db
        main.init_db(legacy_db, seed_demo=True)
        dash = main.build_dashboard(reference_date=date(2026, 12, 27), session_id="default")
        self.assertEqual(dash["all_time_transaction_count"], 1)
        self.assertEqual(dash["total_spent"], 240.0)
        self.assertFalse(dash["is_demo_session"])

    def test_demo_session_isolation_and_safe_reset_never_touches_real_data(self) -> None:
        ref = date(2026, 12, 27)
        # Seed a real user record in 'default'
        real_row = main.insert_expense(
            777.0,
            "Health",
            "Apollo Pharmacy",
            "2026-12-27",
            "Real user data",
            "manual",
            "en-IN",
            session_id="default",
            reference_date=ref,
        )

        # Resetting local personal ('default') session MUST be forbidden (403)
        personal_client = TestClient(main.app, headers={"X-Hisab-Mode": "personal"})
        r_default = personal_client.post("/api/demo/reset")
        self.assertEqual(r_default.status_code, 403)
        self.assertEqual(r_default.json()["error"]["code"], "DEMO_RESET_FORBIDDEN")

        # Isolated judge demo session gets a server-signed HttpOnly cookie and auto-seeds ₹3,000 exact
        demo_client = TestClient(main.app)
        with patch.object(main, "today_ist", return_value=ref):
            demo1 = demo_client.get("/api/dashboard")
            self.assertEqual(demo1.status_code, 200)
            self.assertIn(security.SESSION_COOKIE_NAME, demo_client.cookies)
            d1 = demo1.json()
            self.assertTrue(d1["is_demo_session"])
            self.assertEqual(d1["monthly_budget"], 25000.0)
            self.assertEqual(d1["total_spent"], 3000.0)
            self.assertEqual(d1["remaining_budget"], 22000.0)
            self.assertEqual(d1["transaction_count"], 5)
            self.assertEqual(len(d1["category_breakdown"]), 5)
            self.assertEqual(d1["avg_transaction_amount"], 600.0)

            # Demo session CANNOT delete or edit real user's expense (404)
            cross_del = demo_client.delete(f"/api/expenses/{real_row['id']}")
            self.assertEqual(cross_del.status_code, 404)

            # Mutate demo session budget + add expense
            self.assertEqual(
                demo_client.post("/api/budget", json={"monthly_budget": 40000}).status_code,
                200,
            )
            self.assertEqual(
                demo_client.post(
                    "/api/expenses",
                    json={
                        "amount": 500,
                        "category": "Food & Dining",
                        "merchant": "Demo Chai",
                        "date": "2026-12-27",
                    },
                ).status_code,
                200,
            )

            # Reset demo session restores exact reproducible state without touching 'default'
            reset_res = demo_client.post("/api/demo/reset")
            self.assertEqual(reset_res.status_code, 200)
            rd = reset_res.json()["dashboard"]
            self.assertEqual(rd["monthly_budget"], 25000.0)
            self.assertEqual(rd["total_spent"], 3000.0)
            self.assertEqual(rd["remaining_budget"], 22000.0)
            self.assertEqual(rd["transaction_count"], 5)

            # Real user ('default') data untouched!
            real_dash = personal_client.get("/api/dashboard").json()
            self.assertFalse(real_dash["is_demo_session"])
            self.assertEqual(real_dash["all_time_transaction_count"], 1)
            self.assertEqual(real_dash["total_spent"], 777.0)

    def test_pipeline_trace_reports_only_real_executed_products_across_all_workflows(self) -> None:
        wav_path = REPO_ROOT / "frontend" / "public" / "demo" / "sample-voice-expense.wav"
        wav_bytes = wav_path.read_bytes()

        fake_client = MagicMock()
        # 1. Sample voice expense -> Saaras v4 + Prism + Sarvam 105B ONLY
        fake_client.speech_to_text.transcribe = AsyncMock(
            return_value=SimpleNamespace(
                transcript="Today I paid 150 rupees for an auto ride to Indiranagar.",
                language_code="en-IN",
            )
        )
        fake_client.decisions.create = AsyncMock(
            return_value=SimpleNamespace(
                answers={
                    "intent": SimpleNamespace(
                        choice="LOG_EXPENSE",
                        probabilities={"LOG_EXPENSE": 0.94, "ASK_QUESTION": 0.04, "AMBIGUOUS": 0.02},
                        confidence=0.91,
                    )
                }
            )
        )
        fake_client.chat.completions_v2 = AsyncMock(
            return_value=make_chat_response(
                json.dumps(
                    {
                        "amount": 150.0,
                        "category": "Transport",
                        "merchant": "Auto Ride",
                        "date": "2026-12-27",
                        "notes": "Indiranagar",
                        "confident": True,
                    }
                )
            )
        )

        with (
            patch.object(sarvam_service, "get_async_sarvam_client", return_value=fake_client),
            patch.object(main, "today_ist", return_value=date(2026, 12, 27)),
        ):
            r_voice = self.client.post(
                "/api/voice-log",
                files={"file": ("sample-voice-expense.wav", wav_bytes, "audio/wav")},
                data={"language": "hi-IN", "speech_language": "auto"},
                headers={"X-Hisab-Session": "demo_trace01"},
            )
        self.assertEqual(r_voice.status_code, 200)
        voice_trace = r_voice.json()["pipeline_trace"]
        self.assertEqual(
            [s["product_id"] for s in voice_trace],
            ["saaras_v4", "prism", "sarvam_105b"],
        )
        self.assertAlmostEqual(voice_trace[1]["confidence"], 0.94)
        self.assertNotIn("confidence", voice_trace[0])  # Never fabricated for Saaras

        # 2. Hindi Q&A -> Prism + 105B (interpret + answer) + Mayura + Bulbul; English Q&A -> omits Mayura!
        fake_client.decisions.create = AsyncMock(
            return_value=SimpleNamespace(
                answers={
                    "intent": SimpleNamespace(
                        choice="ASK_QUESTION",
                        probabilities={"LOG_EXPENSE": 0.02, "ASK_QUESTION": 0.95, "AMBIGUOUS": 0.03},
                        confidence=0.90,
                    )
                }
            )
        )
        food_query_json = json.dumps(
            {"query_type": "category_spend", "period": "this_month", "category": "Food & Dining"}
        )
        fake_client.chat.completions_v2 = AsyncMock(
            side_effect=[
                make_chat_response(food_query_json),
                make_chat_response("You spent ₹380 on food this month."),
                make_chat_response(food_query_json),
                make_chat_response("You spent ₹380 on food this month."),
            ]
        )
        fake_client.text.translate = AsyncMock(
            return_value=SimpleNamespace(translated_text="इस महीने खाने पर ₹380 खर्च हुए।")
        )
        fake_client.text_to_speech.convert = AsyncMock(
            return_value=SimpleNamespace(audios=[VALID_AUDIO_B64])
        )

        with patch.object(sarvam_service, "get_async_sarvam_client", return_value=fake_client):
            r_qa_hi = self.client.post(
                "/api/voice-ask-text",
                json={"query": "इस महीने खाने पर कितना खर्च हुआ?", "language": "hi-IN"},
                headers={"X-Hisab-Session": "demo_trace01"},
            )
            r_qa_en = self.client.post(
                "/api/voice-ask-text",
                json={"query": "How much did I spend on food this month?", "language": "en-IN"},
                headers={"X-Hisab-Session": "demo_trace01"},
            )

        self.assertEqual(
            [s["product_id"] for s in r_qa_hi.json()["pipeline_trace"]],
            ["prism", "sarvam_105b", "sarvam_105b", "mayura", "bulbul_v4"],
        )
        self.assertEqual(
            [s["product_id"] for s in r_qa_en.json()["pipeline_trace"]],
            ["prism", "sarvam_105b", "sarvam_105b", "bulbul_v4"],
        )

        # 3. Receipt scan -> Document AI + Sarvam 105B ONLY
        fake_client.doc_ai.parse = AsyncMock(return_value=SimpleNamespace(job_id="job_demo_r1"))
        fake_client.doc_ai.get_status = AsyncMock(return_value=SimpleNamespace(status="completed"))
        fake_client.doc_ai.get_download_url = AsyncMock(
            return_value=SimpleNamespace(url="https://example.invalid/demo.zip")
        )
        fake_client.chat.completions_v2 = AsyncMock(
            return_value=make_chat_response(
                json.dumps(
                    {
                        "merchant": "Dakshin Spice Kitchen",
                        "date": "2026-12-27",
                        "category": "Food & Dining",
                        "currency": "INR",
                        "subtotal": 560.0,
                        "tax_total": 28.0,
                        "tax_inclusive": False,
                        "discount_total": None,
                        "grand_total": 588.0,
                        "items": [
                            {"name": "Masala Dosa", "quantity": 2, "unit_price": 110.0, "line_total": 220.0},
                            {"name": "Filter Coffee", "quantity": 2, "unit_price": 60.0, "line_total": 120.0},
                        ],
                        "notes": "Synthetic receipt",
                        "confident": True,
                    }
                )
            )
        )
        fake_http = AsyncMock()
        fake_http.__aenter__.return_value = fake_http
        fake_http.get = AsyncMock(
            return_value=SimpleNamespace(
                content=make_zip_bytes({"bill.md": "DAKSHIN SPICE KITCHEN\nGRAND TOTAL Rs. 588.00"}),
                raise_for_status=lambda: None,
            )
        )

        with (
            patch.object(sarvam_service, "get_async_sarvam_client", return_value=fake_client),
            patch.object(sarvam_service.httpx, "AsyncClient", return_value=fake_http),
            patch.object(main, "today_ist", return_value=date(2026, 12, 27)),
        ):
            r_rcpt = self.client.post(
                "/api/scan-receipt",
                files={"file": ("dakshin-spice-demo-receipt.png", make_valid_png_bytes(), "image/png")},
                data={"language": "en-IN"},
                headers={"X-Hisab-Session": "demo_trace01"},
            )
        self.assertEqual(r_rcpt.status_code, 200)
        self.assertEqual(
            [s["product_id"] for s in r_rcpt.json()["pipeline_trace"]],
            ["doc_ai", "sarvam_105b"],
        )

        # 4. Impulse check (hi-IN) -> Prism + 105B + Mayura; Voice coach (hi-IN) -> 105B + Mayura + Bulbul
        fake_client.decisions.create = AsyncMock(
            return_value=SimpleNamespace(
                answers={
                    "verdict": SimpleNamespace(
                        choice="WAIT",
                        probabilities={"BUY": 0.10, "WAIT": 0.78, "SKIP": 0.12},
                        confidence=0.66,
                    ),
                    "impact": SimpleNamespace(score=5.0, confidence=0.80, legend={"5": "Moderate"}),
                }
            )
        )
        fake_client.chat.completions_v2 = AsyncMock(
            return_value=make_chat_response("Wait 48 hours before spending ₹5,499.")
        )
        with patch.object(sarvam_service, "get_async_sarvam_client", return_value=fake_client):
            r_imp = self.client.post(
                "/api/impulse-check",
                json={"item": "दौड़ने के जूते", "price": 5499, "language": "hi-IN"},
                headers={"X-Hisab-Session": "demo_trace01"},
            )
            r_coach = self.client.post(
                "/api/voice-coach",
                json={"language": "hi-IN"},
                headers={"X-Hisab-Session": "demo_trace01"},
            )

        self.assertEqual(
            [s["product_id"] for s in r_imp.json()["pipeline_trace"]],
            ["prism", "sarvam_105b", "mayura"],
        )
        self.assertEqual(
            [s["product_id"] for s in r_coach.json()["pipeline_trace"]],
            ["sarvam_105b", "mayura", "bulbul_v4"],
        )


if __name__ == "__main__":
    unittest.main()
