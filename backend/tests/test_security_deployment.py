"""Isolated Phase 8 security, anonymous session isolation, rate-limiting, CSRF,
single-URL production serving, health/readiness, and deployment hygiene tests.

Strictly uses temporary SQLite databases and mocked Sarvam SDK clients:
- Never touches backend/hisab.db
- Never makes live chargeable Sarvam API calls
"""

from __future__ import annotations

import asyncio
import base64
import os
import struct
import sys
import tempfile
import time
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch

os.environ["HISAB_SKIP_INIT_ON_IMPORT"] = "1"

REPO_ROOT = Path(__file__).resolve().parents[2]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from fastapi.testclient import TestClient  # noqa: E402

from backend import financial_qa, main, run_prod, sarvam_service, security  # noqa: E402


def _make_wav_b64() -> str:
    num_samples = 800
    data_size = num_samples * 2
    hdr = struct.pack(
        "<4sI4s4sIHHIIHH4sI",
        b"RIFF",
        36 + data_size,
        b"WAVE",
        b"fmt ",
        16,
        1,
        1,
        16000,
        32000,
        2,
        16,
        b"data",
        data_size,
    )
    return base64.b64encode(hdr + b"\x00\x01" * num_samples).decode("ascii")


class TestPhase8SecurityAndDeployment(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.tmp_db = Path(self._tmp.name) / "nested_vol" / "phase8_sec.db"
        self._orig_db = main.DB_PATH
        main.DB_PATH = self.tmp_db
        # Verify parent directory auto-creation works for persistent volumes (e.g., /data/hisab.db)
        main.init_db(self.tmp_db, seed_demo=False)
        sarvam_service.IDEMPOTENCY_GUARD.clear()
        financial_qa.VOICE_COACH_CACHE.clear()
        sarvam_service.reset_async_sarvam_client()
        security.RATE_LIMITER.clear()
        security.JOB_GATE.clear()
        security.SECRET_STORE.clear_cache()
        security.SESSION_CLEANER.reset()

    def tearDown(self) -> None:
        sarvam_service.IDEMPOTENCY_GUARD.clear()
        financial_qa.VOICE_COACH_CACHE.clear()
        sarvam_service.reset_async_sarvam_client()
        security.RATE_LIMITER.clear()
        security.JOB_GATE.clear()
        security.SECRET_STORE.clear_cache()
        security.SESSION_CLEANER.reset()
        main.DB_PATH = self._orig_db
        self._tmp.cleanup()

    # ------------------------------------------------------------------
    # 1, 2, 3. Anonymous cookie isolation, reset scope & IDOR prevention
    # ------------------------------------------------------------------
    def test_two_browser_sessions_isolated_idor_blocked_and_reset_scoped(self) -> None:
        # Insert real user data in 'default' — must NEVER be reachable in production
        default_row = main.insert_expense(
            9999.0, "Health", "Private Clinic", "2026-12-28", "Personal", "manual", "en-IN", session_id="default"
        )

        prod_env = {
            "HISAB_ENV": "production",
            "HISAB_SESSION_SECRET": "test-prod-secret-key-32-chars-minimum!",
            "HISAB_COOKIE_SECURE": "0",  # HTTP TestClient needs non-secure cookie jar transport
            "HISAB_ALLOW_PERSONAL_MODE": "0",
        }
        with patch.dict(os.environ, prod_env, clear=False):
            browser_a = TestClient(main.app)
            browser_b = TestClient(main.app)

            # Even if browser_a sends X-Hisab-Mode: personal or spoofed X-Hisab-Session in prod,
            # it MUST receive an isolated server-signed demo session (NEVER 'default'!)
            da0 = browser_a.get(
                "/api/dashboard",
                headers={"X-Hisab-Mode": "personal", "X-Hisab-Session": "default"},
            )
            self.assertEqual(da0.status_code, 200)
            self.assertTrue(da0.json()["is_demo_session"])
            self.assertEqual(da0.json()["total_spent"], 3000.0)
            self.assertIn(security.SESSION_COOKIE_NAME, browser_a.cookies)
            set_cookie_hdr = da0.headers.get("set-cookie", "").lower()
            self.assertIn("httponly", set_cookie_hdr)
            self.assertIn("samesite=lax", set_cookie_hdr)

            db0 = browser_b.get("/api/dashboard")
            self.assertEqual(db0.status_code, 200)
            self.assertIn(security.SESSION_COOKIE_NAME, browser_b.cookies)
            self.assertNotEqual(
                browser_a.cookies.get(security.SESSION_COOKIE_NAME),
                browser_b.cookies.get(security.SESSION_COOKIE_NAME),
            )

            # Browser A adds an expense
            ca = browser_a.post(
                "/api/expenses",
                json={
                    "amount": 450.0,
                    "category": "Food & Dining",
                    "merchant": "Session A Secret Cafe",
                    "date": "2026-12-28",
                },
            )
            self.assertEqual(ca.status_code, 200)
            exp_a_id = ca.json()["expense"]["id"]

            # Browser B adds a different expense & budget
            cb_budget = browser_b.post("/api/budget", json={"monthly_budget": 42000.0})
            self.assertEqual(cb_budget.status_code, 200)
            cb = browser_b.post(
                "/api/expenses",
                json={
                    "amount": 880.0,
                    "category": "Shopping",
                    "merchant": "Session B Books",
                    "date": "2026-12-28",
                },
            )
            self.assertEqual(cb.status_code, 200)
            exp_b_id = cb.json()["expense"]["id"]

            # Browser B CANNOT see Browser A's expense in dashboard or /api/expenses
            b_merchants = [
                x["merchant"]
                for x in browser_b.get("/api/expenses?scope=all&limit=50").json()["items"]
            ]
            self.assertIn("Session B Books", b_merchants)
            self.assertNotIn("Session A Secret Cafe", b_merchants)
            self.assertNotIn("Private Clinic", b_merchants)

            # Browser B CANNOT edit, delete, or fetch receipt for Browser A's or default's expense IDs
            for victim_id in (exp_a_id, default_row["id"]):
                self.assertEqual(
                    browser_b.patch(f"/api/expenses/{victim_id}", json={"amount": 1.0}).status_code,
                    404,
                )
                self.assertEqual(
                    browser_b.delete(f"/api/expenses/{victim_id}").status_code,
                    404,
                )
                self.assertEqual(
                    browser_b.get(f"/api/expenses/{victim_id}/receipt").status_code,
                    404,
                )

            # Browser A resetting its demo session resets ONLY Browser A
            ra = browser_a.post("/api/demo/reset")
            self.assertEqual(ra.status_code, 200)
            self.assertEqual(ra.json()["dashboard"]["total_spent"], 3000.0)

            # Browser B's budget (₹42,000) and custom expense (exp_b_id) remain untouched!
            db_after = browser_b.get("/api/dashboard").json()
            self.assertEqual(db_after["monthly_budget"], 42000.0)
            self.assertEqual(db_after["total_spent"], 3880.0)
            self.assertTrue(
                any(x["id"] == exp_b_id for x in db_after["recent_transactions"])
            )

            # 'default' personal ledger untouched!
            def_dash = main.build_dashboard(session_id="default")
            self.assertEqual(def_dash["all_time_transaction_count"], 1)
            self.assertEqual(def_dash["total_spent"], 9999.0)

    # ------------------------------------------------------------------
    # 4. Tampered cookie rejection & HTTPS Secure cookie flag
    # ------------------------------------------------------------------
    def test_tampered_cookie_rejected_on_mutation_and_rotated_on_get(self) -> None:
        prod_env = {
            "HISAB_ENV": "production",
            "HISAB_SESSION_SECRET": "test-prod-secret-key-32-chars-minimum!",
            "HISAB_TRUST_PROXY": "1",
        }
        with patch.dict(os.environ, prod_env, clear=False):
            # Verify Secure cookie flag + HSTS on proxied HTTPS request
            https_client = TestClient(main.app)
            r_https = https_client.get(
                "/api/dashboard",
                headers={"X-Forwarded-Proto": "https"},
            )
            self.assertEqual(r_https.status_code, 200)
            sc = r_https.headers.get("set-cookie", "").lower()
            self.assertIn("secure", sc)
            self.assertIn("httponly", sc)
            self.assertIn("strict-transport-security", r_https.headers)

            # Forged/tampered cookie on mutating POST -> 401 SESSION_INVALID
            attacker = TestClient(main.app)
            attacker.cookies.set(
                security.SESSION_COOKIE_NAME,
                "demo_victim1234567890.9999999999.forgedsignature",
            )
            r_mut = attacker.post(
                "/api/expenses",
                json={"amount": 100, "category": "Other", "merchant": "Hack", "date": "2026-12-28"},
            )
            self.assertEqual(r_mut.status_code, 401)
            self.assertEqual(r_mut.json()["error"]["code"], "SESSION_INVALID")

            # Forged cookie on GET recovers cleanly by issuing a brand-new session (never victim's)
            r_get = attacker.get("/api/dashboard")
            self.assertEqual(r_get.status_code, 200)
            new_tok = r_get.headers.get("set-cookie", "")
            self.assertIn(security.SESSION_COOKIE_NAME, new_tok)
            self.assertNotIn("demo_victim1234567890", new_tok)

    # ------------------------------------------------------------------
    # 5. Session expiration and cleanup preserves active & default data
    # ------------------------------------------------------------------
    def test_expired_demo_session_cleanup_preserves_active_and_default(self) -> None:
        now = int(time.time())
        main.insert_expense(
            555.0, "Health", "Default Keep", "2026-12-28", "", "manual", "en-IN", session_id="default"
        )
        with main.get_conn() as conn:
            key = security.SECRET_STORE.get_key(conn, self.tmp_db, is_production=True)
            expired_id, _ = security.create_new_demo_session(
                conn, key=key, ttl_seconds=60, now_ts=now - 3600
            )
            active_id, _ = security.create_new_demo_session(
                conn, key=key, ttl_seconds=3600, now_ts=now
            )
            conn.execute(
                "INSERT INTO expenses (amount, category, merchant, date, notes, source, language, session_id) "
                "VALUES (100, 'Other', 'Old Demo', '2026-12-28', '', 'manual', 'en-IN', ?)",
                (expired_id,),
            )
            conn.execute(
                "INSERT INTO expenses (amount, category, merchant, date, notes, source, language, session_id) "
                "VALUES (200, 'Other', 'Active Demo', '2026-12-28', '', 'manual', 'en-IN', ?)",
                (active_id,),
            )

        with main.get_conn() as conn:
            purged = security.cleanup_expired_sessions(conn, now_ts=now)
            self.assertEqual(purged, 1)
            self.assertEqual(
                conn.execute("SELECT COUNT(*) FROM expenses WHERE session_id = ?", (expired_id,)).fetchone()[0],
                0,
            )
            self.assertEqual(
                conn.execute("SELECT COUNT(*) FROM expenses WHERE session_id = ?", (active_id,)).fetchone()[0],
                1,
            )
            self.assertEqual(
                conn.execute("SELECT COUNT(*) FROM expenses WHERE session_id = 'default'").fetchone()[0],
                1,
            )

    # ------------------------------------------------------------------
    # 6. CSRF / Origin validation & strict CORS
    # ------------------------------------------------------------------
    def test_csrf_origin_and_cors_enforcement(self) -> None:
        prod_env = {
            "HISAB_ENV": "production",
            "HISAB_COOKIE_SECURE": "0",
        }
        with patch.dict(os.environ, prod_env, clear=False):
            client = TestClient(main.app)
            self.assertEqual(client.get("/api/dashboard").status_code, 200)

            # Disallowed cross-origin preflight rejected (never wildcard '*')
            opt = client.options(
                "/api/expenses",
                headers={"Origin": "https://evil.example"},
            )
            self.assertEqual(opt.status_code, 403)
            self.assertNotIn("access-control-allow-origin", opt.headers)

            # Cross-origin mutating POST blocked with 403 FORBIDDEN_ORIGIN
            bad_origin = client.post(
                "/api/expenses",
                json={"amount": 100, "category": "Other", "merchant": "CSRF", "date": "2026-12-28"},
                headers={"Origin": "https://evil.example"},
            )
            self.assertEqual(bad_origin.status_code, 403)
            self.assertEqual(bad_origin.json()["error"]["code"], "FORBIDDEN_ORIGIN")

            # Sec-Fetch-Site: cross-site blocked
            bad_sfs = client.post(
                "/api/expenses",
                json={"amount": 100, "category": "Other", "merchant": "CSRF", "date": "2026-12-28"},
                headers={"Sec-Fetch-Site": "cross-site"},
            )
            self.assertEqual(bad_sfs.status_code, 403)

            # Same-origin mutating POST passes cleanly
            same_origin = client.post(
                "/api/expenses",
                json={"amount": 100, "category": "Other", "merchant": "Legit", "date": "2026-12-28"},
                headers={"Origin": "http://testserver", "Sec-Fetch-Site": "same-origin"},
            )
            self.assertEqual(same_origin.status_code, 200)

    # ------------------------------------------------------------------
    # 7. Rate limiting, concurrency gate & body size protection
    # ------------------------------------------------------------------
    def test_rate_limit_concurrency_gate_and_payload_size_cap(self) -> None:
        fake_client = MagicMock()
        fake_client.text_to_speech.convert = AsyncMock(
            return_value=SimpleNamespace(audios=[_make_wav_b64()])
        )
        env = {
            "HISAB_RATE_AI_SESSION_PER_MIN": "2",
            "HISAB_RATE_AI_IP_PER_MIN": "10",
            "HISAB_MAX_JSON_BYTES": "4096",
            "HISAB_COOKIE_SECURE": "0",
        }
        with (
            patch.dict(os.environ, env, clear=False),
            patch.object(sarvam_service, "get_async_sarvam_client", return_value=fake_client),
        ):
            client = TestClient(main.app)
            r1 = client.post("/api/tts-retry", json={"text": "Hello", "language": "en-IN"})
            r2 = client.post("/api/tts-retry", json={"text": "World", "language": "en-IN"})
            r3 = client.post("/api/tts-retry", json={"text": "Blocked", "language": "en-IN"})
            self.assertEqual(r1.status_code, 200)
            self.assertEqual(r2.status_code, 200)
            self.assertEqual(r3.status_code, 429)
            self.assertEqual(r3.json()["error"]["code"], "RATE_LIMITED")
            self.assertIn("retry-after", r3.headers)

            # Oversized JSON body rejected with 413 PAYLOAD_TOO_LARGE
            huge = client.post(
                "/api/voice-ask-text",
                content=("x" * 5000).encode("utf-8"),
                headers={"Content-Type": "application/json"},
            )
            self.assertEqual(huge.status_code, 413)
            self.assertEqual(huge.json()["error"]["code"], "PAYLOAD_TOO_LARGE")

        # Direct concurrency gate verification: 2nd simultaneous OCR slot rejected immediately
        cfg = security.load_security_config()

        async def _verify_gate() -> None:
            async with security.JOB_GATE.acquire(
                kind="ocr", session_id="demo_gate_test01", config=cfg, cid="hv_g1"
            ):
                with self.assertRaises(sarvam_service.AppError) as ctx:
                    async with security.JOB_GATE.acquire(
                        kind="ocr", session_id="demo_gate_test01", config=cfg, cid="hv_g2"
                    ):
                        pass
                self.assertEqual(ctx.exception.status_code, 429)
                self.assertEqual(ctx.exception.code, "RATE_LIMITED")

        asyncio.run(_verify_gate())

    # ------------------------------------------------------------------
    # 8. Single-URL SPA serving, cache headers, /api 404 & traversal guard
    # ------------------------------------------------------------------
    def test_single_url_production_serving_and_cache_headers(self) -> None:
        fake_dist = Path(self._tmp.name) / "dist"
        (fake_dist / "assets").mkdir(parents=True)
        (fake_dist / "demo").mkdir(parents=True)
        (fake_dist / "index.html").write_text(
            "<!doctype html><html><body><div id='root'>HisabVoice</div></body></html>",
            encoding="utf-8",
        )
        (fake_dist / "assets" / "index-hash123.js").write_text(
            "console.log('ok');", encoding="utf-8"
        )
        (fake_dist / "demo" / "sample.wav").write_bytes(b"RIFF\x00\x00\x00\x00WAVE")

        with patch.dict(
            os.environ,
            {
                "HISAB_ENV": "production",
                "HISAB_STATIC_DIR": str(fake_dist),
                "HISAB_COOKIE_SECURE": "0",
            },
            clear=False,
        ):
            client = TestClient(main.app)

            # Root SPA HTML
            r_root = client.get("/")
            self.assertEqual(r_root.status_code, 200)
            self.assertIn("text/html", r_root.headers["content-type"])
            self.assertEqual(r_root.headers["cache-control"], "no-cache, must-revalidate")
            self.assertIn("script-src 'self'", r_root.headers["content-security-policy"])
            self.assertNotIn("script-src 'self' 'unsafe-inline'", r_root.headers["content-security-policy"])
            self.assertEqual(r_root.headers["x-content-type-options"], "nosniff")
            self.assertEqual(r_root.headers["x-frame-options"], "DENY")
            self.assertIn("microphone=(self)", r_root.headers["permissions-policy"])

            # Direct browser refresh on nested SPA route serves index.html
            r_spa = client.get("/insights/monthly")
            self.assertEqual(r_spa.status_code, 200)
            self.assertIn("HisabVoice", r_spa.text)

            # Hashed assets get long immutable cache
            r_asset = client.get("/assets/index-hash123.js")
            self.assertEqual(r_asset.status_code, 200)
            self.assertIn("immutable", r_asset.headers["cache-control"])
            self.assertIn("max-age=31536000", r_asset.headers["cache-control"])

            # Missing static asset returns 404 (not index.html)
            self.assertEqual(client.get("/assets/does-not-exist.js").status_code, 404)

            # Unknown /api/* route NEVER shadowed by SPA fallback -> returns JSON 404
            r_api_404 = client.get("/api/does-not-exist")
            self.assertEqual(r_api_404.status_code, 404)
            self.assertEqual(r_api_404.json()["error"]["code"], "NOT_FOUND")
            self.assertEqual(r_api_404.headers["cache-control"], "no-store, private")

            # Private API responses stay out of shared caches
            r_dash = client.get("/api/dashboard")
            self.assertEqual(r_dash.status_code, 200)
            self.assertEqual(r_dash.headers["cache-control"], "no-store, private")
            self.assertIn("cookie", r_dash.headers.get("vary", "").lower())

            # Path traversal cannot escape static root
            r_trav = client.get("/../.env")
            self.assertNotIn("SARVAM_API_KEY", r_trav.text)

    # ------------------------------------------------------------------
    # 9. Health & Readiness probes (zero paid calls, privacy-safe)
    # ------------------------------------------------------------------
    def test_health_and_readiness_privacy_safe_and_no_paid_calls(self) -> None:
        fake_dist = Path(self._tmp.name) / "dist_ready"
        fake_dist.mkdir()
        (fake_dist / "index.html").write_text("<html></html>", encoding="utf-8")

        client = TestClient(main.app)

        # Missing key -> /api/health degraded (200), /api/ready not ready (503)
        with patch.dict(
            os.environ,
            {"SARVAM_API_KEY": "", "HISAB_ENV": "production", "HISAB_STATIC_DIR": str(fake_dist)},
            clear=False,
        ):
            rh = client.get("/api/health")
            self.assertEqual(rh.status_code, 200)
            hb = rh.json()
            self.assertEqual(hb["status"], "degraded")
            self.assertTrue(hb["checks"]["database"]["ok"])
            self.assertNotIn("transactions", hb["checks"]["database"])

            rr = client.get("/api/ready")
            self.assertEqual(rr.status_code, 503)
            self.assertFalse(rr.json()["ready"])

        # Configured key + DB + built dist -> /api/ready 200 ready=True (zero secret echoed)
        fake_secret = "sk_test_never_leak_99887766"
        with patch.dict(
            os.environ,
            {
                "SARVAM_API_KEY": fake_secret,
                "HISAB_ENV": "production",
                "HISAB_STATIC_DIR": str(fake_dist),
            },
            clear=False,
        ):
            rr2 = client.get("/api/ready")
            self.assertEqual(rr2.status_code, 200)
            self.assertTrue(rr2.json()["ready"])
            self.assertNotIn(fake_secret, rr2.text)

    # ------------------------------------------------------------------
    # 10. Deployment manifests & compiled frontend bundle secret hygiene
    # ------------------------------------------------------------------
    def test_deployment_artifacts_exist_and_frontend_bundle_has_no_secrets(self) -> None:
        for rel in (
            "backend/requirements.txt",
            "backend/run_prod.py",
            ".env.example",
            "Dockerfile",
            ".dockerignore",
            ".gitignore",
        ):
            p = REPO_ROOT / rel
            self.assertTrue(p.is_file(), f"Missing deployment artifact: {rel}")

        env_example = (REPO_ROOT / ".env.example").read_text(encoding="utf-8")
        self.assertIn("SARVAM_API_KEY=your_sarvam_api_key_here", env_example)

        # If a local .env has a real SARVAM_API_KEY, confirm it NEVER appears in frontend/dist or .env.example
        env_file = REPO_ROOT / ".env"
        real_key = ""
        if env_file.is_file():
            for line in env_file.read_text(encoding="utf-8").splitlines():
                if line.strip().startswith("SARVAM_API_KEY="):
                    real_key = line.split("=", 1)[1].strip().strip('"').strip("'")
                    break

        if real_key and len(real_key) >= 8:
            self.assertNotIn(real_key, env_example)

        dist_dir = REPO_ROOT / "frontend" / "dist"
        if dist_dir.is_dir():
            for f in dist_dir.rglob("*"):
                if f.is_file() and f.suffix in {".js", ".css", ".html", ".json"}:
                    text = f.read_text(encoding="utf-8", errors="ignore")
                    if real_key and len(real_key) >= 8:
                        self.assertNotIn(real_key, text, f"Secret leaked in {f.name}")
                    self.assertNotIn("SARVAM_API_KEY", text, f"API key env name leaked in {f.name}")
                    self.assertNotIn("HISAB_SESSION_SECRET", text, f"Session secret name leaked in {f.name}")

    # ------------------------------------------------------------------
    # 11. Trusted-proxy IP extraction resists X-Forwarded-For spoofing
    # ------------------------------------------------------------------
    def test_trusted_proxy_resists_xff_spoofing_and_avoids_wildcard_default(self) -> None:
        # run_prod must never default forwarded_allow_ips to wildcard "*"
        with patch.dict(os.environ, {"HISAB_FORWARDED_ALLOW_IPS": ""}, clear=False):
            default_allow = run_prod.resolve_forwarded_allow_ips(True)
            self.assertNotEqual(default_allow, "*")
            self.assertIn("10.0.0.0/8", default_allow)
            self.assertEqual(run_prod.resolve_forwarded_allow_ips(False), "127.0.0.1")

        # Unit-verify get_client_ip & is_https_request against spoofed leftmost XFF / XFP
        with patch.dict(
            os.environ,
            {
                "HISAB_ENV": "production",
                "HISAB_TRUST_PROXY": "1",
                "HISAB_FORWARDED_ALLOW_IPS": "",
            },
            clear=False,
        ):
            cfg = security.load_security_config()
            # Trusted internal proxy (10.0.1.5) forwarding attacker-spoofed leftmost IP + real IP
            req_trusted = SimpleNamespace(
                client=SimpleNamespace(host="10.0.1.5"),
                url=SimpleNamespace(scheme="http", netloc="hisabvoice.example"),
                headers={
                    "x-forwarded-for": "198.51.100.77, 203.0.113.42",
                    "x-forwarded-proto": "https, http",
                },
            )
            # Must pick rightmost real client IP (203.0.113.42), NOT spoofed leftmost (198.51.100.77)
            self.assertEqual(security.get_client_ip(req_trusted, cfg), "203.0.113.42")
            # Must pick rightmost proxy proto (http), NOT client-injected leftmost (https)
            self.assertFalse(security.is_https_request(req_trusted, cfg))

            # Direct untrusted public peer trying to spoof XFF=127.0.0.1 & XFP=https -> ignored!
            req_untrusted = SimpleNamespace(
                client=SimpleNamespace(host="203.0.113.99"),
                url=SimpleNamespace(scheme="http", netloc="hisabvoice.example"),
                headers={
                    "x-forwarded-for": "127.0.0.1",
                    "x-forwarded-proto": "https",
                },
            )
            self.assertEqual(security.get_client_ip(req_untrusted, cfg), "203.0.113.99")
            self.assertFalse(security.is_https_request(req_untrusted, cfg))

        # Integration test: rotating leftmost spoofed XFF CANNOT bypass per-IP rate limit!
        fake_client = MagicMock()
        fake_client.text_to_speech.convert = AsyncMock(
            return_value=SimpleNamespace(audios=[_make_wav_b64()])
        )
        env = {
            "HISAB_ENV": "production",
            "HISAB_TRUST_PROXY": "1",
            "HISAB_COOKIE_SECURE": "0",
            "HISAB_RATE_AI_SESSION_PER_MIN": "50",
            "HISAB_RATE_AI_IP_PER_MIN": "2",
        }
        with (
            patch.dict(os.environ, env, clear=False),
            patch.object(sarvam_service, "get_async_sarvam_client", return_value=fake_client),
        ):
            c1 = TestClient(main.app)
            c2 = TestClient(main.app)
            c3 = TestClient(main.app)
            # Three different sessions rotating spoofed leftmost XFF, same real rightmost client IP
            r1 = c1.post(
                "/api/tts-retry",
                json={"text": "One", "language": "en-IN"},
                headers={"X-Forwarded-For": "198.51.100.1, 203.0.113.55"},
            )
            r2 = c2.post(
                "/api/tts-retry",
                json={"text": "Two", "language": "en-IN"},
                headers={"X-Forwarded-For": "198.51.100.2, 203.0.113.55"},
            )
            r3 = c3.post(
                "/api/tts-retry",
                json={"text": "Three", "language": "en-IN"},
                headers={"X-Forwarded-For": "198.51.100.3, 203.0.113.55"},
            )
            self.assertEqual(r1.status_code, 200)
            self.assertEqual(r2.status_code, 200)
            self.assertEqual(r3.status_code, 429)
            self.assertEqual(r3.json()["error"]["code"], "RATE_LIMITED")


if __name__ == "__main__":
    unittest.main()
