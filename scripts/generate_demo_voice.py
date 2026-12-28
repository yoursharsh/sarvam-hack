"""Optional developer utility to regenerate the demo voice WAV using Sarvam Bulbul v4-flash.

NOT executed automatically (to avoid unauthorized live API calls).
Run explicitly only when you want to replace the offline-synthesized demo clip
with a Hindi Bulbul v4-flash recording:

    .\\.venv\\Scripts\\python.exe scripts\\generate_demo_voice.py
"""

from __future__ import annotations

import base64
import os
from pathlib import Path

from dotenv import load_dotenv
from sarvamai import SarvamAI

ROOT = Path(__file__).resolve().parent.parent
OUT_PATH = ROOT / "frontend" / "public" / "demo" / "sample-voice-expense.wav"
SAMPLE_TEXT_HI = "आज मैंने ऑटो के लिए एक सौ पचास रुपये दिए।"


def main() -> None:
    load_dotenv(ROOT / ".env")
    api_key = (os.getenv("SARVAM_API_KEY") or "").strip()
    if not api_key:
        raise RuntimeError("SARVAM_API_KEY is missing in .env")

    client = SarvamAI(api_subscription_key=api_key)
    resp = client.text_to_speech.convert(
        text=SAMPLE_TEXT_HI,
        language_code="hi-IN",
        model="bulbul:v4-flash",
        speaker="aparna_hi_customer",
        enable_preprocessing=True,
    )
    if not resp.audios:
        raise RuntimeError("Bulbul returned no audio")

    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    OUT_PATH.write_bytes(base64.b64decode(resp.audios[0]))
    print(f"Wrote Hindi Bulbul demo voice asset to {OUT_PATH} ({OUT_PATH.stat().st_size} bytes)")


if __name__ == "__main__":
    main()
