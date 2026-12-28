"""Isolated Phase 2 Sarvam API reliability and failure-mode regression tests.

Strictly uses temporary SQLite databases and mocked async Sarvam SDK clients:
- Never touches backend/hisab.db
- Never makes live chargeable Sarvam API calls
"""

from __future__ import annotations

import asyncio
import base64
import io
import json
import os
import struct
import sys
import tempfile
import unittest
import zipfile
import zlib
from dataclasses import replace
from datetime import date
from pathlib import Path
from types import SimpleNamespace
from typing import Any, Dict, List
from unittest.mock import AsyncMock, MagicMock, patch

os.environ["HISAB_SKIP_INIT_ON_IMPORT"] = "1"

REPO_ROOT = Path(__file__).resolve().parents[2]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

import httpx  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402
from sarvamai.core.api_error import ApiError as SarvamApiError  # noqa: E402
from sarvamai.types import TextToSpeechLanguage, TextToSpeechSpeaker  # noqa: E402
from typing import get_args  # noqa: E402

from backend import main, sarvam_service, security  # noqa: E402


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


def make_pcm_wav_bytes(duration_seconds: float, sample_rate: int = 16000) -> bytes:
    """Create a minimal valid 16-bit mono PCM RIFF/WAVE payload of exact duration."""
    num_samples = max(1, int(round(duration_seconds * sample_rate)))
    data_size = num_samples * 2
    byte_rate = sample_rate * 2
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
        byte_rate,
        2,
        16,
        b"data",
        data_size,
    )
    return header + (b"\x00\x01" * num_samples)


def make_zip_bytes(files: Dict[str, str]) -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for name, content in files.items():
            zf.writestr(name, content.encode("utf-8"))
    return buf.getvalue()


VALID_AUDIO_B64 = base64.b64encode(make_pcm_wav_bytes(0.25)).decode("ascii")


def make_chat_response(content: Any) -> SimpleNamespace:
    return SimpleNamespace(
        choices=[SimpleNamespace(message=SimpleNamespace(content=content))]
    )


def make_prism_intent(choice: str, probs: Dict[str, float], confidence: float = 0.85) -> SimpleNamespace:
    return SimpleNamespace(
        answers={
            "intent": SimpleNamespace(
                choice=choice,
                probabilities=probs,
                confidence=confidence,
            )
        }
    )


class TestSarvamReliabilityPhase2(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.tmp_db = Path(self._tmp.name) / "phase2_test.db"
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

    def test_sdk_speaker_and_language_mappings_verified(self) -> None:
        def flatten_literal_args(ann: Any) -> set[str]:
            out: set[str] = set()
            for arg in get_args(ann):
                if isinstance(arg, str):
                    out.add(arg)
                else:
                    out.update(flatten_literal_args(arg))
            return out

        sdk_speakers = flatten_literal_args(TextToSpeechSpeaker)
        sdk_langs = flatten_literal_args(TextToSpeechLanguage)
        self.assertGreater(len(sdk_speakers), 0)
        self.assertGreater(len(sdk_langs), 0)
        for lang, speaker in sarvam_service.BULBUL_V4_SPEAKERS.items():
            self.assertIn(lang, sdk_langs, f"Language {lang} missing in SDK")
            self.assertIn(speaker, sdk_speakers, f"Speaker {speaker} missing in SDK")

    def test_timeout_returns_504_and_disables_sdk_compounded_retries(self) -> None:
        captured_opts: List[Dict[str, Any]] = []

        async def slow_prism(**kwargs):
            captured_opts.append(kwargs.get("request_options", {}))
            raise asyncio.TimeoutError("upstream timed out")

        fake_client = MagicMock()
        fake_client.decisions.create = AsyncMock(side_effect=slow_prism)

        with (
            patch.object(sarvam_service, "get_async_sarvam_client", return_value=fake_client),
            patch.object(sarvam_service.asyncio, "sleep", new=AsyncMock()),
        ):
            res = self.client.post(
                "/api/voice-ask-text",
                json={"query": "How much did I spend?", "language": "en-IN"},
            )

        self.assertEqual(res.status_code, 504)
        body = res.json()
        self.assertEqual(body["error"]["code"], "UPSTREAM_TIMEOUT")
        self.assertTrue(body["error"]["retryable"])
        self.assertIn("X-Correlation-ID", res.headers)
        # Exactly 1 initial + 1 bounded retry (SDK max_retries forced to 0 on every attempt)
        self.assertEqual(len(captured_opts), 2)
        for opts in captured_opts:
            self.assertEqual(opts.get("max_retries"), 0)
            self.assertGreaterEqual(opts.get("timeout_in_seconds", 0), 1)

    def test_429_rate_limit_respects_retry_after_and_recovers(self) -> None:
        sleep_mock = AsyncMock()
        fake_client = MagicMock()
        fake_client.decisions.create = AsyncMock(
            side_effect=[
                SarvamApiError(status_code=429, headers={"Retry-After": "1.2"}, body="rate limit"),
                make_prism_intent(
                    "ASK_QUESTION",
                    {"LOG_EXPENSE": 0.05, "ASK_QUESTION": 0.92, "AMBIGUOUS": 0.03},
                ),
            ]
        )
        fake_client.chat.completions_v2 = AsyncMock(
            side_effect=[
                make_chat_response(json.dumps({"query_type": "remaining_budget", "period": "this_month"})),
                make_chat_response("You have ₹25,000 left this month."),
            ]
        )
        fake_client.text_to_speech.convert = AsyncMock(
            return_value=SimpleNamespace(audios=[VALID_AUDIO_B64])
        )

        with (
            patch.object(sarvam_service, "get_async_sarvam_client", return_value=fake_client),
            patch.object(sarvam_service.asyncio, "sleep", new=sleep_mock),
        ):
            res = self.client.post(
                "/api/voice-ask-text",
                json={"query": "How much budget is left?", "language": "en-IN"},
            )

        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.json()["intent"], "ASK_QUESTION")
        self.assertEqual(fake_client.decisions.create.await_count, 2)
        sleep_mock.assert_awaited_once_with(1.2)

        # Exhausted 429 must return HTTP 429 + Retry-After header
        fake_client.decisions.create = AsyncMock(
            side_effect=SarvamApiError(
                status_code=429, headers={"Retry-After": "7"}, body="rate limit"
            )
        )
        with (
            patch.object(sarvam_service, "get_async_sarvam_client", return_value=fake_client),
            patch.object(sarvam_service.asyncio, "sleep", new=AsyncMock()),
        ):
            res_429 = self.client.post(
                "/api/voice-ask-text",
                json={"query": "How much budget is left?", "language": "en-IN"},
            )

        self.assertEqual(res_429.status_code, 429)
        self.assertEqual(res_429.json()["error"]["code"], "RATE_LIMITED")
        self.assertEqual(res_429.headers.get("Retry-After"), "7")

    def test_401_and_403_auth_errors_never_retry_and_skip_secondary_translate(self) -> None:
        for status_code in (401, 403):
            with self.subTest(status_code=status_code):
                fake_client = MagicMock()
                fake_client.decisions.create = AsyncMock(
                    side_effect=SarvamApiError(status_code=status_code, body="invalid key")
                )
                with patch.object(
                    sarvam_service, "get_async_sarvam_client", return_value=fake_client
                ):
                    res = self.client.post(
                        "/api/voice-ask-text",
                        json={"query": "How much on food?", "language": "en-IN"},
                    )
                self.assertEqual(res.status_code, 502)
                self.assertEqual(res.json()["error"]["code"], "AUTH_ERROR")
                self.assertFalse(res.json()["error"]["retryable"])
                # Zero retries on auth failure
                self.assertEqual(fake_client.decisions.create.await_count, 1)

        # Mayura 401 must NOT invoke secondary sarvam-translate:v1 and must preserve English text
        fake_client = MagicMock()
        fake_client.text.translate = AsyncMock(
            side_effect=SarvamApiError(status_code=401, body="bad api key")
        )
        with patch.object(sarvam_service, "get_async_sarvam_client", return_value=fake_client):
            out_text, is_fallback, provider = asyncio.run(
                sarvam_service.translate_with_fallback(
                    text="You spent ₹1,200 on food.",
                    target_language="hi-IN",
                    cid="hv_auth_tr",
                )
            )
        self.assertEqual(out_text, "You spent ₹1,200 on food.")
        self.assertTrue(is_fallback)
        self.assertEqual(provider, "fallback_english")
        self.assertEqual(fake_client.text.translate.await_count, 1)

    def test_invalid_json_from_105b_rejected_safely_without_saving(self) -> None:
        fake_client = MagicMock()
        fake_client.decisions.create = AsyncMock(
            return_value=make_prism_intent(
                "LOG_EXPENSE",
                {"LOG_EXPENSE": 0.94, "ASK_QUESTION": 0.04, "AMBIGUOUS": 0.02},
            )
        )
        fake_client.chat.completions_v2 = AsyncMock(
            return_value=make_chat_response("Sorry I cannot format {broken json here")
        )

        with patch.object(sarvam_service, "get_async_sarvam_client", return_value=fake_client):
            res = self.client.post(
                "/api/voice-ask-text",
                json={"query": "Paid 320 for biryani", "language": "en-IN"},
            )

        self.assertEqual(res.status_code, 502)
        self.assertEqual(res.json()["error"]["code"], "MALFORMED_AI_RESPONSE")
        self.assertEqual(main.build_dashboard()["all_time_transaction_count"], 0)

        # Also test bounded JSON parser directly on valid fenced & prefixed outputs
        fenced = sarvam_service.parse_bounded_json_object('```json\n{"amount": 42}\n```', "hv_j1")
        self.assertEqual(fenced["amount"], 42)
        prefixed = sarvam_service.parse_bounded_json_object('Result: {"amount": 99} trailing', "hv_j2")
        self.assertEqual(prefixed["amount"], 99)

    def test_empty_model_content_retries_once_then_fails_cleanly(self) -> None:
        fake_client = MagicMock()
        fake_client.decisions.create = AsyncMock(
            return_value=make_prism_intent(
                "ASK_QUESTION",
                {"LOG_EXPENSE": 0.02, "ASK_QUESTION": 0.96, "AMBIGUOUS": 0.02},
            )
        )
        # Query interpretation succeeds; first explanation call returns content=None, second recovers
        fake_client.chat.completions_v2 = AsyncMock(
            side_effect=[
                make_chat_response(
                    json.dumps(
                        {"query_type": "category_spend", "period": "this_month", "category": "Food & Dining"}
                    )
                ),
                make_chat_response(None),
                make_chat_response("You spent ₹0 on food this month."),
            ]
        )
        fake_client.text_to_speech.convert = AsyncMock(
            return_value=SimpleNamespace(audios=[VALID_AUDIO_B64])
        )

        with patch.object(sarvam_service, "get_async_sarvam_client", return_value=fake_client):
            res_ok = self.client.post(
                "/api/voice-ask-text",
                json={"query": "How much on food?", "language": "en-IN"},
            )
        self.assertEqual(res_ok.status_code, 200)
        self.assertEqual(fake_client.chat.completions_v2.await_count, 3)

        # Both explanation calls return content=None -> 502 MALFORMED_AI_RESPONSE
        fake_client.chat.completions_v2 = AsyncMock(return_value=make_chat_response(None))
        with patch.object(sarvam_service, "get_async_sarvam_client", return_value=fake_client):
            res_fail = self.client.post(
                "/api/voice-ask-text",
                json={"query": "How much on food?", "language": "en-IN"},
            )
        self.assertEqual(res_fail.status_code, 502)
        self.assertEqual(res_fail.json()["error"]["code"], "MALFORMED_AI_RESPONSE")
        self.assertEqual(fake_client.chat.completions_v2.await_count, 2)

    def test_audio_validation_empty_unsupported_over_30s_silence_and_auto_detect(self) -> None:
        fake_client = MagicMock()
        fake_client.speech_to_text.transcribe = AsyncMock(
            return_value=SimpleNamespace(transcript="", language_code="hi-IN")
        )

        with patch.object(sarvam_service, "get_async_sarvam_client", return_value=fake_client):
            # 1. Empty audio -> 400 AUDIO_EMPTY (zero SDK calls)
            r_empty = self.client.post(
                "/api/voice-log",
                files={"file": ("empty.wav", b"", "audio/wav")},
                data={"language": "hi-IN", "speech_language": "auto"},
            )
            self.assertEqual(r_empty.status_code, 400)
            self.assertEqual(r_empty.json()["error"]["code"], "AUDIO_EMPTY")

            # 2. Unsupported format -> 415 AUDIO_UNSUPPORTED_FORMAT
            r_bad_mime = self.client.post(
                "/api/voice-log",
                files={"file": ("notes.txt", b"hello world " * 20, "text/plain")},
                data={"language": "hi-IN"},
            )
            self.assertEqual(r_bad_mime.status_code, 415)
            self.assertEqual(r_bad_mime.json()["error"]["code"], "AUDIO_UNSUPPORTED_FORMAT")

            # 3. Over 30s WAV -> 422 AUDIO_TOO_LONG (zero SDK calls)
            wav_32s = make_pcm_wav_bytes(32.0, sample_rate=8000)
            r_long = self.client.post(
                "/api/voice-log",
                files={"file": ("long.wav", wav_32s, "audio/wav")},
                data={"language": "hi-IN"},
            )
            self.assertEqual(r_long.status_code, 422)
            self.assertEqual(r_long.json()["error"]["code"], "AUDIO_TOO_LONG")
            self.assertEqual(fake_client.speech_to_text.transcribe.await_count, 0)

            # 4. Silence / blank transcript -> 422 SPEECH_NOT_DETECTED + verifies auto -> 'unknown'
            wav_2s = make_pcm_wav_bytes(2.0, sample_rate=8000)
            r_silent = self.client.post(
                "/api/voice-log",
                files={"file": ("silent.wav", wav_2s, "audio/wav")},
                data={"language": "hi-IN", "speech_language": "auto"},
            )
            self.assertEqual(r_silent.status_code, 422)
            self.assertEqual(r_silent.json()["error"]["code"], "SPEECH_NOT_DETECTED")
            call_kwargs = fake_client.speech_to_text.transcribe.await_args.kwargs
            self.assertEqual(call_kwargs["language_code"], "unknown")

            # 5. Explicit manual speech_language='ta-IN' passes 'ta-IN' directly to Saaras
            r_manual = self.client.post(
                "/api/voice-log",
                files={"file": ("ta.wav", wav_2s, "audio/wav")},
                data={"language": "hi-IN", "speech_language": "ta-IN"},
            )
            self.assertEqual(r_manual.status_code, 422)
            call_kwargs_manual = fake_client.speech_to_text.transcribe.await_args.kwargs
            self.assertEqual(call_kwargs_manual["language_code"], "ta-IN")

    def test_invalid_ocr_responses_corrupt_zip_failed_job_and_empty_markdown(self) -> None:
        fake_client = MagicMock()
        fake_client.doc_ai.parse = AsyncMock(return_value=SimpleNamespace(job_id="job_1"))
        fake_client.doc_ai.get_download_url = AsyncMock(
            return_value=SimpleNamespace(url="https://example.invalid/result.zip")
        )

        # Case 1: Job fails -> 502 RECEIPT_JOB_FAILED
        fake_client.doc_ai.get_status = AsyncMock(return_value=SimpleNamespace(status="failed"))
        with patch.object(sarvam_service, "get_async_sarvam_client", return_value=fake_client):
            r_fail = self.client.post(
                "/api/scan-receipt",
                files={"file": ("bill.png", make_valid_png_bytes(), "image/png")},
                data={"language": "en-IN"},
            )
        self.assertEqual(r_fail.status_code, 502)
        self.assertEqual(r_fail.json()["error"]["code"], "RECEIPT_JOB_FAILED")

        # Case 2: Corrupt ZIP archive -> 502 MALFORMED_AI_RESPONSE
        fake_client.doc_ai.get_status = AsyncMock(return_value=SimpleNamespace(status="completed"))
        fake_http = AsyncMock()
        fake_http.__aenter__.return_value = fake_http
        fake_http.get = AsyncMock(
            return_value=SimpleNamespace(
                content=b"not-a-valid-zip-stream", raise_for_status=lambda: None
            )
        )
        with (
            patch.object(sarvam_service, "get_async_sarvam_client", return_value=fake_client),
            patch.object(sarvam_service.httpx, "AsyncClient", return_value=fake_http),
        ):
            r_corrupt = self.client.post(
                "/api/scan-receipt",
                files={"file": ("bill.png", make_valid_png_bytes(), "image/png")},
                data={"language": "en-IN"},
            )
        self.assertEqual(r_corrupt.status_code, 502)
        self.assertEqual(r_corrupt.json()["error"]["code"], "MALFORMED_AI_RESPONSE")

        # Case 3: Empty markdown inside valid ZIP -> 422 RECEIPT_UNREADABLE
        empty_zip = make_zip_bytes({"page_1.md": "   \n  "})
        fake_http.get = AsyncMock(
            return_value=SimpleNamespace(content=empty_zip, raise_for_status=lambda: None)
        )
        with (
            patch.object(sarvam_service, "get_async_sarvam_client", return_value=fake_client),
            patch.object(sarvam_service.httpx, "AsyncClient", return_value=fake_http),
        ):
            r_blank = self.client.post(
                "/api/scan-receipt",
                files={"file": ("bill.png", make_valid_png_bytes(), "image/png")},
                data={"language": "en-IN"},
            )
        self.assertEqual(r_blank.status_code, 422)
        self.assertEqual(r_blank.json()["error"]["code"], "RECEIPT_UNREADABLE")
        self.assertEqual(main.build_dashboard()["all_time_transaction_count"], 0)

    def test_translation_fallback_chain_and_english_preservation(self) -> None:
        # 1. Mayura fails (503) -> sarvam-translate:v1 succeeds
        fake_client = MagicMock()
        fake_client.text.translate = AsyncMock(
            side_effect=[
                SarvamApiError(status_code=503, body="mayura down"),
                SarvamApiError(status_code=503, body="mayura still down"),
                SimpleNamespace(translated_text="आपने ₹420 खर्च किए।"),
            ]
        )
        with (
            patch.object(sarvam_service, "get_async_sarvam_client", return_value=fake_client),
            patch.object(sarvam_service.asyncio, "sleep", new=AsyncMock()),
        ):
            text_out, fb, provider = asyncio.run(
                sarvam_service.translate_with_fallback(
                    text="You spent ₹420.", target_language="hi-IN", cid="hv_tr_fb"
                )
            )
        self.assertEqual(text_out, "आपने ₹420 खर्च किए।")
        self.assertFalse(fb)
        self.assertEqual(provider, "sarvam-translate:v1")

        # 2. Both Mayura and sarvam-translate fail -> preserves English answer cleanly
        fake_client.text.translate = AsyncMock(
            side_effect=SarvamApiError(status_code=503, body="all translate down")
        )
        with (
            patch.object(sarvam_service, "get_async_sarvam_client", return_value=fake_client),
            patch.object(sarvam_service.asyncio, "sleep", new=AsyncMock()),
        ):
            text_en, fb2, provider2 = asyncio.run(
                sarvam_service.translate_with_fallback(
                    text="You spent ₹420 at Zepto.", target_language="hi-IN", cid="hv_tr_en"
                )
            )
        self.assertEqual(text_en, "You spent ₹420 at Zepto.")
        self.assertTrue(fb2)
        self.assertEqual(provider2, "fallback_english")

    def test_tts_failure_returns_text_only_and_retry_endpoint_recovers(self) -> None:
        fake_client = MagicMock()
        fake_client.chat.completions_v2 = AsyncMock(
            return_value=make_chat_response("You have ₹25,000 remaining this month. Great pacing.")
        )
        fake_client.text.translate = AsyncMock(
            return_value=SimpleNamespace(translated_text="इस महीने ₹25,000 बचे हैं। शानदार गति!")
        )
        # Bulbul fails -> voice coach MUST still return 200 with full text + audio_available=False
        fake_client.text_to_speech.convert = AsyncMock(
            side_effect=SarvamApiError(status_code=503, body="tts down")
        )

        with (
            patch.object(sarvam_service, "get_async_sarvam_client", return_value=fake_client),
            patch.object(sarvam_service.asyncio, "sleep", new=AsyncMock()),
        ):
            res = self.client.post("/api/voice-coach", json={"language": "hi-IN"})

        self.assertEqual(res.status_code, 200)
        body = res.json()
        self.assertEqual(body["text"], "इस महीने ₹25,000 बचे हैं। शानदार गति!")
        self.assertIsNone(body["audio_base64"])
        self.assertFalse(body["audio_available"])
        self.assertEqual(body["audio_error_code"], "UPSTREAM_UNAVAILABLE")

        # Now Bulbul recovers -> POST /api/tts-retry returns valid base64 audio
        fake_client.text_to_speech.convert = AsyncMock(
            return_value=SimpleNamespace(audios=[VALID_AUDIO_B64])
        )
        with patch.object(sarvam_service, "get_async_sarvam_client", return_value=fake_client):
            retry_res = self.client.post(
                "/api/tts-retry",
                json={"text": body["text"], "language": "hi-IN"},
            )
        self.assertEqual(retry_res.status_code, 200)
        self.assertTrue(retry_res.json()["audio_available"])
        self.assertEqual(retry_res.json()["audio_base64"], VALID_AUDIO_B64)

    def test_duplicate_requests_idempotency_replay_and_inflight_conflict(self) -> None:
        idem_key = "exp_unique_test_key_001"
        payload = {
            "amount": 450.0,
            "category": "Groceries",
            "merchant": "Zepto",
            "date": "2026-12-27",
            "notes": "Fresh veggies",
            "source": "manual",
            "language": "en-IN",
        }
        r1 = self.client.post(
            "/api/expenses", json=payload, headers={"X-Idempotency-Key": idem_key}
        )
        r2 = self.client.post(
            "/api/expenses", json=payload, headers={"X-Idempotency-Key": idem_key}
        )
        self.assertEqual(r1.status_code, 200)
        self.assertEqual(r2.status_code, 200)
        self.assertEqual(r1.json()["expense"]["id"], r2.json()["expense"]["id"])
        # Exactly 1 row inserted despite duplicate POST
        self.assertEqual(main.build_dashboard()["all_time_transaction_count"], 1)

        # In-flight collision must return 409 DUPLICATE_REQUEST
        sarvam_service.IDEMPOTENCY_GUARD.check_or_acquire("default:inflight_key_99", "hv_fly1")
        r_conflict = self.client.post(
            "/api/expenses", json=payload, headers={"X-Idempotency-Key": "inflight_key_99"}
        )
        self.assertEqual(r_conflict.status_code, 409)
        self.assertEqual(r_conflict.json()["error"]["code"], "DUPLICATE_REQUEST")

    def test_delayed_document_job_async_polling_and_non_blocking_dashboard(self) -> None:
        fake_client = MagicMock()
        fake_client.doc_ai.parse = AsyncMock(return_value=SimpleNamespace(job_id="job_delayed_1"))
        fake_client.doc_ai.get_status = AsyncMock(
            side_effect=[
                SimpleNamespace(status="pending"),
                SimpleNamespace(status="processing"),
                SimpleNamespace(status="completed"),
            ]
        )
        fake_client.doc_ai.get_download_url = AsyncMock(
            return_value=SimpleNamespace(url="https://example.invalid/ok.zip")
        )
        fake_client.chat.completions_v2 = AsyncMock(
            return_value=make_chat_response(
                json.dumps(
                    {
                        "merchant": "Third Wave Coffee",
                        "date": "2026-12-27",
                        "category": "Food & Dining",
                        "currency": "INR",
                        "subtotal": 345.0,
                        "tax_total": None,
                        "tax_inclusive": True,
                        "discount_total": None,
                        "grand_total": 345.0,
                        "items": [
                            {"name": "Cold Brew", "quantity": 1, "unit_price": 345.0, "line_total": 345.0}
                        ],
                        "notes": "Receipt",
                        "confident": True,
                    }
                )
            )
        )

        good_zip = make_zip_bytes({"page1.md": "Third Wave Coffee\nCold Brew 345.00\nTotal 345.00"})
        fake_http = AsyncMock()
        fake_http.__aenter__.return_value = fake_http
        fake_http.get = AsyncMock(
            return_value=SimpleNamespace(content=good_zip, raise_for_status=lambda: None)
        )

        fast_cfg = replace(
            sarvam_service.CONFIG,
            doc_poll_initial_s=0.06,
            doc_poll_max_s=0.06,
            doc_job_deadline_s=5.0,
        )

        real_async_client = httpx.AsyncClient

        async def run_concurrent() -> tuple[httpx.Response, httpx.Response]:
            transport = httpx.ASGITransport(app=main.app)
            async with real_async_client(transport=transport, base_url="http://test") as ac:
                scan_task = asyncio.create_task(
                    ac.post(
                        "/api/scan-receipt",
                        files={"file": ("bill.png", make_valid_png_bytes(), "image/png")},
                        data={"language": "en-IN"},
                        headers={"X-Idempotency-Key": "rcpt_key_123"},
                    )
                )
                await asyncio.sleep(0.02)
                dash_resp = await ac.get("/api/dashboard")
                scan_resp = await scan_task
                return dash_resp, scan_resp

        with (
            patch.object(sarvam_service, "CONFIG", fast_cfg),
            patch.object(sarvam_service, "get_async_sarvam_client", return_value=fake_client),
            patch.object(sarvam_service.httpx, "AsyncClient", return_value=fake_http),
            patch.object(main, "today_ist", return_value=date(2026, 12, 27)),
        ):
            dash_resp, scan_resp = asyncio.run(run_concurrent())

        self.assertEqual(dash_resp.status_code, 200)
        self.assertEqual(scan_resp.status_code, 200)
        self.assertEqual(scan_resp.json()["merchant"], "Third Wave Coffee")
        self.assertEqual(scan_resp.json()["total"], 345.0)
        self.assertEqual(fake_client.doc_ai.get_status.await_count, 3)
        self.assertEqual(
            fake_client.doc_ai.parse.await_args.kwargs["idempotency_key"], "rcpt_key_123"
        )

        # Delayed job exceeding monotonic deadline -> 504 RECEIPT_JOB_TIMEOUT
        fake_client.doc_ai.get_status = AsyncMock(return_value=SimpleNamespace(status="pending"))
        tiny_deadline_cfg = replace(
            sarvam_service.CONFIG,
            doc_poll_initial_s=0.06,
            doc_poll_max_s=0.06,
            doc_job_deadline_s=0.14,
        )
        with (
            patch.object(sarvam_service, "CONFIG", tiny_deadline_cfg),
            patch.object(sarvam_service, "get_async_sarvam_client", return_value=fake_client),
        ):
            r_timeout = self.client.post(
                "/api/scan-receipt",
                files={"file": ("slow.png", make_valid_png_bytes(), "image/png")},
                data={"language": "en-IN"},
            )
        self.assertEqual(r_timeout.status_code, 504)
        self.assertEqual(r_timeout.json()["error"]["code"], "RECEIPT_JOB_TIMEOUT")

    def test_prism_ambiguous_blocked_and_score_zero_to_one_based_distinct_confidence(self) -> None:
        fake_client = MagicMock()
        # 1. Explicit AMBIGUOUS -> 422 AMBIGUOUS_UTTERANCE
        fake_client.decisions.create = AsyncMock(
            return_value=make_prism_intent(
                "AMBIGUOUS",
                {"LOG_EXPENSE": 0.15, "ASK_QUESTION": 0.15, "AMBIGUOUS": 0.70},
                confidence=0.60,
            )
        )
        with patch.object(sarvam_service, "get_async_sarvam_client", return_value=fake_client):
            r_ambig = self.client.post(
                "/api/voice-ask-text", json={"query": "hello there", "language": "en-IN"}
            )
        self.assertEqual(r_ambig.status_code, 422)
        self.assertEqual(r_ambig.json()["error"]["code"], "AMBIGUOUS_UTTERANCE")

        # 2. Low-probability LOG_EXPENSE (0.50 < 0.65 threshold) -> 422 AMBIGUOUS_UTTERANCE
        fake_client.decisions.create = AsyncMock(
            return_value=make_prism_intent(
                "LOG_EXPENSE",
                {"LOG_EXPENSE": 0.50, "ASK_QUESTION": 0.30, "AMBIGUOUS": 0.20},
                confidence=0.40,
            )
        )
        with patch.object(sarvam_service, "get_async_sarvam_client", return_value=fake_client):
            r_low = self.client.post(
                "/api/voice-ask-text", json={"query": "coffee maybe", "language": "en-IN"}
            )
        self.assertEqual(r_low.status_code, 422)
        self.assertEqual(r_low.json()["error"]["code"], "AMBIGUOUS_UTTERANCE")
        self.assertEqual(main.build_dashboard()["all_time_transaction_count"], 0)

        # 3. Impulse check: 0-based score 7.0 -> 1-based 8.0, top_probability != confidence
        fake_client.decisions.create = AsyncMock(
            return_value=SimpleNamespace(
                answers={
                    "verdict": SimpleNamespace(
                        choice="WAIT",
                        probabilities={"BUY": 0.12, "WAIT": 0.78, "SKIP": 0.10},
                        confidence=0.64,
                    ),
                    "impact": SimpleNamespace(
                        score=7.0,
                        confidence=0.81,
                        legend={"7": "8 - Heavy strain on remaining budget"},
                    ),
                }
            )
        )
        fake_client.chat.completions_v2 = AsyncMock(
            return_value=make_chat_response("Wait 48 hours before spending ₹5,499 on shoes.")
        )
        with patch.object(sarvam_service, "get_async_sarvam_client", return_value=fake_client):
            r_imp = self.client.post(
                "/api/impulse-check",
                json={"item": "Running Shoes", "price": 5499, "language": "en-IN"},
            )
        self.assertEqual(r_imp.status_code, 200)
        imp = r_imp.json()
        self.assertEqual(imp["verdict"], "WAIT")
        self.assertEqual(imp["score"], 8.0)  # 0-based 7.0 + 1.0 == 8.0
        self.assertEqual(imp["top_probability"], 0.78)
        self.assertEqual(imp["confidence"], 0.64)
        self.assertNotEqual(imp["top_probability"], imp["confidence"])

    def test_health_readiness_states_and_never_leaks_api_key(self) -> None:
        secret = "sk_live_super_secret_should_never_leak_98765"
        with patch.dict(os.environ, {"SARVAM_API_KEY": ""}, clear=False):
            r_deg = self.client.get("/api/health")
        self.assertEqual(r_deg.status_code, 200)
        deg = r_deg.json()
        self.assertEqual(deg["status"], "degraded")
        self.assertTrue(deg["checks"]["database"]["ok"])
        self.assertFalse(deg["checks"]["sarvam_config"]["configured"])
        self.assertEqual(deg["checks"]["sarvam_config"]["missing"], ["SARVAM_API_KEY"])

        with patch.dict(os.environ, {"SARVAM_API_KEY": secret}, clear=False):
            r_ok = self.client.get("/api/health")
        self.assertEqual(r_ok.status_code, 200)
        ok_body = r_ok.json()
        self.assertEqual(ok_body["status"], "ok")
        self.assertTrue(ok_body["checks"]["sarvam_config"]["configured"])
        self.assertNotIn(secret, json.dumps(ok_body))


if __name__ == "__main__":
    unittest.main()
