"""Isolated Phase 4 backend localization & Indic numeral validation tests.

Strictly uses temporary SQLite databases and mocked Sarvam SDK clients:
- Never touches backend/hisab.db
- Never makes live chargeable Sarvam API calls
"""

from __future__ import annotations

import json
import os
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

from backend import accounting, main, sarvam_service, security  # noqa: E402


class TestPhase4LocalizationBackend(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.tmp_db = Path(self._tmp.name) / "phase4_test.db"
        self._orig_db = main.DB_PATH
        main.DB_PATH = self.tmp_db
        main.init_db(self.tmp_db, seed_demo=False)
        sarvam_service.IDEMPOTENCY_GUARD.clear()
        sarvam_service.reset_async_sarvam_client()
        security.RATE_LIMITER.clear()
        security.JOB_GATE.clear()
        security.SECRET_STORE.clear_cache()
        self.client = TestClient(main.app, headers={"X-Hisab-Mode": "personal"})

    def tearDown(self) -> None:
        sarvam_service.IDEMPOTENCY_GUARD.clear()
        sarvam_service.reset_async_sarvam_client()
        security.RATE_LIMITER.clear()
        security.JOB_GATE.clear()
        security.SECRET_STORE.clear_cache()
        main.DB_PATH = self._orig_db
        self._tmp.cleanup()

    def test_indic_numeral_normalization_across_all_scripts(self) -> None:
        cases = [
            ("४२०.५०", 42050),  # Devanagari
            ("৪২০.৫০", 42050),  # Bengali
            ("੪੨੦", 42000),  # Gurmukhi
            ("૪૨૦.૨૫", 42025),  # Gujarati
            ("୪୨୦", 42000),  # Odia
            ("௪௨௦", 42000),  # Tamil
            ("౪౨౦.౭౫", 42075),  # Telugu
            ("೪೨೦", 42000),  # Kannada
            ("൪൨൦", 42000),  # Malayalam
            ("₹१,२५०.५०", 125050),
        ]
        for raw, expected_paise in cases:
            with self.subTest(raw=raw):
                self.assertEqual(accounting.to_paise(raw), expected_paise)

        # Zero and negative Indic numbers must still be rejected
        for bad in ("०", "-५०", "૦.૦૦૧"):
            with self.subTest(bad=bad):
                with self.assertRaises(accounting.ValidationError):
                    accounting.to_paise(bad)

    def test_api_accepts_indic_numerals_for_expense_and_budget(self) -> None:
        with patch.object(main, "today_ist", return_value=date(2026, 12, 28)):
            b_res = self.client.post("/api/budget", json={"monthly_budget": "₹३०,०००"})
            self.assertEqual(b_res.status_code, 200)
            self.assertEqual(b_res.json()["monthly_budget"], 30000.0)

            e_res = self.client.post(
                "/api/expenses",
                json={
                    "amount": "४२०.५०",
                    "category": "Groceries",
                    "merchant": "Zepto",
                    "date": "2026-12-28",
                    "notes": "सब्ज़ी",
                    "source": "text",
                    "language": "hi-IN",
                },
            )
            self.assertEqual(e_res.status_code, 200)
            self.assertEqual(e_res.json()["expense"]["amount"], 420.5)
            self.assertEqual(e_res.json()["dashboard"]["remaining_budget"], 29579.5)

    def test_expense_extraction_respects_selected_ui_language_for_notes(self) -> None:
        captured_prompts: list[str] = []

        async def fake_completions(**kwargs):
            captured_prompts.append(kwargs["messages"][-1]["content"])
            return SimpleNamespace(
                choices=[
                    SimpleNamespace(
                        message=SimpleNamespace(
                            content=json.dumps(
                                {
                                    "amount": 150.0,
                                    "category": "Transport",
                                    "merchant": "Auto",
                                    "date": "2026-12-28",
                                    "notes": "ఇందిరానగర్ ఆటో ఛార్జీ",
                                    "confident": True,
                                }
                            )
                        )
                    )
                ]
            )

        fake_client = MagicMock()
        fake_client.decisions.create = AsyncMock(
            return_value=SimpleNamespace(
                answers={
                    "intent": SimpleNamespace(
                        choice="LOG_EXPENSE",
                        probabilities={"LOG_EXPENSE": 0.96, "ASK_QUESTION": 0.03, "AMBIGUOUS": 0.01},
                        confidence=0.92,
                    )
                }
            )
        )
        fake_client.chat.completions_v2 = AsyncMock(side_effect=fake_completions)

        with (
            patch.object(sarvam_service, "get_async_sarvam_client", return_value=fake_client),
            patch.object(main, "today_ist", return_value=date(2026, 12, 28)),
        ):
            res = self.client.post(
                "/api/voice-ask-text",
                json={"query": "ఆటోకి 150 రూపాయలు ఇచ్చాను", "language": "te-IN"},
            )

        self.assertEqual(res.status_code, 200)
        self.assertEqual(len(captured_prompts), 1)
        self.assertIn("Telugu", captured_prompts[0])
        self.assertEqual(res.json()["expense"]["merchant"], "Auto")
        self.assertEqual(res.json()["expense"]["notes"], "ఇందిరానగర్ ఆటో ఛార్జీ")


if __name__ == "__main__":
    unittest.main()
