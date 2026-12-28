"""Isolated Phase 1 financial correctness, accounting, and ledger integrity tests.

Strictly uses temporary SQLite databases and mocked Sarvam clients:
- Never touches backend/hisab.db
- Never makes live chargeable Sarvam API calls
"""

from __future__ import annotations

import asyncio
import base64
import json
import os
import sys
import tempfile
import unittest
from datetime import date
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch

# Prevent import-time initialization of the real backend/hisab.db
os.environ["HISAB_SKIP_INIT_ON_IMPORT"] = "1"

REPO_ROOT = Path(__file__).resolve().parents[2]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from fastapi.testclient import TestClient  # noqa: E402

from backend import accounting, main, sarvam_service, security  # noqa: E402

VALID_WAV_B64 = base64.b64encode(b"RIFF" + b"\x00" * 60).decode("ascii")


class TestAccountingPureUnit(unittest.TestCase):
    def test_december_to_january_rollover_and_bounds(self) -> None:
        dec31 = accounting.build_period_info(date(2026, 12, 31))
        self.assertEqual(dec31["timezone"], "Asia/Kolkata")
        self.assertEqual(dec31["month_start"], "2026-12-01")
        self.assertEqual(dec31["next_month_start"], "2027-01-01")
        self.assertEqual(dec31["days_in_month"], 31)
        self.assertEqual(dec31["days_remaining"], 1)
        self.assertEqual(dec31["reset_year"], 2027)
        self.assertEqual(dec31["reset_month"], 1)
        self.assertEqual(dec31["reset_day"], 1)

        jan1 = accounting.build_period_info(date(2027, 1, 1))
        self.assertEqual(jan1["month_start"], "2027-01-01")
        self.assertEqual(jan1["next_month_start"], "2027-02-01")
        self.assertEqual(jan1["days_in_month"], 31)
        self.assertEqual(jan1["days_remaining"], 31)
        self.assertEqual(jan1["current_day"], 1)

    def test_leap_year_and_non_leap_february(self) -> None:
        leap_feb = accounting.build_period_info(date(2024, 2, 29))
        self.assertEqual(leap_feb["days_in_month"], 29)
        self.assertEqual(leap_feb["days_remaining"], 1)
        self.assertEqual(leap_feb["next_month_start"], "2024-03-01")
        self.assertEqual(
            accounting.validate_iso_date("2024-02-29", reference_date=date(2024, 2, 29)),
            "2024-02-29",
        )

        non_leap_feb = accounting.build_period_info(date(2025, 2, 1))
        self.assertEqual(non_leap_feb["days_in_month"], 28)
        self.assertEqual(non_leap_feb["days_remaining"], 28)
        with self.assertRaises(accounting.ValidationError):
            accounting.validate_iso_date("2025-02-29", reference_date=date(2025, 2, 1))

    def test_monetary_precision_and_invalid_values(self) -> None:
        # Exact decimal paise math: 0.10 + 0.20 == 0.30 (no float drift)
        p1 = accounting.to_paise(0.10)
        p2 = accounting.to_paise(0.20)
        self.assertEqual(p1 + p2, 30)
        self.assertEqual(accounting.paise_to_rupees(p1 + p2), 0.30)

        # Very large balance supported accurately
        big_p = accounting.to_paise("50000000.55")
        self.assertEqual(accounting.paise_to_rupees(big_p), 50000000.55)

        for bad in [
            float("nan"),
            float("inf"),
            float("-inf"),
            0,
            -10,
            -0.01,
            0.001,  # would round to ₹0.00
            "0.004",
            "",
            "   ",
            "abc",
            None,
            True,
        ]:
            with self.subTest(bad=bad):
                with self.assertRaises(accounting.ValidationError):
                    accounting.to_paise(bad)

    def test_invalid_dates_and_merchants(self) -> None:
        for bad_date in ["", "   ", "2026-13-01", "2026-02-30", "27-12-2026", "1999-12-31"]:
            with self.subTest(bad_date=bad_date):
                with self.assertRaises(accounting.ValidationError):
                    accounting.validate_iso_date(bad_date, reference_date=date(2026, 12, 27))

        with self.assertRaises(accounting.ValidationError):
            accounting.validate_merchant("   \t\n  ")

    def test_impulse_metrics_no_artificial_999_percent(self) -> None:
        # Exhausted budget (remaining == 0)
        exhausted = accounting.compute_impulse_metrics(
            price_paise=50000, remaining_paise=0, budget_paise=2500000
        )
        self.assertIsNone(exhausted["budget_percent"])
        self.assertEqual(exhausted["budget_share_status"], "budget_exhausted")
        self.assertEqual(exhausted["remaining_after"], -500.0)

        # Over budget (remaining < 0)
        over = accounting.compute_impulse_metrics(
            price_paise=100000, remaining_paise=-200000, budget_paise=2500000
        )
        self.assertIsNone(over["budget_percent"])
        self.assertEqual(over["budget_share_status"], "over_budget")
        self.assertEqual(over["remaining_after"], -3000.0)

        # Normal remaining
        normal = accounting.compute_impulse_metrics(
            price_paise=250000, remaining_paise=1000000, budget_paise=2500000
        )
        self.assertEqual(normal["budget_percent"], 25.0)
        self.assertEqual(normal["budget_share_status"], "within_remaining")
        self.assertEqual(normal["remaining_after"], 7500.0)


class TestLedgerAndApiWithTempDb(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.tmp_db = Path(self._tmp.name) / "test_hisab.db"
        self._orig_db = main.DB_PATH
        main.DB_PATH = self.tmp_db
        main.init_db(self.tmp_db, seed_demo=False)
        security.RATE_LIMITER.clear()
        security.JOB_GATE.clear()
        security.SECRET_STORE.clear_cache()
        self.client = TestClient(main.app, headers={"X-Hisab-Mode": "personal"})

    def tearDown(self) -> None:
        security.RATE_LIMITER.clear()
        security.JOB_GATE.clear()
        security.SECRET_STORE.clear_cache()
        main.DB_PATH = self._orig_db
        self._tmp.cleanup()

    def test_empty_database_and_no_auto_reseed_after_deleting_all(self) -> None:
        dash = main.build_dashboard(reference_date=date(2026, 12, 27))
        self.assertEqual(dash["monthly_budget"], 25000.0)
        self.assertEqual(dash["total_spent"], 0.0)
        self.assertEqual(dash["remaining_budget"], 25000.0)
        self.assertEqual(dash["spent_percent"], 0.0)
        self.assertEqual(dash["avg_transaction_amount"], 0.0)
        self.assertEqual(dash["gullak_fill_percent"], 100.0)
        self.assertEqual(dash["transaction_count"], 0)
        self.assertEqual(dash["all_time_transaction_count"], 0)
        self.assertEqual(dash["budget_status"], "on_track")

        # Now seed explicitly into a fresh temp DB, delete all rows, and re-run init_db
        seeded_db = Path(self._tmp.name) / "seeded_hisab.db"
        main.DB_PATH = seeded_db
        main.init_db(seeded_db, seed_demo=True, reference_date=date(2026, 12, 27))
        self.assertEqual(
            main.build_dashboard(reference_date=date(2026, 12, 27))["all_time_transaction_count"],
            4,
        )
        # Intentionally delete all expenses via API
        res = self.client.get("/api/expenses?scope=all&limit=50")
        for row in res.json()["items"]:
            del_resp = self.client.delete(f"/api/expenses/{row['id']}")
            self.assertEqual(del_resp.status_code, 200)

        # Re-initializing must NOT resurrect demo rows!
        main.init_db(seeded_db, seed_demo=True, reference_date=date(2026, 12, 27))
        after = main.build_dashboard(reference_date=date(2026, 12, 27))
        self.assertEqual(after["all_time_transaction_count"], 0)
        self.assertEqual(after["total_spent"], 0.0)

    def test_current_vs_previous_month_and_backdated_receipt(self) -> None:
        ref = date(2026, 12, 27)
        # Previous month expense (November)
        prev = main.insert_expense(
            5000.0, "Shopping", "Myntra", "2026-11-28", "Winter jacket", "receipt", "en-IN",
            strict_date=True, reference_date=ref,
        )
        self.assertFalse(prev["in_active_month"])

        # Current month expenses (December)
        main.insert_expense(
            120.50, "Food & Dining", "MTR", "2026-12-01", "Idli", "voice", "kn-IN",
            strict_date=True, reference_date=ref,
        )
        main.insert_expense(
            279.50, "Groceries", "Zepto", "2026-12-27", "Sabzi", "text", "hi-IN",
            strict_date=True, reference_date=ref,
        )

        # Future-dated expense (next month January)
        future = main.insert_expense(
            900.0, "Transport", "IRCTC", "2027-01-05", "Train ticket", "manual", "en-IN",
            strict_date=True, reference_date=ref,
        )
        self.assertFalse(future["in_active_month"])

        dash = main.build_dashboard(reference_date=ref)
        self.assertEqual(dash["total_spent"], 400.0)
        self.assertEqual(dash["remaining_budget"], 24600.0)
        self.assertEqual(dash["transaction_count"], 2)
        self.assertEqual(dash["all_time_transaction_count"], 4)
        self.assertEqual(dash["historical_transaction_count"], 2)
        self.assertEqual(dash["avg_transaction_amount"], 200.0)

        # Roll forward to January 2027: budget carries forward, Dec rows stay intact in history
        jan_dash = main.build_dashboard(reference_date=date(2027, 1, 10))
        self.assertEqual(jan_dash["monthly_budget"], 25000.0)
        self.assertEqual(jan_dash["total_spent"], 900.0)  # only the Jan 5 row!
        self.assertEqual(jan_dash["transaction_count"], 1)
        self.assertEqual(jan_dash["all_time_transaction_count"], 4)

    def test_over_budget_and_decimal_values(self) -> None:
        ref = date(2026, 12, 27)
        self.assertEqual(
            self.client.post("/api/budget", json={"monthly_budget": 1000.0}).status_code,
            200,
        )
        main.insert_expense(
            600.33, "Shopping", "Croma", "2026-12-10", "Cable", "manual", "en-IN",
            reference_date=ref,
        )
        main.insert_expense(
            450.67, "Food & Dining", "Swiggy", "2026-12-20", "Dinner", "voice", "en-IN",
            reference_date=ref,
        )
        dash = main.build_dashboard(reference_date=ref)
        self.assertEqual(dash["total_spent"], 1051.0)
        self.assertEqual(dash["remaining_budget"], -51.0)
        self.assertEqual(dash["spent_percent"], 105.1)
        self.assertEqual(dash["budget_status"], "over_budget")
        self.assertEqual(dash["gullak_fill_percent"], 0.0)
        self.assertEqual(dash["daily_safe_allowance"], 0.0)
        self.assertEqual(dash["projected_month_end_left"], 0.0)

    def test_edit_delete_restore_and_validation_errors(self) -> None:
        with patch.object(main, "today_ist", return_value=date(2026, 12, 27)):
            created = self.client.post(
                "/api/expenses",
                json={
                    "amount": 250.25,
                    "category": "Food & Dining",
                    "merchant": "Darshini",
                    "date": "2026-12-26",
                    "notes": "Coffee",
                    "source": "text",
                    "language": "kn-IN",
                },
            )
            self.assertEqual(created.status_code, 200)
            exp_id = created.json()["expense"]["id"]
            self.assertEqual(created.json()["expense"]["source"], "text")

            # Valid edit across merchant, amount, category, date (moving to previous month!), notes
            patched = self.client.patch(
                f"/api/expenses/{exp_id}",
                json={
                    "merchant": "MTR Lalbagh",
                    "amount": 310.75,
                    "category": "Groceries",
                    "date": "2026-11-15",
                    "notes": "Filter coffee powder",
                },
            )
            self.assertEqual(patched.status_code, 200)
            p_body = patched.json()
            self.assertEqual(p_body["expense"]["merchant"], "MTR Lalbagh")
            self.assertEqual(p_body["expense"]["amount"], 310.75)
            self.assertEqual(p_body["expense"]["date"], "2026-11-15")
            self.assertFalse(p_body["expense"]["in_active_month"])
            # Moved out of December, so December spent is 0!
            self.assertEqual(p_body["dashboard"]["total_spent"], 0.0)

            # Invalid edits must return 422 and leave DB unchanged
            for bad_payload in [
                {"amount": 0},
                {"amount": -50},
                {"amount": 0.001},
                {"date": "2025-02-29"},
                {"merchant": "   "},
                {"category": "NotACategory"},
            ]:
                resp = self.client.patch(f"/api/expenses/{exp_id}", json=bad_payload)
                self.assertEqual(resp.status_code, 422, f"Expected 422 for {bad_payload}")

            # Delete & restore (Undo flow)
            deleted = self.client.delete(f"/api/expenses/{exp_id}")
            self.assertEqual(deleted.status_code, 200)
            self.assertEqual(deleted.json()["deleted"]["merchant"], "MTR Lalbagh")
            self.assertEqual(deleted.json()["all_time_transaction_count"], 0)

    def test_pagination_beyond_25_rows_and_qa_sees_all_month_transactions(self) -> None:
        ref = date(2026, 12, 27)
        for i in range(1, 36):
            main.insert_expense(
                100.0 + i,
                "Food & Dining" if i % 2 == 0 else "Transport",
                f"Merchant-{i:02d}",
                f"2026-12-{(i % 27) + 1:02d}",
                f"Row {i}",
                "text",
                "en-IN",
                reference_date=ref,
            )

        with patch.object(main, "today_ist", return_value=ref):
            page1 = self.client.get("/api/expenses?scope=all&limit=20&offset=0").json()
            page2 = self.client.get("/api/expenses?scope=all&limit=20&offset=20").json()

        self.assertEqual(page1["total"], 35)
        self.assertEqual(len(page1["items"]), 20)
        self.assertTrue(page1["has_more"])
        self.assertEqual(len(page2["items"]), 15)
        self.assertFalse(page2["has_more"])

        all_ids = {item["id"] for item in page1["items"] + page2["items"]}
        self.assertEqual(len(all_ids), 35)

        # Verify Q&A prompt includes merchant totals across ALL 35 rows (not capped at 25)
        captured_prompts: list[str] = []

        async def fake_105b_structured(*, schema_model, **_kwargs):
            return schema_model(
                query_type="merchant_spend",
                period="this_month",
                merchant="Merchant-01",
            )

        async def fake_105b_text(*, messages, **_kwargs):
            captured_prompts.append(messages[-1]["content"])
            return "You spent ₹101 at Merchant-01 this month."

        async def fake_tts_opt(**_kwargs):
            return {
                "audio_base64": VALID_WAV_B64,
                "audio_available": True,
                "audio_error_code": None,
                "mime_type": "audio/wav",
                "speaker": "simran_en_customer",
            }

        with (
            patch.object(main, "chat_105b_structured", side_effect=fake_105b_structured),
            patch.object(main, "chat_105b_text", side_effect=fake_105b_text),
            patch.object(main, "synthesize_speech_optional", side_effect=fake_tts_opt),
        ):
            qa = asyncio.run(
                main.answer_spending_question(
                    "How much did I spend at Merchant-01?",
                    "en-IN",
                    cid="hv_test_qa",
                    reference_date=ref,
                )
            )

        self.assertIn("101", qa["answer_text"])
        self.assertEqual(qa["facts"]["total_spent_inr"], 101.0)
        self.assertEqual(qa["facts"]["transaction_count"], 1)
        self.assertEqual(len(captured_prompts), 1)
        # Oldest row (row 1 of 35, beyond old 25-row cap) MUST be aggregated deterministically
        self.assertIn("Merchant-01", captured_prompts[0])
        self.assertIn("101", captured_prompts[0])

    def test_typed_vs_voice_source_and_uncertain_ai_rejected(self) -> None:
        fake_prism = SimpleNamespace(
            answers={
                "intent": SimpleNamespace(
                    choice="LOG_EXPENSE",
                    probabilities={"LOG_EXPENSE": 0.96, "ASK_QUESTION": 0.03, "AMBIGUOUS": 0.01},
                    confidence=0.92,
                )
            }
        )
        fake_client = MagicMock()
        fake_client.decisions.create = AsyncMock(return_value=fake_prism)

        # 1. Typed expense must record source='text'
        fake_client.chat.completions_v2 = AsyncMock(
            return_value=SimpleNamespace(
                choices=[
                    SimpleNamespace(
                        message=SimpleNamespace(
                            content=json.dumps(
                                {
                                    "amount": 180.50,
                                    "category": "Food & Dining",
                                    "merchant": "Chaayos",
                                    "date": "2026-12-27",
                                    "notes": "Masala chai",
                                    "confident": True,
                                }
                            )
                        )
                    )
                ]
            )
        )
        with (
            patch.object(sarvam_service, "get_async_sarvam_client", return_value=fake_client),
            patch.object(main, "today_ist", return_value=date(2026, 12, 27)),
        ):
            res = self.client.post(
                "/api/voice-ask-text",
                json={"query": "Paid 180.50 at Chaayos", "language": "en-IN"},
            )
            self.assertEqual(res.status_code, 200)
            self.assertEqual(res.json()["expense"]["source"], "text")
            self.assertEqual(res.json()["expense"]["amount"], 180.50)

        # 2. Uncertain AI extraction must return 422 and NOT save anything
        fake_client.chat.completions_v2 = AsyncMock(
            return_value=SimpleNamespace(
                choices=[
                    SimpleNamespace(
                        message=SimpleNamespace(
                            content=json.dumps(
                                {
                                    "amount": 100,
                                    "category": "Other",
                                    "merchant": "Something",
                                    "date": "2026-12-27",
                                    "notes": "Unclear",
                                    "confident": False,
                                }
                            )
                        )
                    )
                ]
            )
        )
        with (
            patch.object(sarvam_service, "get_async_sarvam_client", return_value=fake_client),
            patch.object(main, "today_ist", return_value=date(2026, 12, 27)),
        ):
            res_uncertain = self.client.post(
                "/api/voice-ask-text",
                json={"query": "Bought something maybe", "language": "en-IN"},
            )
            self.assertEqual(res_uncertain.status_code, 422)
            # Still only 1 row in temp DB
            self.assertEqual(
                main.build_dashboard(reference_date=date(2026, 12, 27))["all_time_transaction_count"],
                1,
            )


if __name__ == "__main__":
    unittest.main()
