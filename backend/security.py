"""Security, anonymous session isolation, rate-limiting, concurrency, and CSRF layer.

Designed for a single-instance FastAPI + SQLite deployment with zero extra dependencies:
- Cryptographically HMAC-SHA256-signed HttpOnly session cookies backed by SQLite `sessions`.
- Never trusts unsigned client session headers (e.g., X-Hisab-Session).
- Sliding-window per-session and per-client-IP rate limiting with bounded memory.
- Async concurrency gates preventing expensive Sarvam AI / Document AI jobs from piling up.
- Strict CORS origin allowlist + Origin/Sec-Fetch-Site CSRF protection for mutating API routes.
- Privacy-safe operational logging (never logs secrets, transcripts, receipts, or financial data).
"""

from __future__ import annotations

import asyncio
import base64
import hashlib
import hmac
import ipaddress
import logging
import os
import re
import secrets
import sqlite3
import threading
import time
from collections import deque
from contextlib import asynccontextmanager
from dataclasses import dataclass
from pathlib import Path
from typing import AsyncIterator, Deque, Dict, List, Optional, Set, Tuple
from urllib.parse import urlparse

from fastapi import Request, UploadFile

try:
    from backend.sarvam_service import AppError, log_event
except ImportError:
    from sarvam_service import AppError, log_event

logger = logging.getLogger("hisabvoice.security")
if not logger.handlers:
    _handler = logging.StreamHandler()
    _handler.setFormatter(logging.Formatter("%(message)s"))
    logger.addHandler(_handler)
    logger.setLevel(logging.INFO)
    logger.propagate = False

SESSION_COOKIE_NAME = "hisab_session"
DEFAULT_SESSION_ID = "default"
DEMO_SESSION_RE = re.compile(r"^demo_[a-zA-Z0-9_-]{8,48}$")

DEV_DEFAULT_ORIGINS = (
    "http://127.0.0.1:5173",
    "http://localhost:5173",
    "http://127.0.0.1:8000",
    "http://localhost:8000",
)

MUTATING_METHODS = frozenset({"POST", "PUT", "PATCH", "DELETE"})

# Default trusted reverse-proxy CIDRs (loopback + RFC1918 + CGNAT/Render + IPv6 ULA).
# Never defaults to wildcard "*" so arbitrary public peers cannot spoof forwarded headers.
DEFAULT_TRUSTED_PROXY_IPS = (
    "127.0.0.1,::1,10.0.0.0/8,172.16.0.0/12,192.168.0.0/16,100.64.0.0/10,fc00::/7"
)

# Strict CSP for production SPA HTML (zero unsafe-inline scripts; init-theme.js is external)
SPA_CSP_HEADER = (
    "default-src 'self'; "
    "script-src 'self'; "
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; "
    "font-src 'self' https://fonts.gstatic.com data:; "
    "img-src 'self' data: blob:; "
    "media-src 'self' data: blob:; "
    "connect-src 'self'; "
    "object-src 'none'; "
    "frame-ancestors 'none'; "
    "base-uri 'self'; "
    "form-action 'self'"
)


def _env_bool(name: str, default: bool) -> bool:
    raw = os.getenv(name)
    if raw is None or not raw.strip():
        return default
    return raw.strip().lower() in {"1", "true", "yes", "on"}


def _env_int(name: str, default: int, *, minimum: int = 1, maximum: int = 10_000_000) -> int:
    raw = os.getenv(name)
    if raw is None or not raw.strip():
        return default
    try:
        val = int(raw.strip())
    except ValueError:
        return default
    return max(minimum, min(maximum, val))


@dataclass(frozen=True)
class SecurityConfig:
    env: str
    is_production: bool
    trust_proxy: bool
    forwarded_allow_ips: str
    trusted_proxy_hops: int
    allow_personal_mode: bool
    cookie_secure_mode: str  # "auto" | "1" | "0"
    session_ttl_seconds: int
    allowed_origins: Tuple[str, ...]

    rate_limit_enabled: bool
    rate_window_seconds: int
    ocr_session_per_window: int
    ocr_ip_per_window: int
    ai_session_per_window: int
    ai_ip_per_window: int
    crud_session_per_window: int
    crud_ip_per_window: int

    max_concurrent_ai_global: int
    max_concurrent_ai_session: int
    max_concurrent_ocr_global: int
    max_concurrent_ocr_session: int

    max_json_bytes: int
    max_audio_upload_bytes: int
    max_receipt_upload_bytes: int


def load_security_config() -> SecurityConfig:
    env = (os.getenv("HISAB_ENV") or "development").strip().lower()
    is_prod = env == "production"
    trust_proxy = _env_bool("HISAB_TRUST_PROXY", False)
    raw_fwd = (os.getenv("HISAB_FORWARDED_ALLOW_IPS") or "").strip()
    forwarded_allow_ips = (
        raw_fwd if raw_fwd else (DEFAULT_TRUSTED_PROXY_IPS if trust_proxy else "127.0.0.1")
    )
    trusted_proxy_hops = _env_int("HISAB_TRUSTED_PROXY_HOPS", 1, minimum=1, maximum=5)
    allow_personal = _env_bool("HISAB_ALLOW_PERSONAL_MODE", not is_prod)
    cookie_secure_mode = (os.getenv("HISAB_COOKIE_SECURE") or "auto").strip().lower()
    if cookie_secure_mode not in {"auto", "1", "0", "true", "false"}:
        cookie_secure_mode = "auto"

    raw_origins = os.getenv("HISAB_ALLOWED_ORIGINS")
    if raw_origins is not None:
        origins: List[str] = []
        for item in raw_origins.split(","):
            cleaned = item.strip().rstrip("/")
            if cleaned and cleaned != "*":
                origins.append(cleaned)
        allowed_origins = tuple(dict.fromkeys(origins))
    else:
        allowed_origins = () if is_prod else DEV_DEFAULT_ORIGINS

    return SecurityConfig(
        env=env,
        is_production=is_prod,
        trust_proxy=trust_proxy,
        forwarded_allow_ips=forwarded_allow_ips,
        trusted_proxy_hops=trusted_proxy_hops,
        allow_personal_mode=allow_personal,
        cookie_secure_mode=cookie_secure_mode,
        session_ttl_seconds=_env_int(
            "HISAB_SESSION_TTL_SECONDS", 7 * 86400, minimum=300, maximum=30 * 86400
        ),
        allowed_origins=allowed_origins,
        rate_limit_enabled=_env_bool("HISAB_RATE_LIMIT_ENABLED", True),
        rate_window_seconds=_env_int("HISAB_RATE_WINDOW_SECONDS", 60, minimum=5, maximum=3600),
        ocr_session_per_window=_env_int("HISAB_RATE_OCR_SESSION_PER_MIN", 12, minimum=1, maximum=1000),
        ocr_ip_per_window=_env_int("HISAB_RATE_OCR_IP_PER_MIN", 24, minimum=1, maximum=5000),
        ai_session_per_window=_env_int("HISAB_RATE_AI_SESSION_PER_MIN", 30, minimum=1, maximum=2000),
        ai_ip_per_window=_env_int("HISAB_RATE_AI_IP_PER_MIN", 60, minimum=1, maximum=5000),
        crud_session_per_window=_env_int("HISAB_RATE_CRUD_SESSION_PER_MIN", 120, minimum=5, maximum=10000),
        crud_ip_per_window=_env_int("HISAB_RATE_CRUD_IP_PER_MIN", 240, minimum=5, maximum=20000),
        max_concurrent_ai_global=_env_int("HISAB_MAX_CONCURRENT_AI_JOBS", 8, minimum=1, maximum=128),
        max_concurrent_ai_session=_env_int("HISAB_MAX_SESSION_AI_JOBS", 2, minimum=1, maximum=16),
        max_concurrent_ocr_global=_env_int("HISAB_MAX_CONCURRENT_OCR_JOBS", 4, minimum=1, maximum=64),
        max_concurrent_ocr_session=_env_int("HISAB_MAX_SESSION_OCR_JOBS", 1, minimum=1, maximum=8),
        max_json_bytes=_env_int("HISAB_MAX_JSON_BYTES", 256 * 1024, minimum=4096, maximum=4 * 1024 * 1024),
        max_audio_upload_bytes=_env_int(
            "HISAB_MAX_AUDIO_UPLOAD_BYTES", 11 * 1024 * 1024, minimum=64 * 1024, maximum=25 * 1024 * 1024
        ),
        max_receipt_upload_bytes=_env_int(
            "HISAB_MAX_RECEIPT_UPLOAD_BYTES", 16 * 1024 * 1024, minimum=64 * 1024, maximum=30 * 1024 * 1024
        ),
    )


# ---------------------------------------------------------------------------
# Client IP, HTTPS & Origin / CSRF Helpers
# ---------------------------------------------------------------------------
def is_loopback_host(host: Optional[str]) -> bool:
    if not host:
        return False
    cleaned = host.strip().lower()
    if cleaned in {"localhost", "testclient"}:
        return True
    try:
        return ipaddress.ip_address(cleaned).is_loopback
    except ValueError:
        return False


def _is_trusted_proxy_ip(host: Optional[str], allow_spec: str) -> bool:
    """Return True only if `host` matches an explicitly trusted proxy IP/CIDR."""
    if not host:
        return False
    cleaned = host.strip().lower()
    if not cleaned:
        return False
    tokens = [t.strip().lower() for t in allow_spec.split(",") if t.strip()]
    if "*" in tokens:
        return True
    if cleaned in {"testclient", "localhost"}:
        return any(t in {"127.0.0.1", "::1", "localhost", "testclient"} for t in tokens)
    try:
        addr = ipaddress.ip_address(cleaned)
    except ValueError:
        return cleaned in tokens

    for tok in tokens:
        if "/" in tok:
            try:
                if addr in ipaddress.ip_network(tok, strict=False):
                    return True
            except ValueError:
                continue
        else:
            try:
                if addr == ipaddress.ip_address(tok):
                    return True
            except ValueError:
                if cleaned == tok:
                    return True
    return False


def _parse_valid_ip(raw: str) -> Optional[str]:
    cand = raw.strip()
    if not cand:
        return None
    if cand.startswith("[") and "]" in cand:
        cand = cand[1 : cand.find("]")]
    elif cand.count(":") == 1:
        cand = cand.rsplit(":", 1)[0]
    try:
        return str(ipaddress.ip_address(cand))
    except ValueError:
        return None


def get_client_ip(request: Request, config: SecurityConfig) -> str:
    """Extract trustworthy client IP resistant to leftmost X-Forwarded-For spoofing.

    - If the socket peer is NOT a trusted proxy (e.g., direct client or already rewritten
      by uvicorn ProxyHeadersMiddleware to a public IP), ignore X-Forwarded-For completely.
    - When the peer IS a trusted proxy, walk X-Forwarded-For right-to-left skipping trusted
      proxy hops so attacker-injected leftmost entries cannot bypass per-IP rate limits.
    """
    peer = str(request.client.host)[:64] if (request.client and request.client.host) else ""

    if config.trust_proxy and _is_trusted_proxy_ip(peer, config.forwarded_allow_ips):
        xff = request.headers.get("x-forwarded-for", "")
        if xff:
            parts = [p.strip() for p in xff.split(",") if p.strip()]
            # Walk right-to-left: skip internal trusted proxies up to trusted_proxy_hops
            skipped = 0
            for raw_entry in reversed(parts):
                parsed = _parse_valid_ip(raw_entry)
                if not parsed:
                    continue
                if (
                    skipped < config.trusted_proxy_hops - 1
                    and _is_trusted_proxy_ip(parsed, config.forwarded_allow_ips)
                ):
                    skipped += 1
                    continue
                if _is_trusted_proxy_ip(parsed, config.forwarded_allow_ips) and len(parts) > 1:
                    skipped += 1
                    continue
                return parsed[:64]
            # Fallback to rightmost valid IP if all entries were private
            for raw_entry in reversed(parts):
                parsed = _parse_valid_ip(raw_entry)
                if parsed:
                    return parsed[:64]

        real_ip = _parse_valid_ip(request.headers.get("x-real-ip", ""))
        if real_ip:
            return real_ip[:64]

    return peer or "unknown"


def is_https_request(request: Request, config: SecurityConfig) -> bool:
    if request.url.scheme.lower() == "https":
        return True
    peer = str(request.client.host) if (request.client and request.client.host) else None
    if config.trust_proxy and _is_trusted_proxy_ip(peer, config.forwarded_allow_ips):
        xfp_raw = request.headers.get("x-forwarded-proto") or ""
        if xfp_raw:
            # Rightmost value is set by our edge proxy (not leftmost client-spoofed value)
            rightmost = xfp_raw.split(",")[-1].strip().lower()
            if rightmost == "https":
                return True
            if rightmost == "http":
                return False
    return False


def should_set_secure_cookie(request: Request, config: SecurityConfig) -> bool:
    if config.cookie_secure_mode in {"1", "true"}:
        return True
    if config.cookie_secure_mode in {"0", "false"}:
        return False
    return config.is_production or is_https_request(request, config)


def _normalize_origin(raw: str) -> Optional[str]:
    try:
        parsed = urlparse(raw.strip())
    except ValueError:
        return None
    if parsed.scheme not in {"http", "https"} or not parsed.netloc:
        return None
    return f"{parsed.scheme.lower()}://{parsed.netloc.lower()}"


def _expected_self_origins(request: Request, config: SecurityConfig) -> Set[str]:
    hosts: Set[str] = set()
    host_hdr = (request.headers.get("host") or "").strip().lower()
    if host_hdr:
        hosts.add(host_hdr)
    peer = str(request.client.host) if (request.client and request.client.host) else None
    if config.trust_proxy and _is_trusted_proxy_ip(peer, config.forwarded_allow_ips):
        xf_host_raw = request.headers.get("x-forwarded-host") or ""
        if xf_host_raw:
            xf_host = xf_host_raw.split(",")[-1].strip().lower()
            if xf_host:
                hosts.add(xf_host)
    if request.url.netloc:
        hosts.add(request.url.netloc.lower())

    schemes = {"https"} if is_https_request(request, config) else {"http"}
    if not config.is_production:
        schemes.update({"http", "https"})

    origins: Set[str] = set()
    for scheme in schemes:
        for h in hosts:
            origins.add(f"{scheme}://{h}")
    return origins


def verify_mutating_origin(request: Request, config: SecurityConfig, cid: str) -> None:
    """Block cross-site CSRF on cookie-authenticated mutating API requests."""
    if request.method.upper() not in MUTATING_METHODS:
        return

    sec_fetch_site = (request.headers.get("sec-fetch-site") or "").strip().lower()
    if sec_fetch_site == "cross-site":
        log_event(
            correlation_id=cid,
            operation="security.origin_blocked",
            status="forbidden",
            duration_ms=0.0,
            error_code="FORBIDDEN_ORIGIN",
        )
        raise AppError(
            403,
            "FORBIDDEN_ORIGIN",
            "Cross-site requests are not allowed.",
            retryable=False,
            correlation_id=cid,
        )

    raw_origin = (request.headers.get("origin") or "").strip()
    if not raw_origin:
        raw_referer = (request.headers.get("referer") or "").strip()
        if not raw_referer:
            return
        candidate = _normalize_origin(raw_referer)
    else:
        if raw_origin.lower() == "null":
            log_event(
                correlation_id=cid,
                operation="security.origin_blocked",
                status="forbidden",
                duration_ms=0.0,
                error_code="FORBIDDEN_ORIGIN",
            )
            raise AppError(
                403,
                "FORBIDDEN_ORIGIN",
                "Requests from a null origin are not allowed.",
                retryable=False,
                correlation_id=cid,
            )
        candidate = _normalize_origin(raw_origin)

    if not candidate:
        raise AppError(
            403,
            "FORBIDDEN_ORIGIN",
            "Invalid request origin.",
            retryable=False,
            correlation_id=cid,
        )

    allowed = _expected_self_origins(request, config) | {
        o.lower().rstrip("/") for o in config.allowed_origins
    }
    if candidate not in allowed:
        log_event(
            correlation_id=cid,
            operation="security.origin_blocked",
            status="forbidden",
            duration_ms=0.0,
            error_code="FORBIDDEN_ORIGIN",
        )
        raise AppError(
            403,
            "FORBIDDEN_ORIGIN",
            "Cross-origin request rejected.",
            retryable=False,
            correlation_id=cid,
        )


# ---------------------------------------------------------------------------
# HMAC-Signed Anonymous Session Management
# ---------------------------------------------------------------------------
class SessionSecretStore:
    """Resolves the HMAC signing key from HISAB_SESSION_SECRET or SQLite persistence."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._cache: Dict[str, bytes] = {}
        self._warned_ephemeral = False

    def clear_cache(self) -> None:
        with self._lock:
            self._cache.clear()

    def get_key(self, conn: sqlite3.Connection, db_path: Path, is_production: bool) -> bytes:
        env_secret = (os.getenv("HISAB_SESSION_SECRET") or "").strip()
        if env_secret:
            return hashlib.sha256(env_secret.encode("utf-8")).digest()

        cache_key = str(db_path.resolve())
        with self._lock:
            cached = self._cache.get(cache_key)
            if cached is not None:
                return cached

            row = conn.execute(
                "SELECT value FROM settings WHERE key = 'session_signing_secret'"
            ).fetchone()
            if row and row["value"]:
                raw_secret = str(row["value"])
            else:
                raw_secret = secrets.token_urlsafe(32)
                conn.execute(
                    "INSERT INTO settings (key, value) VALUES ('session_signing_secret', ?) "
                    "ON CONFLICT(key) DO NOTHING",
                    (raw_secret,),
                )
                row2 = conn.execute(
                    "SELECT value FROM settings WHERE key = 'session_signing_secret'"
                ).fetchone()
                if row2 and row2["value"]:
                    raw_secret = str(row2["value"])

            if is_production and not self._warned_ephemeral:
                self._warned_ephemeral = True
                logger.warning(
                    "HISAB_SESSION_SECRET not set in production; using persisted SQLite signing key. "
                    "Set HISAB_SESSION_SECRET in your environment for explicit secret rotation."
                )

            key_bytes = hashlib.sha256(raw_secret.encode("utf-8")).digest()
            self._cache[cache_key] = key_bytes
            return key_bytes


SECRET_STORE = SessionSecretStore()


def _b64url_encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).decode("ascii").rstrip("=")


def sign_session_token(session_id: str, expires_at: int, key: bytes) -> str:
    payload = f"{session_id}.{expires_at}".encode("ascii")
    sig = _b64url_encode(hmac.new(key, payload, hashlib.sha256).digest())
    return f"{session_id}.{expires_at}.{sig}"


def verify_session_token(
    token: str, key: bytes, *, now_ts: Optional[int] = None
) -> Tuple[Optional[str], str]:
    """Verify HMAC-signed session cookie token.

    Returns (session_id, status) where status is 'valid', 'expired', or 'invalid'.
    """
    if not token or len(token) > 256:
        return None, "invalid"
    parts = token.strip().split(".")
    if len(parts) != 3:
        return None, "invalid"
    session_id, exp_str, provided_sig = parts
    if not DEMO_SESSION_RE.match(session_id):
        return None, "invalid"
    try:
        expires_at = int(exp_str)
    except ValueError:
        return None, "invalid"

    payload = f"{session_id}.{expires_at}".encode("ascii")
    expected_sig = _b64url_encode(hmac.new(key, payload, hashlib.sha256).digest())
    if not hmac.compare_digest(expected_sig, provided_sig):
        return None, "invalid"

    now = int(time.time()) if now_ts is None else now_ts
    if expires_at <= now:
        return None, "expired"
    return session_id, "valid"


def is_demo_session(session_id: str) -> bool:
    return bool(DEMO_SESSION_RE.match(session_id))


def create_new_demo_session(
    conn: sqlite3.Connection,
    *,
    key: bytes,
    ttl_seconds: int,
    now_ts: Optional[int] = None,
) -> Tuple[str, str]:
    now = int(time.time()) if now_ts is None else now_ts
    expires_at = now + ttl_seconds
    session_id = f"demo_{secrets.token_hex(12)}"
    conn.execute(
        """
        INSERT INTO sessions (session_id, is_demo, created_at, last_seen_at, expires_at)
        VALUES (?, 1, ?, ?, ?)
        """,
        (session_id, now, now, expires_at),
    )
    token = sign_session_token(session_id, expires_at, key)
    return session_id, token


def cleanup_expired_sessions(
    conn: sqlite3.Connection, *, now_ts: Optional[int] = None
) -> int:
    """Delete expired anonymous demo sessions and all their scoped data. Never touches 'default'."""
    now = int(time.time()) if now_ts is None else now_ts
    rows = conn.execute(
        """
        SELECT session_id FROM sessions
        WHERE is_demo = 1 AND expires_at < ? AND session_id != ?
        """,
        (now, DEFAULT_SESSION_ID),
    ).fetchall()
    expired_ids = [str(r["session_id"]) for r in rows]
    if not expired_ids:
        return 0

    placeholders = ",".join("?" for _ in expired_ids)
    conn.execute(
        f"DELETE FROM receipt_items WHERE expense_id IN "
        f"(SELECT id FROM expenses WHERE session_id IN ({placeholders}))",
        expired_ids,
    )
    conn.execute(
        f"DELETE FROM receipt_records WHERE session_id IN ({placeholders})",
        expired_ids,
    )
    conn.execute(
        f"DELETE FROM receipt_drafts WHERE session_id IN ({placeholders})",
        expired_ids,
    )
    conn.execute(
        f"DELETE FROM expenses WHERE session_id IN ({placeholders})",
        expired_ids,
    )
    conn.execute(
        f"DELETE FROM session_settings WHERE session_id IN ({placeholders})",
        expired_ids,
    )
    conn.execute(
        f"DELETE FROM sessions WHERE session_id IN ({placeholders})",
        expired_ids,
    )
    return len(expired_ids)


class LazySessionCleaner:
    """Runs expired-session cleanup periodically without slowing down requests."""

    def __init__(self, interval_seconds: float = 900.0) -> None:
        self._interval = interval_seconds
        self._last_run = 0.0
        self._lock = threading.Lock()

    def maybe_cleanup(self, conn: sqlite3.Connection) -> int:
        now_mono = time.monotonic()
        with self._lock:
            if now_mono - self._last_run < self._interval:
                return 0
            self._last_run = now_mono
        return cleanup_expired_sessions(conn)

    def reset(self) -> None:
        with self._lock:
            self._last_run = 0.0


SESSION_CLEANER = LazySessionCleaner()


def resolve_authenticated_session(
    request: Request,
    conn: sqlite3.Connection,
    *,
    db_path: Path,
    config: SecurityConfig,
    cid: str,
) -> Tuple[str, Optional[str]]:
    """Resolve and validate the owning session for a request.

    Returns (session_id, new_signed_cookie_token_or_None).
    - Never trusts X-Hisab-Session.
    - Allows 'default' personal ledger ONLY when explicitly enabled in local dev on loopback
      via `X-Hisab-Mode: personal`.
    - Otherwise validates the server-signed `hisab_session` cookie against the `sessions` table,
      or mints a brand-new isolated `demo_<24-hex>` session.
    """
    SESSION_CLEANER.maybe_cleanup(conn)

    # Local-only personal ledger access (never active in production; strictly checks raw socket peer)
    requested_mode = (request.headers.get("x-hisab-mode") or "").strip().lower()
    if requested_mode == "personal":
        raw_peer = str(request.client.host) if (request.client and request.client.host) else None
        if config.allow_personal_mode and (not config.is_production) and is_loopback_host(raw_peer):
            return DEFAULT_SESSION_ID, None

    key = SECRET_STORE.get_key(conn, db_path, config.is_production)
    raw_cookie = request.cookies.get(SESSION_COOKIE_NAME)
    now = int(time.time())

    if raw_cookie:
        session_id, status = verify_session_token(raw_cookie, key, now_ts=now)
        if status == "valid" and session_id:
            row = conn.execute(
                "SELECT session_id, expires_at, last_seen_at FROM sessions WHERE session_id = ?",
                (session_id,),
            ).fetchone()
            if row and int(row["expires_at"]) > now:
                # Throttle last_seen writes to avoid write contention on rapid GET bursts
                if now - int(row["last_seen_at"]) >= 60:
                    conn.execute(
                        "UPDATE sessions SET last_seen_at = ? WHERE session_id = ?",
                        (now, session_id),
                    )
                return session_id, None
            # Cookie was valid HMAC but session expired or was purged on server
            status = "expired"

        if status == "invalid":
            log_event(
                correlation_id=cid,
                operation="session.invalid_signature",
                status="rejected",
                duration_ms=0.0,
                error_code="SESSION_INVALID",
            )
            if request.method.upper() in MUTATING_METHODS:
                request.state.clear_session_cookie = True
                raise AppError(
                    401,
                    "SESSION_INVALID",
                    "Your session could not be verified. Please refresh and try again.",
                    retryable=True,
                    correlation_id=cid,
                )

    # First-time visitor, expired cookie, or safe GET recovery -> mint fresh isolated demo session
    new_session_id, new_token = create_new_demo_session(
        conn, key=key, ttl_seconds=config.session_ttl_seconds, now_ts=now
    )
    log_event(
        correlation_id=cid,
        operation="session.issued",
        status="ok",
        duration_ms=0.0,
    )
    return new_session_id, new_token


# ---------------------------------------------------------------------------
# Sliding-Window Rate Limiter (Per-Session & Per-IP, Bounded Memory)
# ---------------------------------------------------------------------------
class SlidingWindowRateLimiter:
    def __init__(self, max_keys: int = 8192) -> None:
        self._lock = threading.Lock()
        self._buckets: Dict[str, Deque[float]] = {}
        self._max_keys = max_keys

    def clear(self) -> None:
        with self._lock:
            self._buckets.clear()

    def _prune_if_needed(self, now: float, window_s: float) -> None:
        if len(self._buckets) < self._max_keys:
            return
        cutoff = now - window_s
        stale = [k for k, dq in self._buckets.items() if not dq or dq[-1] < cutoff]
        for k in stale:
            self._buckets.pop(k, None)
        if len(self._buckets) >= self._max_keys:
            # Drop oldest quarter defensively
            drop_count = max(1, len(self._buckets) // 4)
            for k in list(self._buckets.keys())[:drop_count]:
                self._buckets.pop(k, None)

    def check_and_record(
        self,
        *,
        tier: str,
        session_id: str,
        client_ip: str,
        session_limit: int,
        ip_limit: int,
        window_seconds: int,
        cid: str,
    ) -> None:
        now = time.monotonic()
        cutoff = now - float(window_seconds)
        sess_key = f"{tier}:s:{session_id}"
        ip_key = f"{tier}:ip:{client_ip}"

        with self._lock:
            self._prune_if_needed(now, float(window_seconds))

            s_dq = self._buckets.setdefault(sess_key, deque())
            while s_dq and s_dq[0] <= cutoff:
                s_dq.popleft()

            ip_dq = self._buckets.setdefault(ip_key, deque())
            while ip_dq and ip_dq[0] <= cutoff:
                ip_dq.popleft()

            if len(s_dq) >= session_limit:
                retry_after = max(1, int(window_seconds - (now - s_dq[0])) + 1)
                log_event(
                    correlation_id=cid,
                    operation=f"security.rate_limited.{tier}",
                    status="rate_limited",
                    duration_ms=0.0,
                    error_code="RATE_LIMITED",
                )
                raise AppError(
                    429,
                    "RATE_LIMITED",
                    "Too many requests for this session. Wait a few seconds and try again.",
                    retryable=True,
                    retry_after_seconds=retry_after,
                    correlation_id=cid,
                )

            if len(ip_dq) >= ip_limit:
                retry_after = max(1, int(window_seconds - (now - ip_dq[0])) + 1)
                log_event(
                    correlation_id=cid,
                    operation=f"security.rate_limited.{tier}",
                    status="rate_limited",
                    duration_ms=0.0,
                    error_code="RATE_LIMITED",
                )
                raise AppError(
                    429,
                    "RATE_LIMITED",
                    "Too many requests from this network. Wait a few seconds and try again.",
                    retryable=True,
                    retry_after_seconds=retry_after,
                    correlation_id=cid,
                )

            s_dq.append(now)
            ip_dq.append(now)


RATE_LIMITER = SlidingWindowRateLimiter()


def enforce_rate_limit(
    *,
    tier: str,
    session_id: str,
    request: Request,
    config: SecurityConfig,
    cid: str,
) -> None:
    if not config.rate_limit_enabled:
        return
    if tier == "ocr":
        s_lim, ip_lim = config.ocr_session_per_window, config.ocr_ip_per_window
    elif tier == "ai":
        s_lim, ip_lim = config.ai_session_per_window, config.ai_ip_per_window
    else:
        s_lim, ip_lim = config.crud_session_per_window, config.crud_ip_per_window

    RATE_LIMITER.check_and_record(
        tier=tier,
        session_id=session_id,
        client_ip=get_client_ip(request, config),
        session_limit=s_lim,
        ip_limit=ip_lim,
        window_seconds=config.rate_window_seconds,
        cid=cid,
    )


# ---------------------------------------------------------------------------
# Async Concurrency Limiter for Expensive AI & OCR Jobs
# ---------------------------------------------------------------------------
class ExpensiveJobGate:
    """Caps simultaneous expensive upstream jobs globally and per session."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._active_global: Dict[str, int] = {"ai": 0, "ocr": 0}
        self._active_session: Dict[Tuple[str, str], int] = {}

    def clear(self) -> None:
        with self._lock:
            self._active_global = {"ai": 0, "ocr": 0}
            self._active_session.clear()

    @asynccontextmanager
    async def acquire(
        self,
        *,
        kind: str,
        session_id: str,
        config: SecurityConfig,
        cid: str,
    ) -> AsyncIterator[None]:
        if kind == "ocr":
            max_global = config.max_concurrent_ocr_global
            max_session = config.max_concurrent_ocr_session
        else:
            kind = "ai"
            max_global = config.max_concurrent_ai_global
            max_session = config.max_concurrent_ai_session

        sess_key = (kind, session_id)
        acquired = False
        with self._lock:
            g_cnt = self._active_global.get(kind, 0)
            s_cnt = self._active_session.get(sess_key, 0)
            if g_cnt < max_global and s_cnt < max_session:
                self._active_global[kind] = g_cnt + 1
                self._active_session[sess_key] = s_cnt + 1
                acquired = True

        if not acquired:
            log_event(
                correlation_id=cid,
                operation=f"security.concurrency_limited.{kind}",
                status="rate_limited",
                duration_ms=0.0,
                error_code="RATE_LIMITED",
            )
            raise AppError(
                429,
                "RATE_LIMITED",
                "Another AI request is already running. Wait a few seconds and retry.",
                retryable=True,
                retry_after_seconds=3,
                correlation_id=cid,
            )

        try:
            yield
        finally:
            with self._lock:
                self._active_global[kind] = max(0, self._active_global.get(kind, 1) - 1)
                rem = self._active_session.get(sess_key, 1) - 1
                if rem <= 0:
                    self._active_session.pop(sess_key, None)
                else:
                    self._active_session[sess_key] = rem


JOB_GATE = ExpensiveJobGate()


# ---------------------------------------------------------------------------
# Bounded Streaming Upload Reader (Protects Against Chunked Memory Floods)
# ---------------------------------------------------------------------------
async def read_upload_bounded(
    upload: UploadFile,
    *,
    max_bytes: int,
    too_large_code: str,
    cid: str,
) -> bytes:
    chunks: List[bytes] = []
    total = 0
    chunk_size = 64 * 1024
    try:
        while True:
            chunk = await upload.read(chunk_size)
            if not chunk:
                break
            total += len(chunk)
            if total > max_bytes:
                log_event(
                    correlation_id=cid,
                    operation="security.upload_too_large",
                    status="rejected",
                    duration_ms=0.0,
                    error_code=too_large_code,
                )
                raise AppError(
                    413,
                    too_large_code,
                    "Uploaded file exceeds the maximum allowed size.",
                    retryable=False,
                    correlation_id=cid,
                )
            chunks.append(chunk)
    finally:
        try:
            await upload.close()
        except Exception:
            pass
    return b"".join(chunks)
