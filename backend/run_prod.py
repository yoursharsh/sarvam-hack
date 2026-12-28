"""Single-worker production runner for HisabVoice.

SQLite write concurrency plus in-memory rate-limiting, concurrency gates,
idempotency guards, and voice-coach caching are designed for a single async
uvicorn worker (`workers=1`) per container instance.
"""

from __future__ import annotations

import os
import sys
from pathlib import Path

import uvicorn

ROOT_DIR = Path(__file__).resolve().parent.parent
BACKEND_DIR = Path(__file__).resolve().parent
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from backend.security import DEFAULT_TRUSTED_PROXY_IPS  # noqa: E402


def resolve_forwarded_allow_ips(trust_proxy: bool) -> str:
    """Resolve trusted proxy IPs/CIDRs for uvicorn ProxyHeadersMiddleware.

    Never defaults to wildcard `*`; restricts proxy header trust to loopback and
    private reverse-proxy CIDRs unless explicitly overridden via HISAB_FORWARDED_ALLOW_IPS.
    """
    if not trust_proxy:
        return "127.0.0.1"
    explicit = (os.getenv("HISAB_FORWARDED_ALLOW_IPS") or "").strip()
    return explicit if explicit else DEFAULT_TRUSTED_PROXY_IPS


def main() -> None:
    host = os.getenv("HOST", "0.0.0.0").strip() or "0.0.0.0"
    try:
        port = int(os.getenv("PORT", "8000").strip())
    except ValueError:
        port = 8000

    trust_proxy = os.getenv("HISAB_TRUST_PROXY", "1").strip().lower() in {
        "1",
        "true",
        "yes",
        "on",
    }

    uvicorn.run(
        "backend.main:app",
        host=host,
        port=port,
        workers=1,
        proxy_headers=trust_proxy,
        forwarded_allow_ips=resolve_forwarded_allow_ips(trust_proxy),
        timeout_keep_alive=65,
        access_log=False,
    )


if __name__ == "__main__":
    main()
