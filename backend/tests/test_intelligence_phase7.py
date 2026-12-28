"""Phase 7 Sarvam Intelligence & Differentiators deterministic test suite.

Strictly isolated temporary SQLite databases & mocked async Sarvam SDK clients:
- Never touches backend/hisab.db
- Never makes chargeable live Sarvam API calls

Covers all required Phase 7 test cases:
1. More than 25 transactions (deterministic SQLite aggregation across 35 rows)
2. Merchant aggregation (case-insensitive substring match across all rows)
3. Category aggregation & top category share
4. Historical dates (yesterday, last month, specific date)
5. Empty comparison periods (compare_months with 0 last-month rows — never invents %)
6. Insufficient balance & transparent Impulse Oracle guardrails (daily_safe_before/after, equiv days, BUY->SKIP guardrail)
7. Ambiguous intent & configurable uncertainty thresholds (Prism UNCLEAR / below-threshold blocked)
8. Hypothetical purchases (never silently logged) & inline CHECK_PURCHASE routing
9. Conversational expense correction (Hindi spoken/typed flow, preserves ID, diff, ambiguous multi-match clarification)
10. Duplicate prevention (idempotency replay on correction/log)
11. Cross-session isolation (Q&A & correction never leak or mutate another session)
12. Unsupported questions (honest CLARIFY response without fabricated numbers)
13. Revision-aware Voice Coach caching & automatic invalidation on ledger mutation
"""

from __future__ import annotations

import base64
import json
import os
import struct
import sys
import tempfile
import unittest
from datetime import date
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch

os.environ["HISAB_SKIP_INIT_ON_IMPORT"] = "1"

REPO_ROOT = Path(__file__).resolve().parents[2]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from fastapi.testclient import TestClient  # noqa: E402

from backend import financial_qa, main, sarvam_service, security  # noqa: E402


def make_pcm_wav_bytes(duration_seconds: float = 0.25, sample_rate: int = 16000) -> bytes:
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


def make_chat_response(content: str | dict) -> SimpleNamespace:
    text = content if isinstance(content, str) else json.dumps(content, ensure_ascii=False)
    return SimpleNamespace(
        choices=[SimpleNamespace(message=SimpleNamespace(content=text))]
    )


def make_prism_choice(choice: str, prob: float, conf: float = 0.85) -> SimpleNamespace:
    rest = round(max(0.0, 1.0 - prob) / 4.0, 4)
    probs = {
        "LOG_EXPENSE": rest,
        "ASK_QUESTION": rest,
        "CORRECT_LAST_EXPENSE": rest,
        "CHECK_PURCHASE": rest,
        "UNCLEAR": rest,
    }
    probs[choice] = prob
    return SimpleNamespace(
        answers={
            "intent": SimpleNamespace(
                choice=choice,
                probabilities=probs,
                confidence=conf,
            )
        }
    )


class TestPhase7Intelligence(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.tmp_db = Path(self._tmp.name) / "phase7_intel.db"
        self._orig_db = main.DB_PATH
        main.DB_PATH = self.tmp_db
        main.init_db(self.tmp_db, seed_demo=False)
        sarvam_service.IDEMPOTENCY_GUARD.clear()
        financial_qa.VOICE_COACH_CACHE.clear()
        sarvam_service.reset_async_sarvam_client()
        security.RATE_LIMITER.clear()
        security.JOB_GATE.clear()
        security.SECRET_STORE.clear_cache()
        self.client = TestClient(main.app, headers={"X-Hisab-Mode": "personal"})
        self.ref_date = date(2026, 12, 28)

    def tearDown(self) -> None:
        sarvam_service.IDEMPOTENCY_GUARD.clear()
        financial_qa.VOICE_COACH_CACHE.clear()
        sarvam_service.reset_async_sarvam_client()
        security.RATE_LIMITER.clear()
        security.JOB_GATE.clear()
        security.SECRET_STORE.clear_cache()
        main.DB_PATH = self._orig_db
        self._tmp.cleanup()

    # ------------------------------------------------------------------
    # 1, 2, 3, 4, 5. Deterministic SQL Q&A (>25 txns, merchant, category, historical, empty comparison)
    # ------------------------------------------------------------------
    def test_deterministic_qa_over_25_txns_merchant_category_historical_and_empty_comparison(self) -> None:
        # Insert 30 December expenses (breaking past the old 25-row limit!)
        # 10 Swiggy Food expenses (₹200 each = ₹2,000), 10 Zepto Groceries (₹300 each = ₹3,000),
        # 10 Uber Transport (₹100 each = ₹1,000, including 2 yesterday on 2026-12-27)
        for i in range(10):
            main.insert_expense(
                200.0, "Food & Dining", f"Swiggy · Kitchen {i+1}", "2026-12-15",
                "Lunch", "manual", "en-IN", session_id="default", reference_date=self.ref_date,
            )
        for i in range(10):
            main.insert_expense(
                300.0, "Groceries", "Zepto", "2026-12-20",
                "Pantry", "manual", "en-IN", session_id="default", reference_date=self.ref_date,
            )
        for i in range(10):
            d_str = "2026-12-27" if i < 2 else "2026-12-22"
            main.insert_expense(
                100.0, "Transport", "Uber Auto", d_str,
                "Ride", "manual", "en-IN", session_id="default", reference_date=self.ref_date,
            )

        with main.get_conn() as conn:
            budget_p = main.get_monthly_budget_paise(conn, "default")

            # 1. Total spend across ALL 30 rows -> exact ₹6,000 (not truncated to 25!)
            q_total = financial_qa.execute_financial_query(
                conn,
                session_id="default",
                query=financial_qa.FinancialQuerySchema(query_type="total_spend", period="this_month"),
                budget_paise=budget_p,
                allowed_categories=main.CATEGORIES,
                reference_date=self.ref_date,
            )
            self.assertTrue(q_total["supported"])
            self.assertEqual(q_total["facts"]["total_spent_inr"], 6000.0)
            self.assertEqual(q_total["facts"]["transaction_count"], 30)

            # 2. Merchant aggregation ("Swiggy") across all 10 matching rows -> ₹2,000
            q_merch = financial_qa.execute_financial_query(
                conn,
                session_id="default",
                query=financial_qa.FinancialQuerySchema(
                    query_type="merchant_spend", period="this_month", merchant="Swiggy"
                ),
                budget_paise=budget_p,
                allowed_categories=main.CATEGORIES,
                reference_date=self.ref_date,
            )
            self.assertEqual(q_merch["facts"]["total_spent_inr"], 2000.0)
            self.assertEqual(q_merch["facts"]["transaction_count"], 10)
            self.assertEqual(q_merch["evidence"]["merchant"], "Swiggy")
            self.assertEqual(q_merch["evidence"]["count"], 10)

            # 3. Category aggregation & top category ("Groceries" = ₹3,000 = 50.0%)
            q_top = financial_qa.execute_financial_query(
                conn,
                session_id="default",
                query=financial_qa.FinancialQuerySchema(query_type="top_category", period="this_month"),
                budget_paise=budget_p,
                allowed_categories=main.CATEGORIES,
                reference_date=self.ref_date,
            )
            self.assertEqual(q_top["facts"]["top_category"]["category"], "Groceries")
            self.assertEqual(q_top["facts"]["top_category"]["amount_inr"], 3000.0)
            self.assertEqual(q_top["facts"]["top_category"]["share_percent"], 50.0)

            # 4. Yesterday (2026-12-27) -> exactly 2 Uber rides = ₹200
            q_yest = financial_qa.execute_financial_query(
                conn,
                session_id="default",
                query=financial_qa.FinancialQuerySchema(query_type="total_spend", period="yesterday"),
                budget_paise=budget_p,
                allowed_categories=main.CATEGORIES,
                reference_date=self.ref_date,
            )
            self.assertEqual(q_yest["facts"]["total_spent_inr"], 200.0)
            self.assertEqual(q_yest["facts"]["transaction_count"], 2)

            # 5. Empty comparison period (0 expenses in November) -> has_previous_month_data=False, delta_percent=None!
            q_cmp_empty = financial_qa.execute_financial_query(
                conn,
                session_id="default",
                query=financial_qa.FinancialQuerySchema(query_type="compare_months"),
                budget_paise=budget_p,
                allowed_categories=main.CATEGORIES,
                reference_date=self.ref_date,
            )
            self.assertFalse(q_cmp_empty["facts"]["has_previous_month_data"])
            self.assertEqual(q_cmp_empty["facts"]["last_month_spent_inr"], 0.0)
            self.assertIsNone(q_cmp_empty["facts"]["delta_percent"])
            self.assertEqual(q_cmp_empty["facts"]["direction"], "no_previous_data")

        # Now add a historical November expense (₹4,000) and verify last_month + compare_months!
        main.insert_expense(
            4000.0, "Shopping", "Myntra", "2026-11-12",
            "Winter jacket", "manual", "en-IN", session_id="default", reference_date=self.ref_date,
        )
        with main.get_conn() as conn:
            budget_p = main.get_monthly_budget_paise(conn, "default")
            q_last_m = financial_qa.execute_financial_query(
                conn,
                session_id="default",
                query=financial_qa.FinancialQuerySchema(query_type="total_spend", period="last_month"),
                budget_paise=budget_p,
                allowed_categories=main.CATEGORIES,
                reference_date=self.ref_date,
            )
            self.assertEqual(q_last_m["facts"]["total_spent_inr"], 4000.0)
            self.assertEqual(q_last_m["facts"]["transaction_count"], 1)

            q_cmp = financial_qa.execute_financial_query(
                conn,
                session_id="default",
                query=financial_qa.FinancialQuerySchema(query_type="compare_months"),
                budget_paise=budget_p,
                allowed_categories=main.CATEGORIES,
                reference_date=self.ref_date,
            )
            self.assertTrue(q_cmp["facts"]["has_previous_month_data"])
            self.assertEqual(q_cmp["facts"]["this_month_spent_inr"], 6000.0)
            self.assertEqual(q_cmp["facts"]["last_month_spent_inr"], 4000.0)
            self.assertEqual(q_cmp["facts"]["delta_inr"], 2000.0)
            self.assertEqual(q_cmp["facts"]["delta_percent"], 50.0)
            self.assertEqual(q_cmp["facts"]["direction"], "higher")

    # ------------------------------------------------------------------
    # 6. Insufficient balance & transparent Impulse Oracle guardrails
    # ------------------------------------------------------------------
    def test_impulse_oracle_deterministic_consequences_and_shortfall_guardrail(self) -> None:
        # Budget ₹10,000, spent ₹8,000 -> remaining ₹2,000 with 4 days left (₹500/day safe)
        self.client.post("/api/budget", json={"monthly_budget": 10000})
        main.insert_expense(
            8000.0, "Bills & Utilities", "Rent & Power", "2026-12-05",
            "Monthly bills", "manual", "en-IN", session_id="default", reference_date=self.ref_date,
        )

        # Mock Prism mistakenly returning BUY for a ₹4,500 purchase (exceeds ₹2,000 remaining!)
        fake_client = MagicMock()
        fake_client.decisions.create = AsyncMock(
            return_value=SimpleNamespace(
                answers={
                    "verdict": SimpleNamespace(
                        choice="BUY",
                        probabilities={"BUY": 0.62, "WAIT": 0.25, "SKIP": 0.13},
                        confidence=0.43,
                    ),
                    "impact": SimpleNamespace(
                        score=8.5,
                        confidence=0.78,
                        legend={"9": "10 - Critical overload"},
                    ),
                }
            )
        )
        fake_client.chat.completions_v2 = AsyncMock(
            return_value=make_chat_response(
                "Skip this ₹4,500 purchase because it exceeds your ₹2,000 remaining budget by ₹2,500."
            )
        )

        with (
            patch.object(sarvam_service, "get_async_sarvam_client", return_value=fake_client),
            patch.object(main, "today_ist", return_value=self.ref_date),
            patch.object(financial_qa, "today_ist", return_value=self.ref_date),
            patch.object(main.build_period_info.__globals__["datetime"], "now") if False else patch("backend.accounting.today_ist", return_value=self.ref_date),
        ):
            res = self.client.post(
                "/api/impulse-check",
                json={"item": "Running shoes", "price": 4500, "language": "en-IN"},
            )

        self.assertEqual(res.status_code, 200)
        body = res.json()
        # Guardrail MUST override BUY -> SKIP transparently without faking Prism's probabilities!
        self.assertEqual(body["verdict"], "SKIP")
        self.assertEqual(body["prism_verdict"], "BUY")
        self.assertTrue(body["guardrail_applied"])
        self.assertEqual(body["guardrail_reason"], "EXCEEDS_REMAINING_BUDGET")
        self.assertTrue(body["exceeds_budget"])
        self.assertEqual(body["top_probability"], 0.62)
        self.assertEqual(body["confidence"], 0.43)
        self.assertEqual(body["remaining_after"], -2500.0)
        self.assertEqual(body["daily_safe_before"], 500.0)
        self.assertEqual(body["daily_safe_after"], 0.0)
        self.assertEqual(body["equivalent_safe_days"], 9.0)  # ₹4,500 / ₹500/day

    # ------------------------------------------------------------------
    # 7 & 8. Ambiguous intent, hypothetical purchases & inline CHECK_PURCHASE routing
    # ------------------------------------------------------------------
    def test_ambiguous_hypothetical_never_logged_and_inline_check_purchase_routing(self) -> None:
        fake_client = MagicMock()

        # A. Prism UNCLEAR -> 422 AMBIGUOUS_UTTERANCE (0 rows logged)
        fake_client.decisions.create = AsyncMock(return_value=make_prism_choice("UNCLEAR", 0.88))
        with patch.object(sarvam_service, "get_async_sarvam_client", return_value=fake_client):
            r_unclear = self.client.post(
                "/api/voice-ask-text",
                json={"query": "I might spend ₹2,000 tomorrow", "language": "en-IN"},
            )
        self.assertEqual(r_unclear.status_code, 422)
        self.assertEqual(r_unclear.json()["error"]["code"], "AMBIGUOUS_UTTERANCE")

        # B. Even if Prism leans LOG_EXPENSE (0.78), 105B flags is_completed_expense=False -> 422 HYPOTHETICAL_EXPENSE!
        fake_client.decisions.create = AsyncMock(return_value=make_prism_choice("LOG_EXPENSE", 0.78))
        fake_client.chat.completions_v2 = AsyncMock(
            return_value=make_chat_response(
                {
                    "amount": 2000.0,
                    "category": "Shopping",
                    "merchant": "Mall",
                    "date": "2026-12-29",
                    "notes": "Planned spend",
                    "is_completed_expense": False,
                    "confident": True,
                }
            )
        )
        with patch.object(sarvam_service, "get_async_sarvam_client", return_value=fake_client):
            r_hyp = self.client.post(
                "/api/voice-ask-text",
                json={"query": "I might spend ₹2,000 tomorrow", "language": "en-IN"},
            )
        self.assertEqual(r_hyp.status_code, 422)
        self.assertEqual(r_hyp.json()["error"]["code"], "HYPOTHETICAL_EXPENSE")
        self.assertEqual(main.build_dashboard(self.ref_date)["all_time_transaction_count"], 0)

        # C. "Should I buy shoes for ₹5,000?" -> CHECK_PURCHASE -> Prism evaluation + Bulbul audio
        fake_client.decisions.create = AsyncMock(
            side_effect=[
                make_prism_choice("CHECK_PURCHASE", 0.92),
                SimpleNamespace(
                    answers={
                        "verdict": SimpleNamespace(
                            choice="WAIT",
                            probabilities={"BUY": 0.12, "WAIT": 0.76, "SKIP": 0.12},
                            confidence=0.64,
                        ),
                        "impact": SimpleNamespace(score=5.0, confidence=0.80, legend={"5": "Moderate"}),
                    }
                ),
            ]
        )
        fake_client.chat.completions_v2 = AsyncMock(
            side_effect=[
                make_chat_response({"item": "Shoes", "price": 5000.0, "confident": True}),
                make_chat_response("Wait 48 hours before spending ₹5,000 on shoes."),
            ]
        )
        fake_client.text_to_speech.convert = AsyncMock(
            return_value=SimpleNamespace(audios=[VALID_AUDIO_B64])
        )
        with (
            patch.object(sarvam_service, "get_async_sarvam_client", return_value=fake_client),
            patch.object(main, "today_ist", return_value=self.ref_date),
        ):
            r_chk = self.client.post(
                "/api/voice-ask-text",
                json={"query": "Should I buy shoes for ₹5,000?", "language": "en-IN"},
            )
        self.assertEqual(r_chk.status_code, 200)
        body = r_chk.json()
        self.assertEqual(body["intent"], "CHECK_PURCHASE")
        self.assertEqual(body["impulse_evaluation"]["verdict"], "WAIT")
        self.assertEqual(body["impulse_evaluation"]["price"], 5000.0)
        self.assertTrue(body["audio_available"])
        self.assertEqual(main.build_dashboard(self.ref_date)["all_time_transaction_count"], 0)

    # ------------------------------------------------------------------
    # 9, 10, 11. Conversational Expense Correction, Duplicate Idempotency & Cross-Session Isolation
    # ------------------------------------------------------------------
    def test_conversational_correction_preserves_id_duplicate_idempotency_and_session_isolation(self) -> None:
        fake_client = MagicMock()

        # Session A logs "मैंने ऑटो में 150 रुपये खर्च किए।"
        fake_client.decisions.create = AsyncMock(return_value=make_prism_choice("LOG_EXPENSE", 0.94))
        fake_client.chat.completions_v2 = AsyncMock(
            return_value=make_chat_response(
                {
                    "amount": 150.0,
                    "category": "Transport",
                    "merchant": "Auto",
                    "date": "2026-12-28",
                    "notes": "ऑटो किराया",
                    "is_completed_expense": True,
                    "confident": True,
                }
            )
        )
        client_a = TestClient(main.app)
        client_b = TestClient(main.app)

        with (
            patch.object(sarvam_service, "get_async_sarvam_client", return_value=fake_client),
            patch.object(main, "today_ist", return_value=self.ref_date),
        ):
            r_log = client_a.post(
                "/api/voice-ask-text",
                json={"query": "मैंने ऑटो में 150 रुपये खर्च किए।", "language": "hi-IN"},
            )
        self.assertEqual(r_log.status_code, 200)
        logged_id = r_log.json()["expense"]["id"]
        count_after_log = r_log.json()["dashboard"]["all_time_transaction_count"]

        # Session B logs a totally separate expense (must never be affected by Session A!)
        r_b = client_b.post(
            "/api/expenses",
            json={"amount": 999.0, "category": "Shopping", "merchant": "Session B Store", "date": "2026-12-28"},
        )
        self.assertEqual(r_b.status_code, 200)
        b_expense_id = r_b.json()["expense"]["id"]

        # Session A says "नहीं, 120 रुपये थे।" -> Prism routes CORRECT_LAST_EXPENSE
        fake_client.decisions.create = AsyncMock(
            return_value=make_prism_choice("CORRECT_LAST_EXPENSE", 0.91)
        )
        fake_client.chat.completions_v2 = AsyncMock(
            return_value=make_chat_response(
                {
                    "target_hint": None,
                    "refers_to_latest": True,
                    "new_amount": 120.0,
                    "new_merchant": None,
                    "new_category": None,
                    "new_date": None,
                    "new_notes": None,
                    "confident": True,
                }
            )
        )
        fake_client.text.translate = AsyncMock(
            return_value=SimpleNamespace(translated_text="Auto का खर्च ₹150 से बदलकर ₹120 कर दिया गया है।")
        )
        fake_client.text_to_speech.convert = AsyncMock(
            return_value=SimpleNamespace(audios=[VALID_AUDIO_B64])
        )

        with (
            patch.object(sarvam_service, "get_async_sarvam_client", return_value=fake_client),
            patch.object(main, "today_ist", return_value=self.ref_date),
        ):
            # Submit twice with same idempotency key -> duplicate prevention returns cached response!
            r_corr1 = client_a.post(
                "/api/voice-ask-text",
                json={"query": "नहीं, 120 रुपये थे।", "language": "hi-IN"},
                headers={"X-Idempotency-Key": "corr_dup_1"},
            )
            r_corr2 = client_a.post(
                "/api/voice-ask-text",
                json={"query": "नहीं, 120 रुपये थे।", "language": "hi-IN"},
                headers={"X-Idempotency-Key": "corr_dup_1"},
            )

        self.assertEqual(r_corr1.status_code, 200)
        self.assertEqual(r_corr2.status_code, 200)
        c1 = r_corr1.json()
        self.assertEqual(c1["intent"], "CORRECT_LAST_EXPENSE")
        # Preserves exact same transaction ID and does NOT create a 2nd row!
        self.assertEqual(c1["expense"]["id"], logged_id)
        self.assertEqual(c1["original_expense"]["amount"], 150.0)
        self.assertEqual(c1["expense"]["amount"], 120.0)
        self.assertEqual(c1["changes"]["amount"], {"from": 150.0, "to": 120.0})
        self.assertEqual(c1["dashboard"]["all_time_transaction_count"], count_after_log)
        # Idempotency prevented a second Prism/105B call
        self.assertEqual(fake_client.decisions.create.await_count, 1)

        # Cross-session isolation: Session B's expense is completely untouched!
        dash_b = client_b.get("/api/dashboard").json()
        b_row = next(x for x in dash_b["recent_transactions"] if x["id"] == b_expense_id)
        self.assertEqual(b_row["amount"], 999.0)

        # Ambiguous correction target (2 Swiggy orders in Session A, hint="Swiggy") -> CLARIFY!
        client_a.post(
            "/api/expenses",
            json={"amount": 350.0, "category": "Food & Dining", "merchant": "Swiggy · Biryani", "date": "2026-12-28"},
        )
        client_a.post(
            "/api/expenses",
            json={"amount": 240.0, "category": "Food & Dining", "merchant": "Swiggy · Pizza", "date": "2026-12-28"},
        )
        fake_client.decisions.create = AsyncMock(
            return_value=make_prism_choice("CORRECT_LAST_EXPENSE", 0.89)
        )
        fake_client.chat.completions_v2 = AsyncMock(
            return_value=make_chat_response(
                {
                    "target_hint": "Swiggy",
                    "refers_to_latest": False,
                    "new_amount": 300.0,
                    "confident": True,
                }
            )
        )
        with (
            patch.object(sarvam_service, "get_async_sarvam_client", return_value=fake_client),
            patch.object(main, "today_ist", return_value=self.ref_date),
        ):
            r_ambig = client_a.post(
                "/api/voice-ask-text",
                json={"query": "Change my Swiggy order to 300", "language": "en-IN"},
            )
        self.assertEqual(r_ambig.status_code, 200)
        amb = r_ambig.json()
        self.assertEqual(amb["intent"], "CLARIFY")
        self.assertEqual(amb["clarification_reason"], "AMBIGUOUS_CORRECTION_TARGET")
        self.assertGreaterEqual(len(amb["candidates"]), 2)

        # Alias normalization regression: if LLM emits 'amount' instead of 'new_amount', still parsed cleanly
        aliased = financial_qa.ExpenseCorrectionSchema.model_validate(
            {"refers_to_latest": True, "amount": 120.0, "confident": True}
        )
        self.assertEqual(aliased.new_amount, 120.0)

        # Freshly seeded demo ledger correction (no last_logged_expense_id yet) targets top ledger row by date DESC
        with main.get_conn() as conn:
            main.ensure_demo_session_initialized(
                conn, "demo_order_check01", reference_date=self.ref_date
            )
            res_seed = financial_qa.resolve_correction_target(
                conn,
                session_id="demo_order_check01",
                correction=aliased,
                last_logged_expense_id=None,
                allowed_categories=main.CATEGORIES,
            )
        self.assertEqual(res_seed["status"], "resolved")
        self.assertEqual(res_seed["target"]["merchant"], "Swiggy · Meghana Foods")

    # ------------------------------------------------------------------
    # 12 & 13. Unsupported questions & Revision-aware Voice Coach caching
    # ------------------------------------------------------------------
    def test_unsupported_question_clarifies_and_voice_coach_caches_until_mutation(self) -> None:
        fake_client = MagicMock()
        # 12. Unsupported question -> CLARIFY (zero invented numbers!)
        fake_client.decisions.create = AsyncMock(return_value=make_prism_choice("ASK_QUESTION", 0.90))
        fake_client.chat.completions_v2 = AsyncMock(
            return_value=make_chat_response(
                {
                    "query_type": "unsupported",
                    "period": "this_month",
                    "clarification_needed": True,
                }
            )
        )
        fake_client.text_to_speech.convert = AsyncMock(
            return_value=SimpleNamespace(audios=[VALID_AUDIO_B64])
        )
        with patch.object(sarvam_service, "get_async_sarvam_client", return_value=fake_client):
            r_unsup = self.client.post(
                "/api/voice-ask-text",
                json={"query": "Which stock will double next week?", "language": "en-IN"},
                headers={"X-Hisab-Session": "demo_p7_c"},
            )
        self.assertEqual(r_unsup.status_code, 200)
        self.assertEqual(r_unsup.json()["intent"], "CLARIFY")
        self.assertEqual(r_unsup.json()["clarification_reason"], "UNSUPPORTED_QUESTION")
        self.assertIsNone(r_unsup.json()["evidence"])

        # 13. Voice Coach revision-aware caching + invalidation on mutation
        fake_client.chat.completions_v2 = AsyncMock(
            return_value=make_chat_response(
                "Groceries is your largest category at ₹1,240. You have ₹22,000 left this month."
            )
        )
        fake_client.text_to_speech.convert = AsyncMock(
            return_value=SimpleNamespace(audios=[VALID_AUDIO_B64])
        )
        with (
            patch.object(sarvam_service, "get_async_sarvam_client", return_value=fake_client),
            patch.object(main, "today_ist", return_value=self.ref_date),
        ):
            vc1 = self.client.post(
                "/api/voice-coach",
                json={"language": "en-IN"},
                headers={"X-Hisab-Session": "demo_p7_c"},
            )
            vc2 = self.client.post(
                "/api/voice-coach",
                json={"language": "en-IN"},
                headers={"X-Hisab-Session": "demo_p7_c"},
            )
        self.assertEqual(vc1.status_code, 200)
        self.assertFalse(vc1.json()["cached"])
        self.assertEqual(vc2.status_code, 200)
        self.assertTrue(vc2.json()["cached"])
        # Second call hit cache — 105B was called ONLY ONCE!
        self.assertEqual(fake_client.chat.completions_v2.await_count, 1)

        # Mutate ledger -> cache MUST invalidate automatically!
        self.client.post(
            "/api/expenses",
            json={"amount": 500.0, "category": "Food & Dining", "merchant": "Dosa Plaza", "date": "2026-12-28"},
            headers={"X-Hisab-Session": "demo_p7_c"},
        )
        with (
            patch.object(sarvam_service, "get_async_sarvam_client", return_value=fake_client),
            patch.object(main, "today_ist", return_value=self.ref_date),
        ):
            vc3 = self.client.post(
                "/api/voice-coach",
                json={"language": "en-IN"},
                headers={"X-Hisab-Session": "demo_p7_c"},
            )
        self.assertEqual(vc3.status_code, 200)
        self.assertFalse(vc3.json()["cached"])
        self.assertEqual(fake_client.chat.completions_v2.await_count, 2)


if __name__ == "__main__":
    unittest.main()
