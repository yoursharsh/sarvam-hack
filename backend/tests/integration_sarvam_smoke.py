"""Optional live Sarvam AI integration smoke test (replaces legacy root test_sarvam.py).

SAFETY GUARANTEES:
- NEVER runs on import.
- NEVER runs during ordinary `python -m unittest discover -s backend/tests` CI
  (filename intentionally does not start with `test_`).
- Skips automatically unless `HISAB_RUN_LIVE_SARVAM_SMOKE=1` is explicitly set
  in the environment, preventing accidental paid API calls.

Run manually only when you want to verify live Sarvam credentials against Mayura:

    $env:HISAB_RUN_LIVE_SARVAM_SMOKE="1"
    .\\.venv\\Scripts\\python.exe -m unittest backend/tests/integration_sarvam_smoke.py -v
"""

from __future__ import annotations

import os
import unittest
from pathlib import Path

from dotenv import load_dotenv

ROOT_DIR = Path(__file__).resolve().parents[2]
RUN_LIVE = os.getenv("HISAB_RUN_LIVE_SARVAM_SMOKE") == "1"


@unittest.skipUnless(
    RUN_LIVE,
    "Live Sarvam integration smoke test is opt-in. Set HISAB_RUN_LIVE_SARVAM_SMOKE=1 to run.",
)
class TestLiveSarvamSmoke(unittest.TestCase):
    def test_mayura_translate_en_to_hi(self) -> None:
        from sarvamai import SarvamAI

        load_dotenv(ROOT_DIR / ".env")
        api_key = (os.getenv("SARVAM_API_KEY") or "").strip()
        if not api_key:
            self.fail("SARVAM_API_KEY must be configured in .env or environment.")

        client = SarvamAI(api_subscription_key=api_key)
        response = client.text.translate(
            input="Today I spent 150 rupees on an auto ride.",
            source_language_code="en-IN",
            target_language_code="hi-IN",
            model="mayura:v1",
            mode="modern-colloquial",
        )
        translated = (getattr(response, "translated_text", "") or "").strip()
        self.assertTrue(translated, "Expected a non-empty translated_text from Mayura.")


if __name__ == "__main__":
    unittest.main()
