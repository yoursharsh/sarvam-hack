"""Phase 6 Intelligent Receipt Review & Document AI Depth tests.

Strictly isolated temporary SQLite databases & mocked async Sarvam SDK clients:
- Never touches backend/hisab.db
- Never makes chargeable live Sarvam API calls

Covers all 15 required scenarios:
1. Valid image (PNG/JPEG/WebP)
2. Valid multi-item receipt
3. Valid PDF
4. Malformed PDF (+ encrypted PDF + >20-page PDF)
5. Empty file
6. Incorrect MIME type (+ spoofed PDF/image MIME)
7. Quantity greater than one (+ line-item math mismatch)
8. Discounted receipt (positive & negative printed discounts)
9. Tax-inclusive receipt (never double-adds GST)
10. Missing total (never invents or auto-saves)
11. Conflicting totals (keeps printed total, flags mismatch)
12. Previous-month receipt (saves to history without affecting active month spend)
13. Partial Document AI result (explicitly flagged, not treated as complete)
14. Duplicate confirmation (double-click idempotency, fingerprint/txn duplicate warning & override, session scoping)
15. More than five items (8 items persisted & returned, long-receipt footer preservation, safe ZIP, independent doc lang)
"""

from __future__ import annotations

import io
import json
import os
import struct
import sys
import tempfile
import unittest
import zipfile
import zlib
from datetime import date
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch

os.environ["HISAB_SKIP_INIT_ON_IMPORT"] = "1"

REPO_ROOT = Path(__file__).resolve().parents[2]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from fastapi.testclient import TestClient  # noqa: E402

from backend import main, receipt_engine, sarvam_service, security  # noqa: E402


def make_valid_png_bytes(width: int = 2, height: int = 2, seed: bytes = b"") -> bytes:
    """Create a genuine minimal valid PNG image (proper signature + IHDR + IDAT + IEND)."""
    def _chunk(ctype: bytes, data: bytes) -> bytes:
        crc = zlib.crc32(ctype + data) & 0xFFFFFFFF
        return struct.pack(">I", len(data)) + ctype + data + struct.pack(">I", crc)

    sig = b"\x89PNG\r\n\x1a\n"
    ihdr = _chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0))
    raw_scanlines = b"".join(b"\x00" + (b"\xff\xfa\xf0" * width) for _ in range(height))
    idat = _chunk(b"IDAT", zlib.compress(raw_scanlines))
    extra = _chunk(b"tEXt", b"Note\x00" + seed) if seed else b""
    iend = _chunk(b"IEND", b"")
    return sig + ihdr + idat + extra + iend


def make_valid_jpeg_bytes() -> bytes:
    return b"\xff\xd8\xff\xe0\x00\x10JFIF\x00\x01\x01\x00\x00\x01\x00\x01\x00\x00\xff\xc0\x00\x0b\x08\x00\x01\x00\x01\x01\x01\x11\x00\xff\xd9"


def make_valid_pdf_bytes(pages: int = 1, encrypted: bool = False) -> bytes:
    page_objs = []
    kids = []
    for i in range(pages):
        obj_num = 3 + i
        kids.append(f"{obj_num} 0 R")
        page_objs.append(
            f"{obj_num} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 400] >>\nendobj\n"
        )
    encrypt_entry = " /Encrypt 99 0 R" if encrypted else ""
    body = (
        "%PDF-1.4\n"
        "1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n"
        f"2 0 obj\n<< /Type /Pages /Kids [{' '.join(kids)}] /Count {pages} >>\nendobj\n"
        + "".join(page_objs)
        + "xref\n0 3\n0000000000 65535 f \n"
        + f"trailer\n<< /Root 1 0 R{encrypt_entry} >>\n"
        + "startxref\n120\n%%EOF\n"
    )
    return body.encode("ascii")


def make_zip_bytes(files: dict[str, bytes | str]) -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for name, content in files.items():
            raw = content.encode("utf-8") if isinstance(content, str) else content
            zf.writestr(name, raw)
    return buf.getvalue()


def make_chat_response(payload: dict) -> SimpleNamespace:
    return SimpleNamespace(
        choices=[
            SimpleNamespace(
                message=SimpleNamespace(content=json.dumps(payload, ensure_ascii=False))
            )
        ]
    )


def build_mock_receipt_env(
    extracted_payload: dict,
    *,
    doc_status: str = "completed",
    markdown_text: str = "DAKSHIN SPICE KITCHEN\nGRAND TOTAL Rs. 588.00",
    zip_files: dict[str, bytes | str] | None = None,
):
    fake_client = MagicMock()
    fake_client.doc_ai.parse = AsyncMock(return_value=SimpleNamespace(job_id="job_p6_001"))
    fake_client.doc_ai.get_status = AsyncMock(
        return_value=SimpleNamespace(
            status=doc_status,
            usage=SimpleNamespace(pages_processed=1),
            documents=None,
        )
    )
    fake_client.doc_ai.get_download_url = AsyncMock(
        return_value=SimpleNamespace(url="https://example.invalid/p6_result.zip")
    )
    fake_client.chat.completions_v2 = AsyncMock(
        return_value=make_chat_response(extracted_payload)
    )

    zbytes = make_zip_bytes(zip_files or {"page_1.md": markdown_text})
    fake_http = AsyncMock()
    fake_http.__aenter__.return_value = fake_http
    fake_http.get = AsyncMock(
        return_value=SimpleNamespace(content=zbytes, raise_for_status=lambda: None)
    )
    return fake_client, fake_http


class TestPhase6ReceiptReview(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.tmp_db = Path(self._tmp.name) / "phase6_receipts.db"
        self._orig_db = main.DB_PATH
        main.DB_PATH = self.tmp_db
        main.init_db(self.tmp_db, seed_demo=False)
        sarvam_service.IDEMPOTENCY_GUARD.clear()
        sarvam_service.reset_async_sarvam_client()
        security.RATE_LIMITER.clear()
        security.JOB_GATE.clear()
        security.SECRET_STORE.clear_cache()
        self.client = TestClient(main.app, headers={"X-Hisab-Mode": "personal"})
        self.ref_date = date(2026, 12, 28)

    def tearDown(self) -> None:
        sarvam_service.IDEMPOTENCY_GUARD.clear()
        sarvam_service.reset_async_sarvam_client()
        security.RATE_LIMITER.clear()
        security.JOB_GATE.clear()
        security.SECRET_STORE.clear_cache()
        main.DB_PATH = self._orig_db
        self._tmp.cleanup()

    # ------------------------------------------------------------------
    # 1 & 2. Valid image + Valid multi-item receipt (Two-step flow & persistence)
    # ------------------------------------------------------------------
    def test_valid_image_and_multi_item_two_step_scan_confirm_and_persistence(self) -> None:
        payload = {
            "merchant": "Dakshin Spice Kitchen",
            "date": "2026-12-28",
            "category": "Food & Dining",
            "currency": "INR",
            "items": [
                {"name": "Masala Dosa", "quantity": 2, "unit_price": 110.0, "line_total": 220.0},
                {"name": "Filter Coffee", "quantity": 2, "unit_price": 60.0, "line_total": 120.0},
                {"name": "Rava Idli Plate", "quantity": 1, "unit_price": 95.0, "line_total": 95.0},
                {"name": "Ghee Pongal", "quantity": 1, "unit_price": 125.0, "line_total": 125.0},
            ],
            "subtotal": 560.0,
            "tax_total": 28.0,
            "tax_inclusive": False,
            "discount_total": None,
            "grand_total": 588.0,
            "notes": "South Indian breakfast",
            "confident": True,
        }
        fake_client, fake_http = build_mock_receipt_env(payload)

        with (
            patch.object(sarvam_service, "get_async_sarvam_client", return_value=fake_client),
            patch.object(sarvam_service.httpx, "AsyncClient", return_value=fake_http),
            patch.object(main, "today_ist", return_value=self.ref_date),
        ):
            r_scan = self.client.post(
                "/api/scan-receipt",
                files={"file": ("dakshin.png", make_valid_png_bytes(), "image/png")},
                data={"language": "hi-IN", "document_language": "auto"},
            )

        self.assertEqual(r_scan.status_code, 200)
        body = r_scan.json()
        self.assertEqual(body["status"], "review_required")
        self.assertEqual(body["document_language"], "en-IN")  # independent of hi-IN UI!
        self.assertNotIn("raw_markdown", body)  # privacy: never expose raw OCR unnecessarily
        self.assertEqual(body["reconciliation"]["status"], "matched")
        self.assertEqual(body["reconciliation"]["tax_mode"], "tax_exclusive")
        self.assertEqual(body["extracted"]["grand_total"], 588.0)
        self.assertEqual(len(body["extracted"]["items"]), 4)
        self.assertEqual(
            [s["product_id"] for s in body["pipeline_trace"]],
            ["doc_ai", "sarvam_105b"],
        )

        # CRITICAL: Step 1 MUST NOT write to expenses table!
        self.assertEqual(main.build_dashboard(self.ref_date)["all_time_transaction_count"], 0)

        # Step 2: Confirm saves expense + receipt_records + receipt_items atomically
        with patch.object(main, "today_ist", return_value=self.ref_date):
            r_confirm = self.client.post(
                "/api/receipts/confirm",
                json={
                    "draft_id": body["draft_id"],
                    "merchant": body["extracted"]["merchant"],
                    "amount": body["extracted"]["grand_total"],
                    "category": body["extracted"]["category"],
                    "date": body["extracted"]["suggested_date"],
                    "notes": body["extracted"]["notes"],
                    "language": "hi-IN",
                    "currency": "INR",
                    "subtotal": body["extracted"]["subtotal"],
                    "tax_total": body["extracted"]["tax_total"],
                    "discount_total": body["extracted"]["discount_total"],
                    "tax_mode": body["extracted"]["tax_mode"],
                    "items": body["extracted"]["items"],
                },
                headers={"X-Idempotency-Key": "confirm_dakshin_1"},
            )

        self.assertEqual(r_confirm.status_code, 200)
        conf = r_confirm.json()
        self.assertTrue(conf["confirmed"])
        self.assertFalse(conf["already_confirmed"])
        exp_id = conf["expense"]["id"]
        self.assertEqual(conf["expense"]["source"], "receipt")
        self.assertEqual(conf["expense"]["amount"], 588.0)
        self.assertEqual(conf["expense"]["receipt_item_count"], 4)
        self.assertEqual(conf["dashboard"]["total_spent"], 588.0)

        # Persisted receipt details & all 4 items retrievable permanently
        r_det = self.client.get(f"/api/expenses/{exp_id}/receipt")
        self.assertEqual(r_det.status_code, 200)
        det = r_det.json()
        self.assertEqual(det["receipt_record"]["subtotal"], 560.0)
        self.assertEqual(det["receipt_record"]["tax_total"], 28.0)
        self.assertEqual(len(det["items"]), 4)
        self.assertEqual(det["items"][0]["quantity"], 2.0)
        self.assertEqual(det["items"][0]["unit_price"], 110.0)
        self.assertEqual(det["items"][0]["line_total"], 220.0)

        # Also check valid JPEG passes magic-byte validation
        doc_jpg = receipt_engine.validate_receipt_document(
            make_valid_jpeg_bytes(), "bill.jpg", "image/jpeg", "hv_jpg"
        )
        self.assertEqual(doc_jpg.detected_format, "jpeg")

    # ------------------------------------------------------------------
    # 3 & 4 & 5 & 6. Valid PDF, Malformed/Encrypted/>20p PDF, Empty file, Incorrect MIME
    # ------------------------------------------------------------------
    def test_document_validation_valid_pdf_malformed_encrypted_pages_empty_and_bad_mime(self) -> None:
        # Valid 2-page PDF succeeds through /api/scan-receipt
        valid_pdf = make_valid_pdf_bytes(pages=2)
        payload = {
            "merchant": "Reliance Smart",
            "date": "2026-12-28",
            "category": "Groceries",
            "currency": "INR",
            "items": [{"name": "Aashirvaad Atta 5kg", "quantity": 1, "unit_price": 275.0, "line_total": 275.0}],
            "subtotal": 275.0,
            "tax_total": None,
            "tax_inclusive": True,
            "discount_total": None,
            "grand_total": 275.0,
            "notes": "Grocery PDF bill",
            "confident": True,
        }
        fake_client, fake_http = build_mock_receipt_env(payload)
        with (
            patch.object(sarvam_service, "get_async_sarvam_client", return_value=fake_client),
            patch.object(sarvam_service.httpx, "AsyncClient", return_value=fake_http),
            patch.object(main, "today_ist", return_value=self.ref_date),
        ):
            r_pdf = self.client.post(
                "/api/scan-receipt",
                files={"file": ("invoice.pdf", valid_pdf, "application/pdf")},
                data={"language": "en-IN", "document_language": "ta-IN"},
            )
        self.assertEqual(r_pdf.status_code, 200)
        self.assertEqual(r_pdf.json()["detected_format"], "pdf")
        self.assertEqual(r_pdf.json()["pdf_page_count"], 2)
        self.assertEqual(r_pdf.json()["document_language"], "ta-IN")
        self.assertEqual(fake_client.doc_ai.parse.await_args.kwargs["language"], "ta-IN")

        # Empty file -> 400 RECEIPT_EMPTY
        r_empty = self.client.post(
            "/api/scan-receipt",
            files={"file": ("empty.png", b"", "image/png")},
            data={"language": "en-IN"},
        )
        self.assertEqual(r_empty.status_code, 400)
        self.assertEqual(r_empty.json()["error"]["code"], "RECEIPT_EMPTY")

        # Incorrect MIME type -> 415 RECEIPT_UNSUPPORTED_FORMAT
        r_mime = self.client.post(
            "/api/scan-receipt",
            files={"file": ("notes.txt", b"just plain text receipt", "text/plain")},
            data={"language": "en-IN"},
        )
        self.assertEqual(r_mime.status_code, 415)
        self.assertEqual(r_mime.json()["error"]["code"], "RECEIPT_UNSUPPORTED_FORMAT")

        # PDF disguised as image/png -> 415 RECEIPT_UNSUPPORTED_FORMAT
        r_spoof = self.client.post(
            "/api/scan-receipt",
            files={"file": ("fake.png", valid_pdf, "image/png")},
            data={"language": "en-IN"},
        )
        self.assertEqual(r_spoof.status_code, 415)
        self.assertEqual(r_spoof.json()["error"]["code"], "RECEIPT_UNSUPPORTED_FORMAT")

        # Malformed / truncated PDF (missing %%EOF & pages) -> 422 RECEIPT_CORRUPT_FILE
        r_bad_pdf = self.client.post(
            "/api/scan-receipt",
            files={"file": ("broken.pdf", b"%PDF-1.4\n1 0 obj\n<< /Broken >>", "application/pdf")},
            data={"language": "en-IN"},
        )
        self.assertEqual(r_bad_pdf.status_code, 422)
        self.assertEqual(r_bad_pdf.json()["error"]["code"], "RECEIPT_CORRUPT_FILE")

        # Encrypted PDF -> 422 RECEIPT_ENCRYPTED_PDF
        r_enc = self.client.post(
            "/api/scan-receipt",
            files={"file": ("locked.pdf", make_valid_pdf_bytes(1, encrypted=True), "application/pdf")},
            data={"language": "en-IN"},
        )
        self.assertEqual(r_enc.status_code, 422)
        self.assertEqual(r_enc.json()["error"]["code"], "RECEIPT_ENCRYPTED_PDF")

        # >20 pages PDF -> 422 RECEIPT_TOO_MANY_PAGES
        r_pages = self.client.post(
            "/api/scan-receipt",
            files={"file": ("huge.pdf", make_valid_pdf_bytes(21), "application/pdf")},
            data={"language": "en-IN"},
        )
        self.assertEqual(r_pages.status_code, 422)
        self.assertEqual(r_pages.json()["error"]["code"], "RECEIPT_TOO_MANY_PAGES")

    # ------------------------------------------------------------------
    # 7, 8, 9, 10, 11. Reconciliation: Qty>1, Discount, Tax-Inclusive, Missing Total, Conflicting Totals
    # ------------------------------------------------------------------
    def test_reconciliation_qty_gt_1_discount_tax_inclusive_missing_and_conflicting_totals(self) -> None:
        # 7A. Quantity > 1 with unit_price only (line_total omitted) -> computes qty * unit_price unambiguously
        schema_qty = receipt_engine.ExtractedReceiptSchema(
            merchant="Third Wave Coffee",
            date="2026-12-28",
            category="Food & Dining",
            currency="INR",
            items=[
                receipt_engine.ExtractedReceiptLineItemSchema(
                    name="Cappuccino", quantity=3, unit_price=190.0, line_total=None
                ),
                receipt_engine.ExtractedReceiptLineItemSchema(
                    name="Croissant", quantity=2, unit_price=145.5, line_total=291.0
                ),
            ],
            subtotal=861.0,
            tax_total=43.05,
            tax_inclusive=False,
            grand_total=904.05,
            confident=True,
        )
        rec_qty = receipt_engine.reconcile_receipt(
            schema_qty, allowed_categories=main.CATEGORIES, reference_date=self.ref_date
        )
        self.assertEqual(rec_qty["reconciliation"]["status"], "matched")
        self.assertEqual(rec_qty["extracted"]["items"][0]["line_total"], 570.0)
        self.assertEqual(rec_qty["extracted"]["items_sum"], 861.0)

        # 7A-alias. Model alias normalization ('line_items', 'qty'/'rate'/'amount', 'Dining' -> 'Food & Dining')
        aliased_rcpt = receipt_engine.ExtractedReceiptSchema.model_validate(
            {
                "merchant": "DAKSHIN SPICE KITCHEN",
                "date": "2026-12-28",
                "category": "Dining",
                "line_items": [
                    {"item": "Masala Dosa", "qty": 2, "rate": 110.0, "amount": 220.0},
                    {"item": "Filter Coffee", "qty": 2, "rate": 60.0, "amount": 120.0},
                ],
                "subtotal": 340.0,
                "tax": 17.0,
                "total": 357.0,
                "confident": True,
            }
        )
        self.assertEqual(aliased_rcpt.category, "Food & Dining")
        self.assertEqual(len(aliased_rcpt.items), 2)
        self.assertEqual(aliased_rcpt.items[0].name, "Masala Dosa")
        self.assertEqual(aliased_rcpt.items[0].quantity, 2.0)
        self.assertEqual(aliased_rcpt.items[0].unit_price, 110.0)
        self.assertEqual(aliased_rcpt.items[0].line_total, 220.0)
        self.assertEqual(aliased_rcpt.grand_total, 357.0)

        # 7B. Quantity > 1 math mismatch (2 * 100 != 260) -> flags LINE_ITEM_MATH_MISMATCH
        schema_line_err = receipt_engine.ExtractedReceiptSchema(
            merchant="Local Bakery",
            date="2026-12-28",
            category="Food & Dining",
            items=[
                receipt_engine.ExtractedReceiptLineItemSchema(
                    name="Cake Slice", quantity=2, unit_price=100.0, line_total=260.0
                )
            ],
            grand_total=260.0,
            confident=True,
        )
        rec_line_err = receipt_engine.reconcile_receipt(
            schema_line_err, allowed_categories=main.CATEGORIES, reference_date=self.ref_date
        )
        self.assertTrue(rec_line_err["extracted"]["items"][0]["mismatch"])
        self.assertIn(
            "LINE_ITEM_MATH_MISMATCH",
            [w["code"] for w in rec_line_err["reconciliation"]["warnings"]],
        )

        # 8. Discounted receipt (handles negative or positive printed discount cleanly)
        schema_disc = receipt_engine.ExtractedReceiptSchema(
            merchant="Zudio",
            date="2026-12-28",
            category="Shopping",
            currency="INR",
            items=[
                receipt_engine.ExtractedReceiptLineItemSchema(
                    name="Cotton Tee", quantity=2, unit_price=499.0, line_total=998.0
                )
            ],
            subtotal=998.0,
            tax_total=49.9,
            tax_inclusive=False,
            discount_total=-100.0,  # Negative printed discount normalized cleanly
            grand_total=947.9,
            confident=True,
        )
        rec_disc = receipt_engine.reconcile_receipt(
            schema_disc, allowed_categories=main.CATEGORIES, reference_date=self.ref_date
        )
        self.assertEqual(rec_disc["reconciliation"]["status"], "matched")
        self.assertEqual(rec_disc["extracted"]["discount_total"], 100.0)
        self.assertEqual(rec_disc["reconciliation"]["warnings"], [])

        # 9. Tax-inclusive Indian MRP/GST breakup receipt -> NEVER double-adds GST!
        schema_incl = receipt_engine.ExtractedReceiptSchema(
            merchant="DMart",
            date="2026-12-28",
            category="Groceries",
            currency="INR",
            items=[
                receipt_engine.ExtractedReceiptLineItemSchema(
                    name="Basmati Rice 5kg", quantity=1, unit_price=450.0, line_total=450.0
                ),
                receipt_engine.ExtractedReceiptLineItemSchema(
                    name="Toor Dal 1kg", quantity=1, unit_price=150.0, line_total=150.0
                ),
            ],
            subtotal=600.0,
            tax_total=28.57,  # GST breakup already inside MRP ₹600
            tax_inclusive=True,
            grand_total=600.0,
            confident=True,
        )
        rec_incl = receipt_engine.reconcile_receipt(
            schema_incl, allowed_categories=main.CATEGORIES, reference_date=self.ref_date
        )
        self.assertEqual(rec_incl["reconciliation"]["status"], "matched")
        self.assertEqual(rec_incl["reconciliation"]["tax_mode"], "tax_inclusive")
        self.assertEqual(rec_incl["reconciliation"]["warnings"], [])

        # 10. Missing grand total -> NEVER invents total or auto-saves!
        schema_missing = receipt_engine.ExtractedReceiptSchema(
            merchant="Corner Kirana",
            date="2026-12-28",
            category="Groceries",
            items=[
                receipt_engine.ExtractedReceiptLineItemSchema(
                    name="Milk", quantity=2, unit_price=32.0, line_total=64.0
                )
            ],
            grand_total=None,
            confident=False,
        )
        rec_missing = receipt_engine.reconcile_receipt(
            schema_missing, allowed_categories=main.CATEGORIES, reference_date=self.ref_date
        )
        self.assertIsNone(rec_missing["extracted"]["grand_total"])
        self.assertEqual(rec_missing["reconciliation"]["status"], "missing_total")
        self.assertTrue(rec_missing["reconciliation"]["requires_total_input"])
        self.assertIn(
            "MISSING_GRAND_TOTAL",
            [w["code"] for w in rec_missing["reconciliation"]["warnings"]],
        )

        # 11. Conflicting totals -> keeps printed grand_total as primary evidence, flags TOTAL_MISMATCH
        schema_conflict = receipt_engine.ExtractedReceiptSchema(
            merchant="Metro Cafe",
            date="2026-12-28",
            category="Food & Dining",
            items=[
                receipt_engine.ExtractedReceiptLineItemSchema(
                    name="Pasta", quantity=1, unit_price=320.0, line_total=320.0
                ),
                receipt_engine.ExtractedReceiptLineItemSchema(
                    name="Iced Tea", quantity=1, unit_price=110.0, line_total=110.0
                ),
            ],
            subtotal=430.0,
            tax_total=21.5,
            tax_inclusive=False,
            grand_total=650.0,  # Conflicts with 430 + 21.5 = 451.5
            confident=True,
        )
        rec_conflict = receipt_engine.reconcile_receipt(
            schema_conflict, allowed_categories=main.CATEGORIES, reference_date=self.ref_date
        )
        self.assertEqual(rec_conflict["extracted"]["grand_total"], 650.0)
        self.assertEqual(rec_conflict["reconciliation"]["status"], "mismatch")
        self.assertIn(
            "TOTAL_MISMATCH",
            [w["code"] for w in rec_conflict["reconciliation"]["warnings"]],
        )

    # ------------------------------------------------------------------
    # 12 & 13. Previous-month receipt + Partial Document AI result
    # ------------------------------------------------------------------
    def test_previous_month_receipt_and_partial_doc_ai_result(self) -> None:
        payload = {
            "merchant": "Apollo Pharmacy",
            "date": "2026-11-18",
            "category": "Health",
            "currency": "INR",
            "items": [
                {"name": "Vitamin D3", "quantity": 1, "unit_price": 410.0, "line_total": 410.0}
            ],
            "subtotal": 410.0,
            "tax_total": None,
            "tax_inclusive": True,
            "discount_total": None,
            "grand_total": 410.0,
            "notes": "Pharmacy bill",
            "confident": True,
        }
        fake_client, fake_http = build_mock_receipt_env(
            payload, doc_status="partially_completed"
        )
        with (
            patch.object(sarvam_service, "get_async_sarvam_client", return_value=fake_client),
            patch.object(sarvam_service.httpx, "AsyncClient", return_value=fake_http),
            patch.object(main, "today_ist", return_value=self.ref_date),
        ):
            r_scan = self.client.post(
                "/api/scan-receipt",
                files={"file": ("nov_meds.png", make_valid_png_bytes(seed=b"nov"), "image/png")},
                data={"language": "en-IN"},
            )

        self.assertEqual(r_scan.status_code, 200)
        body = r_scan.json()
        self.assertTrue(body["is_partial"])
        self.assertEqual(body["doc_ai_status"], "partially_completed")
        self.assertEqual(body["reconciliation"]["status"], "needs_review")
        warn_codes = [w["code"] for w in body["reconciliation"]["warnings"]]
        self.assertIn("PARTIAL_OCR_RESULT", warn_codes)
        self.assertIn("PREVIOUS_MONTH_RECEIPT", warn_codes)
        self.assertFalse(body["in_active_month"])

        # Confirming previous-month receipt saves to history WITHOUT changing December spend!
        with patch.object(main, "today_ist", return_value=self.ref_date):
            r_conf = self.client.post(
                "/api/receipts/confirm",
                json={
                    "draft_id": body["draft_id"],
                    "merchant": "Apollo Pharmacy",
                    "amount": 410.0,
                    "category": "Health",
                    "date": "2026-11-18",
                    "notes": "Pharmacy bill",
                    "language": "en-IN",
                    "items": body["extracted"]["items"],
                },
            )
        self.assertEqual(r_conf.status_code, 200)
        conf = r_conf.json()
        self.assertFalse(conf["in_active_month"])
        self.assertEqual(conf["dashboard"]["total_spent"], 0.0)
        self.assertEqual(conf["dashboard"]["remaining_budget"], 25000.0)
        self.assertEqual(conf["dashboard"]["all_time_transaction_count"], 1)
        self.assertEqual(conf["dashboard"]["historical_transaction_count"], 1)

    # ------------------------------------------------------------------
    # 14. Duplicate confirmation (double-click, fingerprint/txn duplicate, override, session scope)
    # ------------------------------------------------------------------
    def test_duplicate_prevention_double_click_override_and_session_isolation(self) -> None:
        png_bytes = make_valid_png_bytes(seed=b"dup_receipt_1")
        payload = {
            "merchant": "MTR Lalbagh",
            "date": "2026-12-28",
            "category": "Food & Dining",
            "currency": "INR",
            "items": [{"name": "Rava Idli", "quantity": 2, "unit_price": 130.0, "line_total": 260.0}],
            "subtotal": 260.0,
            "tax_total": None,
            "tax_inclusive": True,
            "discount_total": None,
            "grand_total": 260.0,
            "notes": "Breakfast",
            "confident": True,
        }
        fake_client, fake_http = build_mock_receipt_env(payload)

        client_a = TestClient(main.app)
        client_b = TestClient(main.app)

        with (
            patch.object(sarvam_service, "get_async_sarvam_client", return_value=fake_client),
            patch.object(sarvam_service.httpx, "AsyncClient", return_value=fake_http),
            patch.object(main, "today_ist", return_value=self.ref_date),
        ):
            r_scan1 = client_a.post(
                "/api/scan-receipt",
                files={"file": ("mtr.png", png_bytes, "image/png")},
                data={"language": "en-IN"},
            )
            self.assertEqual(r_scan1.status_code, 200)
            d1 = r_scan1.json()
            self.assertFalse(d1["duplicate_check"]["is_potential_duplicate"])

            # Confirm draft 1 — then double-click confirm with same draft_id (even different idem key!)
            confirm_body = {
                "draft_id": d1["draft_id"],
                "merchant": "MTR Lalbagh",
                "amount": 260.0,
                "category": "Food & Dining",
                "date": "2026-12-28",
                "notes": "Breakfast",
                "language": "en-IN",
                "items": d1["extracted"]["items"],
            }
            c1 = client_a.post(
                "/api/receipts/confirm",
                json=confirm_body,
                headers={"X-Idempotency-Key": "k1"},
            )
            c2 = client_a.post(
                "/api/receipts/confirm",
                json=confirm_body,
                headers={"X-Idempotency-Key": "k2"},
            )
            self.assertEqual(c1.status_code, 200)
            self.assertEqual(c2.status_code, 200)
            self.assertTrue(c2.json()["already_confirmed"])
            self.assertEqual(c1.json()["expense"]["id"], c2.json()["expense"]["id"])

            # Re-uploading exact same receipt in SAME session flags POTENTIAL_DUPLICATE
            r_scan2 = client_a.post(
                "/api/scan-receipt",
                files={"file": ("mtr_copy.png", png_bytes, "image/png")},
                data={"language": "en-IN"},
            )
            self.assertEqual(r_scan2.status_code, 200)
            d2 = r_scan2.json()
            self.assertTrue(d2["duplicate_check"]["is_potential_duplicate"])
            self.assertEqual(d2["duplicate_check"]["match_reason"], "same_document")
            self.assertIn(
                "POTENTIAL_DUPLICATE",
                [w["code"] for w in d2["reconciliation"]["warnings"]],
            )

            # Confirming without allow_duplicate returns 409 POTENTIAL_DUPLICATE_RECEIPT
            c_blocked = client_a.post(
                "/api/receipts/confirm",
                json={**confirm_body, "draft_id": d2["draft_id"], "allow_duplicate": False},
            )
            self.assertEqual(c_blocked.status_code, 409)
            self.assertEqual(c_blocked.json()["error"]["code"], "POTENTIAL_DUPLICATE_RECEIPT")

            # Deliberate user override (allow_duplicate=True) succeeds
            c_override = client_a.post(
                "/api/receipts/confirm",
                json={**confirm_body, "draft_id": d2["draft_id"], "allow_duplicate": True},
            )
            self.assertEqual(c_override.status_code, 200)
            self.assertNotEqual(c_override.json()["expense"]["id"], c1.json()["expense"]["id"])

            # Different browser session (separate cookie jar) MUST NOT see Session A's duplicate!
            r_scan_other = client_b.post(
                "/api/scan-receipt",
                files={"file": ("mtr.png", png_bytes, "image/png")},
                data={"language": "en-IN"},
            )
            self.assertEqual(r_scan_other.status_code, 200)
            self.assertFalse(r_scan_other.json()["duplicate_check"]["is_potential_duplicate"])

    # ------------------------------------------------------------------
    # 15. More than 5 items + Long-receipt footer preservation + Safe ZIP
    # ------------------------------------------------------------------
    def test_more_than_five_items_long_receipt_windowing_and_safe_zip_guards(self) -> None:
        # 8 distinct items — all 8 extracted, confirmed, persisted, and returned
        eight_items = [
            {"name": f"Grocery Item {i}", "quantity": 1, "unit_price": 100.0 + i, "line_total": 100.0 + i}
            for i in range(1, 9)
        ]
        items_total = sum(x["line_total"] for x in eight_items)  # 836.0
        payload = {
            "merchant": "BigBasket Superstore",
            "date": "2026-12-28",
            "category": "Groceries",
            "currency": "INR",
            "items": eight_items,
            "subtotal": items_total,
            "tax_total": None,
            "tax_inclusive": True,
            "discount_total": None,
            "grand_total": items_total,
            "notes": "Monthly pantry restock",
            "confident": True,
        }
        fake_client, fake_http = build_mock_receipt_env(payload)
        with (
            patch.object(sarvam_service, "get_async_sarvam_client", return_value=fake_client),
            patch.object(sarvam_service.httpx, "AsyncClient", return_value=fake_http),
            patch.object(main, "today_ist", return_value=self.ref_date),
        ):
            r_scan = self.client.post(
                "/api/scan-receipt",
                files={"file": ("bb8.png", make_valid_png_bytes(seed=b"bb8"), "image/png")},
                data={"language": "en-IN"},
            )
            self.assertEqual(r_scan.status_code, 200)
            draft = r_scan.json()
            self.assertEqual(len(draft["extracted"]["items"]), 8)

            r_conf = self.client.post(
                "/api/receipts/confirm",
                json={
                    "draft_id": draft["draft_id"],
                    "merchant": "BigBasket Superstore",
                    "amount": items_total,
                    "category": "Groceries",
                    "date": "2026-12-28",
                    "notes": "Monthly pantry restock",
                    "language": "en-IN",
                    "items": draft["extracted"]["items"],
                },
            )
            self.assertEqual(r_conf.status_code, 200)
            exp_id = r_conf.json()["expense"]["id"]
            self.assertEqual(r_conf.json()["expense"]["receipt_item_count"], 8)

            r_det = self.client.get(f"/api/expenses/{exp_id}/receipt")
            self.assertEqual(r_det.status_code, 200)
            self.assertEqual(len(r_det.json()["items"]), 8)
            self.assertEqual(r_det.json()["items"][7]["name"], "Grocery Item 8")

        # Long receipt (>12,000 chars) preserves BOTH header and trailing GRAND TOTAL/GST footer!
        long_header = "SUPERMART MEGASTORE BANGALORE\n"
        long_middle = "\n".join(
            f"Item {i:03d}    1 x 25.00    25.00" for i in range(1, 450)
        )
        long_footer = "\nSubtotal: 11225.00\nCGST 2.5%: 280.63\nSGST 2.5%: 280.63\nGRAND TOTAL: Rs. 11786.26\n"
        windowed, trimmed = receipt_engine.prepare_receipt_text_for_llm(
            long_header + long_middle + long_footer, max_chars=4000
        )
        self.assertTrue(trimmed)
        self.assertIn("SUPERMART MEGASTORE BANGALORE", windowed)
        self.assertIn("GRAND TOTAL: Rs. 11786.26", windowed)
        self.assertIn("CGST 2.5%: 280.63", windowed)

        # Safe ZIP rejects binary-only ZIP (never extracts binary PNG bytes as text!)
        binary_only_zip = make_zip_bytes({"preview.png": make_valid_png_bytes()})
        with self.assertRaises(sarvam_service.AppError) as ctx_bin:
            receipt_engine.extract_safe_markdown_from_zip(binary_only_zip, "hv_binzip")
        self.assertEqual(ctx_bin.exception.code, "RECEIPT_UNREADABLE")

        # Safe ZIP rejects oversized / zip-bomb decompressed payload
        huge_txt = ("A" * 600_000).encode("utf-8")
        bomb_zip = make_zip_bytes({"page1.md": huge_txt})
        with patch.object(receipt_engine, "MAX_ZIP_DECOMPRESSED_BYTES", 100_000):
            with self.assertRaises(sarvam_service.AppError) as ctx_bomb:
                receipt_engine.extract_safe_markdown_from_zip(bomb_zip, "hv_bomb")
            self.assertEqual(ctx_bomb.exception.code, "MALFORMED_AI_RESPONSE")


if __name__ == "__main__":
    unittest.main()
