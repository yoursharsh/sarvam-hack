"""Centralized async Sarvam AI reliability layer for HisabVoice.

Handles:
- Native AsyncSarvamAI operations with explicit per-operation timeouts and overall deadlines
- SDK `max_retries=0` to prevent compounded retries; single bounded retry layer for transient errors
- Retry-After header compliance, strict non-retry for 401/403/402/400/422
- Structured privacy-safe telemetry (correlation ID, operation, duration, status — zero secrets/PII)
- Safe application error codes for 11-language frontend localization
- Strict Pydantic validation for Sarvam-105B structured JSON, Prism decisions, Mayura, and Bulbul TTS
"""

from __future__ import annotations

import asyncio
import base64
import hashlib
import io
import json
import logging
import math
import os
import re
import struct
import time
import uuid
import zipfile
from dataclasses import dataclass
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
from typing import Any, Awaitable, Callable, Dict, List, Optional, Sequence, Tuple, Type, TypeVar

import httpx
from pydantic import BaseModel, Field, ValidationError as PydanticValidationError
from sarvamai import AsyncSarvamAI
from sarvamai.core.api_error import ApiError as SarvamApiError

logger = logging.getLogger("hisabvoice.sarvam")
if not logger.handlers:
    _handler = logging.StreamHandler()
    _handler.setFormatter(logging.Formatter("%(message)s"))
    logger.addHandler(_handler)
    logger.setLevel(logging.INFO)
    logger.propagate = False

T = TypeVar("T")
SchemaT = TypeVar("SchemaT", bound=BaseModel)

# ---------------------------------------------------------------------------
# Centralized Configuration & Limits
# ---------------------------------------------------------------------------
@dataclass(frozen=True)
class SarvamReliabilityConfig:
    stt_timeout_s: float = 25.0
    chat_timeout_s: float = 25.0
    prism_timeout_s: float = 18.0
    translate_timeout_s: float = 15.0
    tts_timeout_s: float = 20.0
    doc_submit_timeout_s: float = 25.0
    doc_poll_timeout_s: float = 12.0
    doc_download_timeout_s: float = 25.0

    doc_job_deadline_s: float = 60.0
    doc_poll_initial_s: float = 1.5
    doc_poll_max_s: float = 3.0

    max_transient_retries: int = 1
    retry_base_delay_s: float = 0.6
    retry_max_delay_s: float = 5.0

    max_audio_bytes: int = 10 * 1024 * 1024  # 10 MiB
    max_audio_duration_s: float = 30.0  # Saaras v4 REST limit
    max_receipt_bytes: int = 15 * 1024 * 1024  # 15 MiB

    prism_log_min_probability: float = 0.70
    prism_correct_min_probability: float = 0.65
    prism_check_purchase_min_probability: float = 0.60
    prism_ask_min_probability: float = 0.50
    idempotency_ttl_s: float = 60.0


CONFIG = SarvamReliabilityConfig()

# Verified against sarvamai==0.1.52 Literal speaker & language_code annotations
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

ALLOWED_AUDIO_EXTS = {".wav", ".webm", ".ogg", ".opus", ".mp3", ".m4a", ".mp4", ".aac", ".flac"}
ALLOWED_AUDIO_MIMES = {
    "audio/wav",
    "audio/x-wav",
    "audio/wave",
    "audio/webm",
    "audio/ogg",
    "audio/opus",
    "audio/mpeg",
    "audio/mp3",
    "audio/mp4",
    "audio/x-m4a",
    "audio/m4a",
    "audio/aac",
    "audio/x-aac",
    "audio/flac",
    "audio/x-flac",
    "video/webm",  # Some browsers label MediaRecorder audio-only webm as video/webm
}

TRANSIENT_HTTP_STATUSES = {429, 500, 502, 503, 504}
AUTH_HTTP_STATUSES = {401, 403}


# ---------------------------------------------------------------------------
# Structured Application Errors (Safe for Client Display & 11-Lang Mapping)
# ---------------------------------------------------------------------------
class AppError(Exception):
    def __init__(
        self,
        status_code: int,
        code: str,
        message: str,
        *,
        retryable: bool = False,
        retry_after_seconds: Optional[int] = None,
        correlation_id: Optional[str] = None,
        details: Optional[Dict[str, Any]] = None,
    ) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.code = code
        self.message = message
        self.retryable = retryable
        self.retry_after_seconds = retry_after_seconds
        self.correlation_id = correlation_id or new_correlation_id()
        self.details = details

    def to_payload(self) -> Dict[str, Any]:
        err_obj: Dict[str, Any] = {
            "code": self.code,
            "message": self.message,
            "retryable": self.retryable,
            "retry_after_seconds": self.retry_after_seconds,
            "correlation_id": self.correlation_id,
        }
        if self.details:
            err_obj["details"] = self.details
        return {
            "detail": self.message,
            "error": err_obj,
        }


def new_correlation_id() -> str:
    return f"hv_{uuid.uuid4().hex[:10]}"


class PipelineTrace:
    """Collects genuine executed Sarvam product steps and real measured timings for a request."""

    def __init__(self) -> None:
        self._steps: List[Dict[str, Any]] = []

    def add(
        self,
        *,
        product_id: str,
        action_code: str,
        duration_ms: float,
        confidence: Optional[float] = None,
        detail: Optional[str] = None,
    ) -> None:
        step: Dict[str, Any] = {
            "product_id": product_id,
            "action_code": action_code,
            "duration_ms": max(0, int(round(duration_ms))),
        }
        if confidence is not None and math.isfinite(confidence):
            step["confidence"] = round(min(1.0, max(0.0, float(confidence))), 4)
        if detail:
            step["detail"] = str(detail)[:80]
        self._steps.append(step)

    def to_list(self) -> List[Dict[str, Any]]:
        return list(self._steps)


def log_event(
    *,
    correlation_id: str,
    operation: str,
    status: str,
    duration_ms: float,
    attempt: int = 1,
    http_status: Optional[int] = None,
    error_code: Optional[str] = None,
) -> None:
    """Emit compact privacy-safe structured telemetry. Never logs secrets, transcripts, or PII."""
    record: Dict[str, Any] = {
        "ts": datetime.now(timezone.utc).isoformat(timespec="milliseconds"),
        "cid": correlation_id,
        "op": operation,
        "status": status,
        "duration_ms": round(duration_ms, 1),
        "attempt": attempt,
    }
    if http_status is not None:
        record["http_status"] = http_status
    if error_code is not None:
        record["error_code"] = error_code
    logger.info(json.dumps(record, separators=(",", ":")))


# ---------------------------------------------------------------------------
# In-Flight & Completed Request Idempotency Guard
# ---------------------------------------------------------------------------
class RequestIdempotencyGuard:
    """Prevents duplicate financial writes from double-clicks or retried client requests."""

    def __init__(self, ttl_s: float = CONFIG.idempotency_ttl_s) -> None:
        self._ttl_s = ttl_s
        self._in_flight: Dict[str, float] = {}
        self._completed: Dict[str, Tuple[float, Any]] = {}

    def _prune(self, now: float) -> None:
        stale_done = [k for k, (ts, _) in self._completed.items() if now - ts > self._ttl_s]
        for k in stale_done:
            self._completed.pop(k, None)
        stale_fly = [k for k, ts in self._in_flight.items() if now - ts > self._ttl_s * 2]
        for k in stale_fly:
            self._in_flight.pop(k, None)

    def check_or_acquire(self, key: Optional[str], cid: str) -> Optional[Any]:
        """Return cached response if already completed; raise 409 if still in-flight."""
        if not key or not key.strip():
            return None
        norm = key.strip()[:128]
        now = time.monotonic()
        self._prune(now)

        if norm in self._completed:
            return self._completed[norm][1]
        if norm in self._in_flight:
            raise AppError(
                409,
                "DUPLICATE_REQUEST",
                "This request is already being processed. Please wait a moment.",
                retryable=False,
                correlation_id=cid,
            )
        self._in_flight[norm] = now
        return None

    def mark_complete(self, key: Optional[str], response: Any) -> None:
        if not key or not key.strip():
            return
        norm = key.strip()[:128]
        self._in_flight.pop(norm, None)
        self._completed[norm] = (time.monotonic(), response)

    def release_on_error(self, key: Optional[str]) -> None:
        if not key or not key.strip():
            return
        self._in_flight.pop(key.strip()[:128], None)

    def clear(self) -> None:
        self._in_flight.clear()
        self._completed.clear()

    def clear_prefix(self, prefix: str) -> None:
        if not prefix:
            return
        for k in [key for key in self._in_flight if key.startswith(prefix)]:
            self._in_flight.pop(k, None)
        for k in [key for key in self._completed if key.startswith(prefix)]:
            self._completed.pop(k, None)


IDEMPOTENCY_GUARD = RequestIdempotencyGuard()


# ---------------------------------------------------------------------------
# Lazy AsyncSarvamAI Client Management
# ---------------------------------------------------------------------------
_async_sarvam_client: Optional[AsyncSarvamAI] = None


def is_sarvam_configured() -> bool:
    key = (os.getenv("SARVAM_API_KEY") or "").strip()
    return len(key) > 0


def get_async_sarvam_client(cid: Optional[str] = None) -> AsyncSarvamAI:
    global _async_sarvam_client
    if _async_sarvam_client is not None:
        return _async_sarvam_client
    api_key = (os.getenv("SARVAM_API_KEY") or "").strip()
    if not api_key:
        raise AppError(
            503,
            "SERVICE_NOT_CONFIGURED",
            "Sarvam AI credentials are not configured on the server.",
            retryable=False,
            correlation_id=cid,
        )
    _async_sarvam_client = AsyncSarvamAI(api_subscription_key=api_key)
    return _async_sarvam_client


def reset_async_sarvam_client() -> None:
    global _async_sarvam_client
    _async_sarvam_client = None


# ---------------------------------------------------------------------------
# Retry, Retry-After & Error Normalization Engine
# ---------------------------------------------------------------------------
def parse_retry_after(headers: Optional[Dict[str, str]]) -> Optional[float]:
    if not headers:
        return None
    raw = None
    for k, v in headers.items():
        if k.lower() == "retry-after":
            raw = str(v).strip()
            break
    if not raw:
        return None
    try:
        secs = float(raw)
        if math.isfinite(secs) and secs >= 0:
            return secs
    except ValueError:
        pass
    try:
        dt = parsedate_to_datetime(raw)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        delta = (dt - datetime.now(timezone.utc)).total_seconds()
        return max(0.0, delta)
    except Exception:
        return None


def _extract_status_and_headers(exc: Exception) -> Tuple[Optional[int], Optional[Dict[str, str]]]:
    if isinstance(exc, SarvamApiError):
        return exc.status_code, exc.headers
    if isinstance(exc, httpx.HTTPStatusError):
        return exc.response.status_code, dict(exc.response.headers)
    status = getattr(exc, "status_code", None)
    headers = getattr(exc, "headers", None)
    return (int(status) if isinstance(status, int) else None), (
        dict(headers) if isinstance(headers, dict) else None
    )


def map_upstream_exception(exc: Exception, *, operation: str, cid: str) -> AppError:
    if isinstance(exc, AppError):
        return exc

    if isinstance(exc, (asyncio.TimeoutError, TimeoutError, httpx.TimeoutException)):
        return AppError(
            504,
            "UPSTREAM_TIMEOUT",
            "The AI service took too long to respond. Please try again.",
            retryable=True,
            correlation_id=cid,
        )

    if isinstance(exc, httpx.ConnectError):
        return AppError(
            502,
            "UPSTREAM_UNAVAILABLE",
            "Unable to reach the AI service right now. Please try again shortly.",
            retryable=True,
            correlation_id=cid,
        )

    status_code, headers = _extract_status_and_headers(exc)
    retry_after = parse_retry_after(headers)
    retry_after_int = math.ceil(retry_after) if retry_after is not None else None

    if status_code in AUTH_HTTP_STATUSES:
        return AppError(
            502,
            "AUTH_ERROR",
            "Sarvam AI authentication failed. Check server API key configuration.",
            retryable=False,
            correlation_id=cid,
        )

    if status_code == 402:
        return AppError(
            502,
            "QUOTA_EXCEEDED",
            "Sarvam AI credits are exhausted. Please check account billing.",
            retryable=False,
            correlation_id=cid,
        )

    if status_code == 429:
        return AppError(
            429,
            "RATE_LIMITED",
            "Too many requests right now. Please wait a few seconds and try again.",
            retryable=True,
            retry_after_seconds=retry_after_int or 5,
            correlation_id=cid,
        )

    if status_code is not None and status_code in TRANSIENT_HTTP_STATUSES:
        return AppError(
            502,
            "UPSTREAM_UNAVAILABLE",
            "The AI service is temporarily unavailable. Please try again.",
            retryable=True,
            retry_after_seconds=retry_after_int,
            correlation_id=cid,
        )

    if status_code in {400, 413, 415, 422}:
        return AppError(
            422,
            "INVALID_INPUT",
            f"The input could not be processed for {operation}. Please check and try again.",
            retryable=False,
            correlation_id=cid,
        )

    return AppError(
        502,
        "UPSTREAM_UNAVAILABLE",
        "An unexpected AI service error occurred. Please try again.",
        retryable=True,
        correlation_id=cid,
    )


async def execute_sarvam_call(
    *,
    operation: str,
    cid: str,
    timeout_s: float,
    call: Callable[[Dict[str, Any]], Awaitable[T]],
    max_retries: int = CONFIG.max_transient_retries,
    deadline_monotonic: Optional[float] = None,
) -> T:
    """Run one async Sarvam operation with explicit timeout, deadline, bounded retry & telemetry.

    Always sets `request_options={"timeout_in_seconds": ..., "max_retries": 0}` so the SDK's
    internal default retries (2) do not compound with our outer bounded retry policy.
    """
    attempts = max(1, max_retries + 1)

    for attempt in range(1, attempts + 1):
        effective_timeout = timeout_s
        if deadline_monotonic is not None:
            remaining = deadline_monotonic - time.monotonic()
            if remaining <= 0.2:
                err = AppError(
                    504,
                    "UPSTREAM_TIMEOUT",
                    "The request exceeded its time budget. Please try again.",
                    retryable=True,
                    correlation_id=cid,
                )
                log_event(
                    correlation_id=cid,
                    operation=operation,
                    status="error",
                    duration_ms=0.0,
                    attempt=attempt,
                    http_status=504,
                    error_code=err.code,
                )
                raise err
            effective_timeout = min(timeout_s, max(1.0, remaining))

        req_opts: Dict[str, Any] = {
            "timeout_in_seconds": max(1, int(math.ceil(effective_timeout))),
            "max_retries": 0,  # Critical: disable SDK retries to avoid compounded amplification
        }

        t0 = time.monotonic()
        try:
            result = await asyncio.wait_for(call(req_opts), timeout=effective_timeout + 1.0)
            log_event(
                correlation_id=cid,
                operation=operation,
                status="ok",
                duration_ms=(time.monotonic() - t0) * 1000.0,
                attempt=attempt,
            )
            return result
        except Exception as exc:
            elapsed_ms = (time.monotonic() - t0) * 1000.0
            status_code, headers = _extract_status_and_headers(exc)
            mapped = map_upstream_exception(exc, operation=operation, cid=cid)

            can_retry = mapped.retryable and attempt < attempts
            if can_retry:
                retry_after = parse_retry_after(headers)
                delay = (
                    retry_after
                    if retry_after is not None
                    else CONFIG.retry_base_delay_s * (2 ** (attempt - 1))
                )
                delay = min(CONFIG.retry_max_delay_s, max(0.05, delay))

                if deadline_monotonic is not None:
                    left = deadline_monotonic - time.monotonic()
                    if left <= delay + 1.0:
                        can_retry = False

            log_event(
                correlation_id=cid,
                operation=operation,
                status="retry" if can_retry else "error",
                duration_ms=elapsed_ms,
                attempt=attempt,
                http_status=status_code or mapped.status_code,
                error_code=mapped.code,
            )

            if can_retry:
                await asyncio.sleep(delay)
                continue

            raise mapped from exc

    raise AppError(
        502,
        "UPSTREAM_UNAVAILABLE",
        "The AI service could not complete the request.",
        retryable=True,
        correlation_id=cid,
    )


# ---------------------------------------------------------------------------
# Strict Input Validators (Audio & Receipts)
# ---------------------------------------------------------------------------
def parse_wav_duration_seconds(data: bytes) -> Optional[float]:
    """Parse RIFF/WAVE header cleanly to determine duration without external libraries."""
    if len(data) < 44 or data[0:4] != b"RIFF" or data[8:12] != b"WAVE":
        return None
    offset = 12
    byte_rate: Optional[int] = None
    data_size: Optional[int] = None

    while offset + 8 <= len(data):
        chunk_id = data[offset : offset + 4]
        chunk_size = struct.unpack_from("<I", data, offset + 4)[0]
        chunk_start = offset + 8
        if chunk_id == b"fmt " and chunk_size >= 16 and chunk_start + 16 <= len(data):
            byte_rate = struct.unpack_from("<I", data, chunk_start + 8)[0]
        elif chunk_id == b"data":
            data_size = min(chunk_size, len(data) - chunk_start)
        offset = chunk_start + chunk_size + (chunk_size % 2)
        if byte_rate and data_size is not None:
            break

    if not byte_rate or byte_rate <= 0 or data_size is None:
        return None
    return data_size / float(byte_rate)


def validate_audio_upload(
    audio_bytes: bytes, filename: str, content_type: str, cid: str
) -> Tuple[str, str, Optional[float]]:
    if not audio_bytes or len(audio_bytes) < 64:
        raise AppError(
            400,
            "AUDIO_EMPTY",
            "The audio recording is empty or too short. Please try again.",
            retryable=False,
            correlation_id=cid,
        )
    if len(audio_bytes) > CONFIG.max_audio_bytes:
        raise AppError(
            413,
            "AUDIO_TOO_LARGE",
            "Audio file exceeds the 10 MB upload limit.",
            retryable=False,
            correlation_id=cid,
        )

    ext = os.path.splitext(filename.lower())[1]
    base_mime = (content_type or "").split(";")[0].strip().lower()
    if ext not in ALLOWED_AUDIO_EXTS and base_mime not in ALLOWED_AUDIO_MIMES:
        raise AppError(
            415,
            "AUDIO_UNSUPPORTED_FORMAT",
            "Unsupported audio format. Please upload WAV, MP3, WebM, OGG, M4A, or FLAC.",
            retryable=False,
            correlation_id=cid,
        )

    duration_s = parse_wav_duration_seconds(audio_bytes)
    if duration_s is not None:
        if duration_s < 0.15:
            raise AppError(
                422,
                "AUDIO_EMPTY",
                "Recording was too short to transcribe. Please speak for at least one second.",
                retryable=False,
                correlation_id=cid,
            )
        if duration_s > CONFIG.max_audio_duration_s:
            raise AppError(
                422,
                "AUDIO_TOO_LONG",
                "Audio clips must be 30 seconds or shorter for instant transcription.",
                retryable=False,
                correlation_id=cid,
            )

    clean_name = filename.strip() or "recording.wav"
    clean_mime = base_mime if base_mime in ALLOWED_AUDIO_MIMES else "audio/wav"
    return clean_name, clean_mime, duration_s


# ---------------------------------------------------------------------------
# Strict Pydantic Schemas & Bounded JSON Parsing for Sarvam-105B
# ---------------------------------------------------------------------------
class ExtractedExpenseSchema(BaseModel):
    amount: float = Field(..., description="Expense amount in INR, or 0 if unclear")
    category: str = Field(..., min_length=1, max_length=64)
    merchant: str = Field("", max_length=200)
    date: str = Field("", max_length=32)
    notes: str = Field("", max_length=500)
    is_completed_expense: bool = Field(
        True,
        description="False if the utterance is a hypothetical, future plan, or question (e.g. 'I might spend 2000 tomorrow'), True only for an already completed payment/purchase.",
    )
    confident: bool = Field(True)


def parse_bounded_json_object(raw_text: str, cid: str) -> Dict[str, Any]:
    """Bounded, non-greedy JSON object parser using json.JSONDecoder.raw_decode."""
    if not isinstance(raw_text, str) or not raw_text.strip():
        raise AppError(
            502,
            "MALFORMED_AI_RESPONSE",
            "The AI returned an empty structured response. Please try again.",
            retryable=True,
            correlation_id=cid,
        )

    cleaned = raw_text.strip()
    fence_match = re.match(r"^```(?:json)?\s*(.*?)\s*```$", cleaned, flags=re.IGNORECASE | re.DOTALL)
    if fence_match:
        cleaned = fence_match.group(1).strip()

    decoder = json.JSONDecoder()
    # Direct parse first
    try:
        parsed, _ = decoder.raw_decode(cleaned)
        if isinstance(parsed, dict):
            return parsed
    except json.JSONDecodeError:
        pass

    # Bounded scan: check at most first 5 '{' starts without greedy regex backtracking
    search_idx = 0
    for _ in range(5):
        brace_pos = cleaned.find("{", search_idx)
        if brace_pos == -1:
            break
        try:
            parsed, _ = decoder.raw_decode(cleaned, brace_pos)
            if isinstance(parsed, dict):
                return parsed
        except json.JSONDecodeError:
            pass
        search_idx = brace_pos + 1

    raise AppError(
        502,
        "MALFORMED_AI_RESPONSE",
        "Could not read structured data from the AI response. Please try again.",
        retryable=True,
        correlation_id=cid,
    )


def wrap_untrusted_data(label: str, content: Any) -> str:
    """Wrap untrusted user/OCR data cleanly to prevent prompt injection."""
    serialized = (
        content
        if isinstance(content, str)
        else json.dumps(content, ensure_ascii=False, separators=(",", ":"))
    )
    safe_text = serialized.replace("</untrusted_input>", "< /untrusted_input >")
    return f'<untrusted_input name="{label}">\n{safe_text}\n</untrusted_input>'


# ---------------------------------------------------------------------------
# Six Hardened Async Sarvam Operations
# ---------------------------------------------------------------------------
async def transcribe_audio(
    *,
    audio_bytes: bytes,
    filename: str,
    content_type: str,
    speech_language: str,
    cid: str,
    deadline_monotonic: Optional[float] = None,
    trace: Optional[PipelineTrace] = None,
) -> Tuple[str, str]:
    """Saaras v4 transcription with auto language detection or explicit language."""
    clean_name, clean_mime, _ = validate_audio_upload(audio_bytes, filename, content_type, cid)
    lang_param = (
        "unknown"
        if speech_language == "auto" or speech_language not in SUPPORTED_LANGUAGES
        else speech_language
    )

    client = get_async_sarvam_client(cid)

    async def _do_call(req_opts: Dict[str, Any]) -> Any:
        return await client.speech_to_text.transcribe(
            file=(clean_name, io.BytesIO(audio_bytes), clean_mime),
            model="saaras:v4",
            mode="transcribe",
            language_code=lang_param,
            request_options=req_opts,
        )

    t0 = time.monotonic()
    resp = await execute_sarvam_call(
        operation="saaras.transcribe",
        cid=cid,
        timeout_s=CONFIG.stt_timeout_s,
        call=_do_call,
        deadline_monotonic=deadline_monotonic,
    )
    elapsed_ms = (time.monotonic() - t0) * 1000.0

    transcript = str(getattr(resp, "transcript", "") or "").strip()
    detected = str(getattr(resp, "language_code", "") or "").strip() or (
        lang_param if lang_param != "unknown" else "hi-IN"
    )
    if not transcript:
        raise AppError(
            422,
            "SPEECH_NOT_DETECTED",
            "No speech was detected in the recording. Please speak clearly and try again.",
            retryable=False,
            correlation_id=cid,
        )
    if trace is not None:
        trace.add(
            product_id="saaras_v4",
            action_code="speech_recognized",
            duration_ms=elapsed_ms,
            detail=detected,
        )
    return transcript, detected


async def chat_105b_text(
    *,
    messages: List[Dict[str, str]],
    cid: str,
    max_tokens: int = 320,
    temperature: float = 0.25,
    operation: str = "sarvam105b.chat",
    deadline_monotonic: Optional[float] = None,
    trace: Optional[PipelineTrace] = None,
    trace_action: str = "answer_generated",
) -> str:
    """Async Sarvam-105B Conversations completion with bounded empty-content retry."""
    client = get_async_sarvam_client(cid)
    t0 = time.monotonic()

    async def _run_once(tok_budget: int) -> str:
        async def _do_call(req_opts: Dict[str, Any]) -> Any:
            return await client.chat.completions_v2(
                model="sarvam-105b-conversations",
                messages=messages,
                max_tokens=tok_budget,
                temperature=temperature,
                request_options=req_opts,
            )

        resp = await execute_sarvam_call(
            operation=operation,
            cid=cid,
            timeout_s=CONFIG.chat_timeout_s,
            call=_do_call,
            deadline_monotonic=deadline_monotonic,
        )
        choices = getattr(resp, "choices", None)
        if not choices or not isinstance(choices, Sequence):
            return ""
        msg = getattr(choices[0], "message", None)
        return str(getattr(msg, "content", "") or "").strip()

    content = await _run_once(max_tokens)
    if not content:
        # One bounded retry with a modest token bump (handles occasional content=None)
        content = await _run_once(min(1536, max_tokens + 256))
    if not content:
        raise AppError(
            502,
            "MALFORMED_AI_RESPONSE",
            "The AI model returned an empty response. Please try again.",
            retryable=True,
            correlation_id=cid,
        )
    if trace is not None:
        trace.add(
            product_id="sarvam_105b",
            action_code=trace_action,
            duration_ms=(time.monotonic() - t0) * 1000.0,
        )
    return content


async def chat_105b_structured(
    *,
    messages: List[Dict[str, str]],
    schema_model: Type[SchemaT],
    schema_name: str,
    cid: str,
    max_tokens: int = 512,
    temperature: float = 0.15,
    operation: str = "sarvam105b.extract",
    deadline_monotonic: Optional[float] = None,
    trace: Optional[PipelineTrace] = None,
    trace_action: str = "expense_extracted",
) -> SchemaT:
    """Structured JSON extraction via Sarvam-105B using json_schema (with json_object fallback) + Pydantic."""
    client = get_async_sarvam_client(cid)
    t0 = time.monotonic()
    schema_dict = schema_model.model_json_schema()
    json_schema_format: Dict[str, Any] = {
        "type": "json_schema",
        "json_schema": {
            "name": schema_name,
            "schema": schema_dict,
            "strict": True,
        },
    }

    # Include the compact JSON schema contract directly in the system message so models
    # always emit exact property names even when response_format is enforced loosely.
    compact_schema_str = json.dumps(schema_dict, ensure_ascii=False, separators=(",", ":"))
    schema_instruction = (
        f"\nYou MUST respond with a single valid JSON object using ONLY the exact property names "
        f"defined in this JSON Schema:\n{compact_schema_str}"
    )
    enriched_messages = [dict(m) for m in messages]
    if enriched_messages and enriched_messages[0].get("role") == "system":
        enriched_messages[0]["content"] = f"{enriched_messages[0]['content']}{schema_instruction}"
    else:
        enriched_messages.insert(
            0, {"role": "system", "content": f"Output strict JSON.{schema_instruction}"}
        )

    async def _call_with_format(resp_format: Dict[str, Any], tok_budget: int) -> str:
        async def _do_call(req_opts: Dict[str, Any]) -> Any:
            return await client.chat.completions_v2(
                model="sarvam-105b-conversations",
                messages=enriched_messages,
                max_tokens=tok_budget,
                temperature=temperature,
                response_format=resp_format,
                request_options=req_opts,
            )

        resp = await execute_sarvam_call(
            operation=operation,
            cid=cid,
            timeout_s=CONFIG.chat_timeout_s,
            call=_do_call,
            deadline_monotonic=deadline_monotonic,
        )
        choices = getattr(resp, "choices", None)
        if not choices or not isinstance(choices, Sequence):
            return ""
        msg = getattr(choices[0], "message", None)
        return str(getattr(msg, "content", "") or "").strip()

    try:
        raw_text = await _call_with_format(json_schema_format, max_tokens)
    except AppError as err:
        # If provider rejects json_schema specifically (422 INVALID_INPUT), retry once with json_object
        if err.code == "INVALID_INPUT":
            raw_text = await _call_with_format({"type": "json_object"}, max_tokens)
        else:
            raise

    if not raw_text:
        raw_text = await _call_with_format({"type": "json_object"}, min(1536, max_tokens + 256))

    data = parse_bounded_json_object(raw_text, cid)
    try:
        validated = schema_model.model_validate(data)
    except PydanticValidationError as exc:
        raise AppError(
            502,
            "MALFORMED_AI_RESPONSE",
            "Extracted financial fields failed validation. Please try again.",
            retryable=True,
            correlation_id=cid,
        ) from exc

    if trace is not None:
        trace.add(
            product_id="sarvam_105b",
            action_code=trace_action,
            duration_ms=(time.monotonic() - t0) * 1000.0,
        )
    return validated


async def run_prism_decision(
    *,
    state: Any,
    questions: Dict[str, Any],
    cid: str,
    operation: str = "prism.decide",
    deadline_monotonic: Optional[float] = None,
) -> Dict[str, Any]:
    """Async Sarvam Prism decision call with strict answer validation."""
    client = get_async_sarvam_client(cid)

    async def _do_call(req_opts: Dict[str, Any]) -> Any:
        return await client.decisions.create(
            model="sarvam-prism",
            state=state,
            questions=questions,
            request_options=req_opts,
        )

    resp = await execute_sarvam_call(
        operation=operation,
        cid=cid,
        timeout_s=CONFIG.prism_timeout_s,
        call=_do_call,
        deadline_monotonic=deadline_monotonic,
    )

    answers = getattr(resp, "answers", None)
    if not isinstance(answers, dict):
        raise AppError(
            502,
            "MALFORMED_AI_RESPONSE",
            "Decision engine returned an invalid response structure.",
            retryable=True,
            correlation_id=cid,
        )

    for q_key in questions:
        if q_key not in answers or answers[q_key] is None:
            raise AppError(
                502,
                "MALFORMED_AI_RESPONSE",
                f"Decision engine omitted required answer '{q_key}'.",
                retryable=True,
                correlation_id=cid,
            )
    return answers


def validate_prism_choice(
    ans: Any, allowed_choices: Sequence[str], cid: str
) -> Tuple[str, Dict[str, float], float, float]:
    """Validate Prism choice answer and separate calibrated probability from normalized confidence."""
    choice = str(getattr(ans, "choice", "") or "")
    raw_probs = getattr(ans, "probabilities", None)
    raw_conf = getattr(ans, "confidence", None)

    if choice not in allowed_choices or not isinstance(raw_probs, dict) or not raw_probs:
        raise AppError(
            502,
            "MALFORMED_AI_RESPONSE",
            "Decision engine returned an unrecognized classification.",
            retryable=True,
            correlation_id=cid,
        )

    probs: Dict[str, float] = {}
    for k, v in raw_probs.items():
        try:
            fv = float(v)
        except (TypeError, ValueError) as exc:
            raise AppError(
                502,
                "MALFORMED_AI_RESPONSE",
                "Decision probabilities were malformed.",
                retryable=True,
                correlation_id=cid,
            ) from exc
        if not math.isfinite(fv) or fv < -0.01 or fv > 1.01:
            raise AppError(
                502,
                "MALFORMED_AI_RESPONSE",
                "Decision probabilities were out of range.",
                retryable=True,
                correlation_id=cid,
            )
        probs[str(k)] = round(min(1.0, max(0.0, fv)), 4)

    top_probability = probs.get(choice)
    if top_probability is None:
        raise AppError(
            502,
            "MALFORMED_AI_RESPONSE",
            "Decision probability missing for winning choice.",
            retryable=True,
            correlation_id=cid,
        )

    try:
        conf_val = float(raw_conf) if raw_conf is not None else top_probability
        if not math.isfinite(conf_val):
            conf_val = top_probability
    except (TypeError, ValueError):
        conf_val = top_probability

    return choice, probs, top_probability, round(min(1.0, max(0.0, conf_val)), 4)


def validate_prism_score(
    ans: Any, score_levels: Sequence[str], cid: str
) -> Tuple[float, str, float]:
    """Validate 0-based Prism score and transform cleanly to 1-based [1.0..10.0] gauge."""
    raw_score = getattr(ans, "score", None)
    try:
        score_zero_based = float(raw_score)
    except (TypeError, ValueError) as exc:
        raise AppError(
            502,
            "MALFORMED_AI_RESPONSE",
            "Decision impact score was missing or malformed.",
            retryable=True,
            correlation_id=cid,
        ) from exc

    max_idx = len(score_levels) - 1
    if not math.isfinite(score_zero_based) or score_zero_based < -0.5 or score_zero_based > max_idx + 0.5:
        raise AppError(
            502,
            "MALFORMED_AI_RESPONSE",
            "Decision impact score was out of range.",
            retryable=True,
            correlation_id=cid,
        )

    clamped_zero = min(float(max_idx), max(0.0, score_zero_based))
    one_based = round(clamped_zero + 1.0, 1)
    legend_map = getattr(ans, "legend", None)
    idx_int = min(max_idx, max(0, round(clamped_zero)))
    legend_text = (
        str(legend_map.get(str(idx_int), score_levels[idx_int]))
        if isinstance(legend_map, dict)
        else score_levels[idx_int]
    )
    raw_conf = getattr(ans, "confidence", None)
    try:
        score_conf = round(float(raw_conf), 4) if raw_conf is not None and math.isfinite(float(raw_conf)) else 0.0
    except (TypeError, ValueError):
        score_conf = 0.0
    return one_based, legend_text, score_conf


async def translate_with_fallback(
    *,
    text: str,
    target_language: str,
    cid: str,
    deadline_monotonic: Optional[float] = None,
    trace: Optional[PipelineTrace] = None,
) -> Tuple[str, bool, str]:
    """Translate English financial prose via Mayura -> sarvam-translate -> English fallback.

    Returns (final_text, translation_fallback, translation_provider).
    Never wastes retries on invalid credentials (401/403) or quota (402).
    """
    if target_language == "en-IN" or not text.strip():
        return text, False, "none"

    client = get_async_sarvam_client(cid)

    # Primary: Mayura modern-colloquial
    try:
        t0 = time.monotonic()

        async def _mayura_call(req_opts: Dict[str, Any]) -> Any:
            return await client.text.translate(
                input=text,
                source_language_code="en-IN",
                target_language_code=target_language,
                model="mayura:v1",
                mode="modern-colloquial",
                request_options=req_opts,
            )

        resp = await execute_sarvam_call(
            operation="mayura.translate",
            cid=cid,
            timeout_s=CONFIG.translate_timeout_s,
            call=_mayura_call,
            deadline_monotonic=deadline_monotonic,
        )
        translated = str(getattr(resp, "translated_text", "") or "").strip()
        if translated:
            if trace is not None:
                trace.add(
                    product_id="mayura",
                    action_code="text_translated",
                    duration_ms=(time.monotonic() - t0) * 1000.0,
                    detail=target_language,
                )
            return translated, False, "mayura:v1"
    except AppError as err:
        if err.code in {"AUTH_ERROR", "QUOTA_EXCEEDED", "SERVICE_NOT_CONFIGURED"}:
            # Do not waste secondary calls on bad credentials/quota; return trustworthy English
            log_event(
                correlation_id=cid,
                operation="translate.fallback_english",
                status="error",
                duration_ms=0.0,
                error_code=err.code,
            )
            return text, True, "fallback_english"

    # Secondary documented fallback: sarvam-translate:v1 (formal)
    try:
        t1 = time.monotonic()

        async def _fallback_call(req_opts: Dict[str, Any]) -> Any:
            return await client.text.translate(
                input=text,
                source_language_code="en-IN",
                target_language_code=target_language,
                model="sarvam-translate:v1",
                mode="formal",
                request_options=req_opts,
            )

        resp2 = await execute_sarvam_call(
            operation="sarvam_translate.translate",
            cid=cid,
            timeout_s=CONFIG.translate_timeout_s,
            call=_fallback_call,
            max_retries=0,  # Already retried primary; single clean secondary attempt
            deadline_monotonic=deadline_monotonic,
        )
        translated2 = str(getattr(resp2, "translated_text", "") or "").strip()
        if translated2:
            if trace is not None:
                trace.add(
                    product_id="sarvam_translate",
                    action_code="text_translated",
                    duration_ms=(time.monotonic() - t1) * 1000.0,
                    detail=target_language,
                )
            return translated2, False, "sarvam-translate:v1"
    except AppError as err2:
        log_event(
            correlation_id=cid,
            operation="translate.fallback_english",
            status="error",
            duration_ms=0.0,
            error_code=err2.code,
        )

    # Preserve accurate English financial figures if both translation providers fail
    return text, True, "fallback_english"


def _validate_base64_audio(b64_audio: Any) -> Optional[str]:
    if not isinstance(b64_audio, str) or not b64_audio.strip():
        return None
    cleaned = b64_audio.strip()
    try:
        decoded = base64.b64decode(cleaned, validate=True)
    except Exception:
        return None
    if len(decoded) < 44:
        return None
    return cleaned


async def synthesize_speech_optional(
    *,
    text: str,
    language_code: str,
    cid: str,
    deadline_monotonic: Optional[float] = None,
    trace: Optional[PipelineTrace] = None,
) -> Dict[str, Any]:
    """Bulbul v4-flash TTS that gracefully degrades to text-only if synthesis fails."""
    lang = language_code if language_code in SUPPORTED_LANGUAGES else "en-IN"
    speaker = BULBUL_V4_SPEAKERS[lang]

    # Bulbul REST character limit is 2,500 chars
    safe_text = text.strip()[:2400]
    if not safe_text:
        return {
            "audio_base64": None,
            "audio_available": False,
            "audio_error_code": "TTS_EMPTY",
            "mime_type": None,
            "speaker": speaker,
        }

    try:
        client = get_async_sarvam_client(cid)
        t0 = time.monotonic()

        async def _tts_call(req_opts: Dict[str, Any]) -> Any:
            return await client.text_to_speech.convert(
                text=safe_text,
                language_code=lang,
                model="bulbul:v4-flash",
                speaker=speaker,
                enable_preprocessing=True,
                request_options=req_opts,
            )

        tts_resp = await execute_sarvam_call(
            operation="bulbul.tts",
            cid=cid,
            timeout_s=CONFIG.tts_timeout_s,
            call=_tts_call,
            deadline_monotonic=deadline_monotonic,
        )
        audios = getattr(tts_resp, "audios", None)
        valid_b64 = _validate_base64_audio(audios[0]) if isinstance(audios, Sequence) and audios else None
        if not valid_b64:
            log_event(
                correlation_id=cid,
                operation="bulbul.tts_validate",
                status="error",
                duration_ms=0.0,
                error_code="TTS_EMPTY",
            )
            return {
                "audio_base64": None,
                "audio_available": False,
                "audio_error_code": "TTS_UNAVAILABLE",
                "mime_type": None,
                "speaker": speaker,
            }

        if trace is not None:
            trace.add(
                product_id="bulbul_v4",
                action_code="audio_generated",
                duration_ms=(time.monotonic() - t0) * 1000.0,
                detail=lang,
            )
        return {
            "audio_base64": valid_b64,
            "audio_available": True,
            "audio_error_code": None,
            "mime_type": "audio/wav",
            "speaker": speaker,
        }
    except AppError as err:
        return {
            "audio_base64": None,
            "audio_available": False,
            "audio_error_code": err.code,
            "mime_type": None,
            "speaker": speaker,
        }


async def parse_receipt_document(
    *,
    raw_bytes: bytes,
    filename: str,
    content_type: str,
    language: str,
    document_language: str = "auto",
    cid: str,
    idempotency_key: Optional[str] = None,
    deadline_monotonic: Optional[float] = None,
    trace: Optional[PipelineTrace] = None,
) -> Dict[str, Any]:
    """Fully async Document AI parse -> monotonic-deadline poll -> safe bounded ZIP extraction.

    - Validates binary magic bytes, image/PDF integrity, encryption, and <=20 PDF pages.
    - Supports independent receipt OCR language (`document_language`) separate from UI language.
    - Enforces bounded ZIP download & decompression limits (text-only, anti zip-bomb).
    - Preserves `partially_completed` status explicitly instead of treating it as fully complete.
    """
    try:
        from backend.receipt_engine import (
            MAX_ZIP_DOWNLOAD_BYTES,
            extract_safe_markdown_from_zip,
            validate_receipt_document,
        )
    except ImportError:
        from receipt_engine import (
            MAX_ZIP_DOWNLOAD_BYTES,
            extract_safe_markdown_from_zip,
            validate_receipt_document,
        )

    t_validate_start = time.monotonic()
    validated = validate_receipt_document(raw_bytes, filename, content_type, cid)
    validate_ms = (time.monotonic() - t_validate_start) * 1000.0

    # Keep receipt OCR language independent of UI language when requested.
    # Default printed/bilingual Indian bills to en-IN when document_language is "auto",
    # or honor explicit regional language selection.
    if document_language and document_language != "auto" and document_language in SUPPORTED_LANGUAGES:
        doc_lang = document_language
    elif document_language == "auto":
        doc_lang = "en-IN"
    else:
        doc_lang = language if language in SUPPORTED_LANGUAGES else "en-IN"

    client = get_async_sarvam_client(cid)
    t_doc_start = time.monotonic()

    # Deterministic idempotency key ensures bounded submit retries reuse the exact same Doc AI job
    doc_idem = idempotency_key or hashlib.sha256(
        f"{cid}:{validated.file_sha256}:{doc_lang}".encode("utf-8")
    ).hexdigest()[:36]

    t_submit_start = time.monotonic()

    async def _submit_call(req_opts: Dict[str, Any]) -> Any:
        return await client.doc_ai.parse(
            idempotency_key=doc_idem,
            file=[(validated.clean_name, io.BytesIO(raw_bytes), validated.canonical_mime)],
            language=doc_lang,
            output_format="md",
            request_options=req_opts,
        )

    job = await execute_sarvam_call(
        operation="doc_ai.parse",
        cid=cid,
        timeout_s=CONFIG.doc_submit_timeout_s,
        call=_submit_call,
        deadline_monotonic=deadline_monotonic,
    )
    submit_ms = (time.monotonic() - t_submit_start) * 1000.0

    job_id = str(getattr(job, "job_id", "") or "").strip()
    if not job_id:
        raise AppError(
            502,
            "MALFORMED_AI_RESPONSE",
            "Document AI did not return a job identifier.",
            retryable=True,
            correlation_id=cid,
        )

    poll_deadline = time.monotonic() + CONFIG.doc_job_deadline_s
    if deadline_monotonic is not None:
        poll_deadline = min(poll_deadline, deadline_monotonic - 8.0)

    terminal = {"completed", "partially_completed", "failed", "rejected"}
    status_value = "pending"
    poll_interval = CONFIG.doc_poll_initial_s
    polls_count = 0
    pages_processed: Optional[int] = None
    doc_has_partial_errors = False
    t_poll_start = time.monotonic()

    while time.monotonic() < poll_deadline:
        polls_count += 1

        async def _status_call(req_opts: Dict[str, Any]) -> Any:
            return await client.doc_ai.get_status(job_id=job_id, request_options=req_opts)

        try:
            st = await execute_sarvam_call(
                operation="doc_ai.get_status",
                cid=cid,
                timeout_s=CONFIG.doc_poll_timeout_s,
                call=_status_call,
                deadline_monotonic=poll_deadline,
            )
        except AppError as poll_err:
            if poll_err.code == "UPSTREAM_TIMEOUT" and time.monotonic() >= poll_deadline - 0.25:
                break
            raise

        status_value = str(getattr(st, "status", "") or "pending").lower()
        usage = getattr(st, "usage", None)
        if usage is not None:
            raw_pages = getattr(usage, "pages_processed", None)
            if isinstance(raw_pages, int) and raw_pages >= 0:
                pages_processed = raw_pages
        docs_list = getattr(st, "documents", None)
        if isinstance(docs_list, Sequence):
            for doc_item in docs_list:
                doc_err = getattr(doc_item, "error", None)
                doc_st = str(getattr(doc_item, "status", "") or "").lower()
                if doc_err is not None or doc_st in {"failed", "partially_completed"}:
                    doc_has_partial_errors = True

        if status_value in terminal:
            break

        sleep_for = min(poll_interval, max(0.05, poll_deadline - time.monotonic()))
        if sleep_for <= 0.05:
            break
        await asyncio.sleep(sleep_for)
        poll_interval = min(CONFIG.doc_poll_max_s, poll_interval * 1.2)

    poll_ms = (time.monotonic() - t_poll_start) * 1000.0

    if status_value not in terminal:
        raise AppError(
            504,
            "RECEIPT_JOB_TIMEOUT",
            "Receipt scanning timed out before finishing. Please try again with a clearer image.",
            retryable=True,
            correlation_id=cid,
        )

    if status_value not in {"completed", "partially_completed"}:
        raise AppError(
            502,
            "RECEIPT_JOB_FAILED",
            "Document AI could not process this receipt. Please try a clearer photo or PDF.",
            retryable=False,
            correlation_id=cid,
        )

    is_partial = status_value == "partially_completed" or doc_has_partial_errors
    effective_doc_status = "partially_completed" if is_partial else "completed"

    async def _dl_url_call(req_opts: Dict[str, Any]) -> Any:
        return await client.doc_ai.get_download_url(job_id=job_id, request_options=req_opts)

    dl = await execute_sarvam_call(
        operation="doc_ai.get_download_url",
        cid=cid,
        timeout_s=CONFIG.doc_poll_timeout_s,
        call=_dl_url_call,
        deadline_monotonic=deadline_monotonic,
    )
    dl_url = str(getattr(dl, "url", "") or "").strip()
    if not dl_url:
        raise AppError(
            502,
            "MALFORMED_AI_RESPONSE",
            "Document AI returned an empty download link.",
            retryable=True,
            correlation_id=cid,
        )

    t0 = time.monotonic()
    try:
        async with httpx.AsyncClient(
            timeout=CONFIG.doc_download_timeout_s, follow_redirects=True
        ) as http_client:
            zip_resp = await http_client.get(dl_url)
            zip_resp.raise_for_status()
            zip_bytes = zip_resp.content
            if len(zip_bytes) > MAX_ZIP_DOWNLOAD_BYTES:
                raise AppError(
                    502,
                    "MALFORMED_AI_RESPONSE",
                    "Receipt OCR archive exceeded safe download size.",
                    retryable=False,
                    correlation_id=cid,
                )
        download_ms = (time.monotonic() - t0) * 1000.0
        log_event(
            correlation_id=cid,
            operation="doc_ai.download_zip",
            status="ok",
            duration_ms=download_ms,
        )
    except AppError:
        raise
    except Exception as exc:
        download_ms = (time.monotonic() - t0) * 1000.0
        mapped = map_upstream_exception(exc, operation="doc_ai.download_zip", cid=cid)
        log_event(
            correlation_id=cid,
            operation="doc_ai.download_zip",
            status="error",
            duration_ms=download_ms,
            error_code=mapped.code,
        )
        raise mapped from exc

    parsed_markdown = extract_safe_markdown_from_zip(zip_bytes, cid)

    if trace is not None:
        detail_tag = f"{doc_lang} · partial" if is_partial else doc_lang
        trace.add(
            product_id="doc_ai",
            action_code="receipt_digitized",
            duration_ms=(time.monotonic() - t_doc_start) * 1000.0,
            detail=detail_tag,
        )
    return {
        "job_id": job_id,
        "parsed_markdown": parsed_markdown,
        "doc_ai_status": effective_doc_status,
        "is_partial": is_partial,
        "document_language": doc_lang,
        "file_sha256": validated.file_sha256,
        "detected_format": validated.detected_format,
        "pdf_page_count": validated.pdf_page_count,
        "pages_processed": pages_processed,
        "stages": {
            "validated_ms": int(round(validate_ms)),
            "doc_ai_submit_ms": int(round(submit_ms)),
            "doc_ai_poll_ms": int(round(poll_ms)),
            "doc_ai_download_ms": int(round(download_ms)),
            "polls_count": polls_count,
        },
    }
