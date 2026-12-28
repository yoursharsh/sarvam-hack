"""Safe document validation, bounded ZIP extraction, long-receipt windowing,
and deterministic integer-paise financial reconciliation for HisabVoice receipts.

Zero external binary/PDF dependencies — pure Python validation of PNG/JPEG/WebP/PDF
structure, page counts, encryption flags, ZIP bomb limits, and GST-aware math checks.
"""

from __future__ import annotations

import hashlib
import io
import math
import os
import re
import struct
import zipfile
from dataclasses import dataclass
from datetime import date
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
from typing import Any, Dict, List, Optional, Sequence, Tuple

from pydantic import BaseModel, Field, model_validator

try:
    from backend.accounting import (
        PAISE_QUANT,
        ValidationError,
        build_period_info,
        is_date_in_period,
        paise_to_rupees,
        to_paise,
        today_ist,
        validate_category,
        validate_iso_date,
    )
    from backend.sarvam_service import AppError
except ImportError:
    from accounting import (
        PAISE_QUANT,
        ValidationError,
        build_period_info,
        is_date_in_period,
        paise_to_rupees,
        to_paise,
        today_ist,
        validate_category,
        validate_iso_date,
    )
    from sarvam_service import AppError

# ---------------------------------------------------------------------------
# Provider-Aligned Document & Archive Safety Limits
# ---------------------------------------------------------------------------
MAX_RECEIPT_BYTES = 15 * 1024 * 1024  # 15 MiB upload ceiling (Document AI direct <= 100 MiB)
MAX_PDF_PAGES = 20  # Sarvam Document AI Parse official per-request page limit
MAX_IMAGE_DIMENSION = 20000

MAX_ZIP_DOWNLOAD_BYTES = 25 * 1024 * 1024  # 25 MiB compressed archive limit
MAX_ZIP_ENTRIES = 100
MAX_ZIP_DECOMPRESSED_BYTES = 5 * 1024 * 1024  # 5 MiB total decompressed text ceiling
MAX_ZIP_COMPRESSION_RATIO = 120.0  # Zip-bomb guard

MAX_LLM_RECEIPT_CHARS = 9000
HEAD_WINDOW_CHARS = 4200
TAIL_WINDOW_CHARS = 4300

ALLOWED_RECEIPT_EXTS = {".png", ".jpg", ".jpeg", ".webp", ".pdf"}
ALLOWED_RECEIPT_MIMES = {
    "image/png",
    "image/jpeg",
    "image/jpg",
    "image/webp",
    "application/pdf",
}
GENERIC_BINARY_MIMES = {"", "application/octet-stream", "binary/octet-stream"}

ALLOWED_ZIP_TEXT_EXTS = {".md", ".markdown", ".txt", ".html", ".htm"}

# Tolerance thresholds in paise for Indian receipt rounding
LINE_ITEM_TOLERANCE_PAISE = 100  # ₹1.00
SUBTOTAL_TOLERANCE_PAISE = 100  # ₹1.00
GRAND_TOTAL_TOLERANCE_PAISE = 200  # ₹2.00 (covers standard ±₹1 Indian bill round-off)

_SUMMARY_LINE_RE = re.compile(
    r"\b(grand\s*total|net\s*payable|amount\s*payable|total\s*payable|total\s*due|"
    r"sub\s*-?\s*total|cgst|sgst|igst|gst|vat|tax|cess|discount|savings?|round\s*-?\s*off|"
    r"balance\s*due|bill\s*amount|total)\b",
    flags=re.IGNORECASE,
)

_PDF_PAGE_OBJ_RE = re.compile(rb"/Type\s*/Page(?![A-Za-z0-9_])")
_PDF_PAGES_COUNT_RE = re.compile(rb"/Type\s*/Pages\b[^<>]{0,400}?/Count\s+(\d+)", flags=re.DOTALL)
_PDF_ENCRYPT_RE = re.compile(rb"/Encrypt(?:\s+\d+\s+\d+\s+R|\s*<<)")


@dataclass(frozen=True)
class ValidatedReceiptDocument:
    clean_name: str
    canonical_mime: str
    detected_format: str  # "png" | "jpeg" | "webp" | "pdf"
    file_sha256: str
    size_bytes: int
    pdf_page_count: Optional[int] = None


# ---------------------------------------------------------------------------
# Strict Binary & Structural Validation (PNG, JPEG, WebP, PDF)
# ---------------------------------------------------------------------------
def _validate_png_bytes(data: bytes) -> bool:
    if len(data) < 33 or data[:8] != b"\x89PNG\r\n\x1a\n":
        return False
    # First chunk MUST be IHDR (13 bytes payload at offset 16..29)
    ihdr_len = struct.unpack_from(">I", data, 8)[0]
    chunk_type = data[12:16]
    if ihdr_len != 13 or chunk_type != b"IHDR":
        return False
    width, height = struct.unpack_from(">II", data, 16)
    if width < 1 or height < 1 or width > MAX_IMAGE_DIMENSION or height > MAX_IMAGE_DIMENSION:
        return False
    return True


def _validate_jpeg_bytes(data: bytes) -> bool:
    if len(data) < 12 or data[:3] != b"\xff\xd8\xff":
        return False
    # Must contain a valid JPEG marker byte after FFD8FF and either EOI (FFD9) or SOF/SOS marker
    fourth = data[3]
    if fourth < 0xC0:
        return False
    has_eoi = b"\xff\xd9" in data[4:]
    has_scan_or_frame = any(m in data[2:] for m in (b"\xff\xc0", b"\xff\xc2", b"\xff\xda"))
    return has_eoi or has_scan_or_frame


def _validate_webp_bytes(data: bytes) -> bool:
    if len(data) < 20 or data[:4] != b"RIFF" or data[8:12] != b"WEBP":
        return False
    chunk_tag = data[12:16]
    return chunk_tag in {b"VP8 ", b"VP8L", b"VP8X"}


def _inspect_pdf_bytes(data: bytes, cid: str) -> int:
    """Validate PDF magic header, structure, encryption, and page count."""
    header_pos = data[:1024].find(b"%PDF-")
    if header_pos == -1:
        raise AppError(
            422,
            "RECEIPT_CORRUPT_FILE",
            "The uploaded PDF appears corrupted or is not a valid PDF document.",
            retryable=False,
            correlation_id=cid,
        )

    version_slice = data[header_pos + 5 : header_pos + 8]
    if not re.match(rb"^[12]\.\d$", version_slice):
        raise AppError(
            422,
            "RECEIPT_CORRUPT_FILE",
            "Unsupported or malformed PDF header.",
            retryable=False,
            correlation_id=cid,
        )

    # Check for trailer / EOF & object structure
    tail_window = data[-4096:] if len(data) > 4096 else data
    has_eof = b"%%EOF" in tail_window
    has_obj_or_xref = (b" obj" in data or b"\nobj" in data or b"\robj" in data) and (
        b"xref" in data or b"/Root" in data or b"/Pages" in data
    )
    if not has_eof or not has_obj_or_xref:
        raise AppError(
            422,
            "RECEIPT_CORRUPT_FILE",
            "The PDF file is truncated or malformed and cannot be scanned.",
            retryable=False,
            correlation_id=cid,
        )

    # Detect encrypted / password-protected PDFs
    if _PDF_ENCRYPT_RE.search(data):
        raise AppError(
            422,
            "RECEIPT_ENCRYPTED_PDF",
            "Password-protected or encrypted PDFs cannot be scanned. Please upload an unlocked PDF or photo.",
            retryable=False,
            correlation_id=cid,
        )

    # Estimate page count conservatively from /Pages /Count and /Type /Page objects
    count_matches = [int(m.group(1)) for m in _PDF_PAGES_COUNT_RE.finditer(data)]
    page_obj_count = len(_PDF_PAGE_OBJ_RE.findall(data))
    declared_max = max(count_matches) if count_matches else 0
    page_count = max(declared_max, page_obj_count)

    if page_count < 1:
        raise AppError(
            422,
            "RECEIPT_CORRUPT_FILE",
            "No readable pages were found inside this PDF file.",
            retryable=False,
            correlation_id=cid,
        )

    if page_count > MAX_PDF_PAGES:
        raise AppError(
            422,
            "RECEIPT_TOO_MANY_PAGES",
            f"PDF receipts can have at most {MAX_PDF_PAGES} pages.",
            retryable=False,
            correlation_id=cid,
        )

    return page_count


def _detect_format_from_bytes(data: bytes) -> Optional[str]:
    if data[:8] == b"\x89PNG\r\n\x1a\n":
        return "png"
    if data[:3] == b"\xff\xd8\xff":
        return "jpeg"
    if len(data) >= 12 and data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "webp"
    if b"%PDF-" in data[:1024]:
        return "pdf"
    return None


def validate_receipt_document(
    raw_bytes: bytes,
    filename: str,
    content_type: str,
    cid: str,
) -> ValidatedReceiptDocument:
    """Validate receipt size, extension/MIME, magic bytes, image/PDF structure, and fingerprint."""
    if not raw_bytes or len(raw_bytes) == 0:
        raise AppError(
            400,
            "RECEIPT_EMPTY",
            "The uploaded receipt file is empty.",
            retryable=False,
            correlation_id=cid,
        )
    if len(raw_bytes) > MAX_RECEIPT_BYTES:
        raise AppError(
            413,
            "RECEIPT_TOO_LARGE",
            "Receipt file exceeds the 15 MB upload limit.",
            retryable=False,
            correlation_id=cid,
        )

    clean_name = os.path.basename((filename or "").strip()) or "receipt.png"
    ext = os.path.splitext(clean_name.lower())[1]
    base_mime = (content_type or "").split(";")[0].strip().lower()

    mime_allowed = base_mime in ALLOWED_RECEIPT_MIMES
    mime_generic = base_mime in GENERIC_BINARY_MIMES
    ext_allowed = ext in ALLOWED_RECEIPT_EXTS

    # Reject explicitly unsupported MIME types (e.g., text/plain, image/svg+xml, application/zip)
    if not mime_allowed and not mime_generic:
        raise AppError(
            415,
            "RECEIPT_UNSUPPORTED_FORMAT",
            "Unsupported receipt format. Please upload a PNG, JPG, WebP, or PDF receipt.",
            retryable=False,
            correlation_id=cid,
        )
    if not mime_allowed and not ext_allowed:
        raise AppError(
            415,
            "RECEIPT_UNSUPPORTED_FORMAT",
            "Unsupported receipt format. Please upload a PNG, JPG, WebP, or PDF receipt.",
            retryable=False,
            correlation_id=cid,
        )

    detected = _detect_format_from_bytes(raw_bytes)
    if detected is None:
        raise AppError(
            422,
            "RECEIPT_CORRUPT_FILE",
            "This file does not contain valid PNG, JPEG, WebP, or PDF data.",
            retryable=False,
            correlation_id=cid,
        )

    # Guard against PDF-vs-Image MIME spoofing
    claims_pdf = base_mime == "application/pdf" or (mime_generic and ext == ".pdf")
    claims_image = base_mime.startswith("image/") or (
        mime_generic and ext in {".png", ".jpg", ".jpeg", ".webp"}
    )
    if claims_pdf and detected != "pdf":
        raise AppError(
            422,
            "RECEIPT_CORRUPT_FILE",
            "The uploaded file is labeled as PDF, but its contents are not a valid PDF.",
            retryable=False,
            correlation_id=cid,
        )
    if claims_image and detected == "pdf":
        raise AppError(
            415,
            "RECEIPT_UNSUPPORTED_FORMAT",
            "File MIME type does not match its content. Upload PDFs with a .pdf extension.",
            retryable=False,
            correlation_id=cid,
        )

    pdf_pages: Optional[int] = None
    if detected == "png":
        if not _validate_png_bytes(raw_bytes):
            raise AppError(
                422,
                "RECEIPT_CORRUPT_FILE",
                "The PNG image appears corrupted or truncated.",
                retryable=False,
                correlation_id=cid,
            )
        canonical_mime = "image/png"
    elif detected == "jpeg":
        if not _validate_jpeg_bytes(raw_bytes):
            raise AppError(
                422,
                "RECEIPT_CORRUPT_FILE",
                "The JPEG image appears corrupted or truncated.",
                retryable=False,
                correlation_id=cid,
            )
        canonical_mime = "image/jpeg"
    elif detected == "webp":
        if not _validate_webp_bytes(raw_bytes):
            raise AppError(
                422,
                "RECEIPT_CORRUPT_FILE",
                "The WebP image appears corrupted or truncated.",
                retryable=False,
                correlation_id=cid,
            )
        canonical_mime = "image/webp"
    else:
        pdf_pages = _inspect_pdf_bytes(raw_bytes, cid)
        canonical_mime = "application/pdf"

    file_sha256 = hashlib.sha256(raw_bytes).hexdigest()
    return ValidatedReceiptDocument(
        clean_name=clean_name,
        canonical_mime=canonical_mime,
        detected_format=detected,
        file_sha256=file_sha256,
        size_bytes=len(raw_bytes),
        pdf_page_count=pdf_pages,
    )


# ---------------------------------------------------------------------------
# Safe Bounded Document AI ZIP Extraction (Anti Zip-Bomb & Text-Only)
# ---------------------------------------------------------------------------
def extract_safe_markdown_from_zip(zip_bytes: bytes, cid: str) -> str:
    """Safely extract text/markdown from a Document AI ZIP archive without binary leakage or zip bombs."""
    if not zip_bytes:
        raise AppError(
            502,
            "MALFORMED_AI_RESPONSE",
            "Document AI returned an empty archive.",
            retryable=True,
            correlation_id=cid,
        )
    if len(zip_bytes) > MAX_ZIP_DOWNLOAD_BYTES:
        raise AppError(
            502,
            "MALFORMED_AI_RESPONSE",
            "Document AI archive exceeded safe size limits.",
            retryable=False,
            correlation_id=cid,
        )

    try:
        zf = zipfile.ZipFile(io.BytesIO(zip_bytes))
    except zipfile.BadZipFile as exc:
        raise AppError(
            502,
            "MALFORMED_AI_RESPONSE",
            "Receipt OCR archive was corrupted or unreadable.",
            retryable=True,
            correlation_id=cid,
        ) from exc

    with zf:
        infos = zf.infolist()
        if len(infos) > MAX_ZIP_ENTRIES:
            raise AppError(
                502,
                "MALFORMED_AI_RESPONSE",
                "Receipt OCR archive contained too many entries.",
                retryable=False,
                correlation_id=cid,
            )

        # Select ONLY safe text/markup files (never fall back to arbitrary binary blobs!)
        safe_infos: List[zipfile.ZipInfo] = []
        for info in infos:
            if info.is_dir():
                continue
            name = info.filename.replace("\\", "/")
            if name.startswith("/") or ".." in name.split("/"):
                continue
            ext = os.path.splitext(name.lower())[1]
            if ext not in ALLOWED_ZIP_TEXT_EXTS:
                continue
            # Pre-check declared compression ratio & single-entry uncompressed size
            if info.file_size > MAX_ZIP_DECOMPRESSED_BYTES:
                raise AppError(
                    502,
                    "MALFORMED_AI_RESPONSE",
                    "Receipt OCR output exceeded safe decompressed size limits.",
                    retryable=False,
                    correlation_id=cid,
                )
            if info.compress_size > 0 and (info.file_size / info.compress_size) > MAX_ZIP_COMPRESSION_RATIO:
                raise AppError(
                    502,
                    "MALFORMED_AI_RESPONSE",
                    "Receipt OCR archive failed safety verification.",
                    retryable=False,
                    correlation_id=cid,
                )
            safe_infos.append(info)

        # Prefer Markdown over TXT/HTML when both exist in the same ZIP
        md_infos = [i for i in safe_infos if i.filename.lower().endswith((".md", ".markdown"))]
        selected = sorted(md_infos or safe_infos, key=lambda i: i.filename.lower())

        extracted_chunks: List[str] = []
        total_read = 0

        for info in selected:
            remaining_budget = MAX_ZIP_DECOMPRESSED_BYTES - total_read
            if remaining_budget <= 0:
                break
            try:
                with zf.open(info, "r") as stream:
                    chunk = stream.read(remaining_budget + 1)
            except Exception as exc:
                raise AppError(
                    502,
                    "MALFORMED_AI_RESPONSE",
                    "Receipt OCR archive could not be decompressed cleanly.",
                    retryable=True,
                    correlation_id=cid,
                ) from exc

            if len(chunk) > remaining_budget:
                raise AppError(
                    502,
                    "MALFORMED_AI_RESPONSE",
                    "Receipt OCR output exceeded safe decompressed size limits.",
                    retryable=False,
                    correlation_id=cid,
                )
            total_read += len(chunk)

            # Reject binary blobs masquerading with a text extension
            if b"\x00" in chunk:
                continue

            text_part = chunk.decode("utf-8", errors="replace").strip()
            if text_part:
                extracted_chunks.append(text_part)

    parsed_markdown = "\n\n".join(extracted_chunks).strip()
    if not parsed_markdown:
        raise AppError(
            422,
            "RECEIPT_UNREADABLE",
            "No readable text was found on this receipt. Please try a clearer photo.",
            retryable=False,
            correlation_id=cid,
        )
    return parsed_markdown


# ---------------------------------------------------------------------------
# Smart Long-Receipt Windowing (Preserves Header, Footer, Totals, Tax & Discounts)
# ---------------------------------------------------------------------------
def prepare_receipt_text_for_llm(
    parsed_markdown: str,
    *,
    max_chars: int = MAX_LLM_RECEIPT_CHARS,
) -> Tuple[str, bool]:
    """Keep the full receipt when under budget; on long receipts, preserve both head & tail + summary lines."""
    text = parsed_markdown.strip()
    if len(text) <= max_chars:
        return text, False

    head_size = min(HEAD_WINDOW_CHARS, max_chars // 2)
    tail_size = min(TAIL_WINDOW_CHARS, max_chars - head_size - 200)

    head = text[:head_size].rstrip()
    tail = text[-tail_size:].lstrip()
    middle = text[head_size : len(text) - tail_size]

    # Rescue any subtotal / GST / discount / total lines that happened to appear in the middle
    rescued_lines: List[str] = []
    rescued_chars = 0
    for line in middle.splitlines():
        s = line.strip()
        if not s:
            continue
        if _SUMMARY_LINE_RE.search(s):
            if rescued_chars + len(s) + 1 <= 600:
                rescued_lines.append(s)
                rescued_chars += len(s) + 1

    if rescued_lines:
        middle_bridge = (
            "\n\n[... middle items omitted; summary lines preserved ...]\n"
            + "\n".join(rescued_lines)
            + "\n[... end of omitted section ...]\n\n"
        )
    else:
        middle_bridge = "\n\n[... middle items omitted to fit context; footer & totals preserved below ...]\n\n"

    return f"{head}{middle_bridge}{tail}", True


# ---------------------------------------------------------------------------
# Strict Phase 6 Receipt Extraction Schemas (Unambiguous Unit Price & Line Total)
# ---------------------------------------------------------------------------
class ExtractedReceiptLineItemSchema(BaseModel):
    name: str = Field(..., min_length=1, max_length=200)
    quantity: Optional[float] = Field(
        None,
        description="Printed quantity (e.g. 2 or 1.5). Null if not printed on the receipt.",
    )
    unit_price: Optional[float] = Field(
        None,
        description="Printed price per single unit (RATE column). Null if not explicitly printed.",
    )
    line_total: Optional[float] = Field(
        None,
        description="Printed extended amount for this line (AMOUNT column = quantity * unit_price). Null if not printed.",
    )

    @model_validator(mode="before")
    @classmethod
    def _normalize_item_aliases(cls, data: Any) -> Any:
        if not isinstance(data, dict):
            return data
        out = dict(data)
        if not out.get("name"):
            for k in ("item", "item_name", "description", "title"):
                if out.get(k):
                    out["name"] = out[k]
                    break
        if out.get("quantity") is None:
            for k in ("qty", "count", "units"):
                if out.get(k) is not None:
                    out["quantity"] = out[k]
                    break
        if out.get("unit_price") is None:
            for k in ("rate", "price", "unit_rate"):
                if out.get(k) is not None:
                    out["unit_price"] = out[k]
                    break
        if out.get("line_total") is None:
            for k in ("amount", "total", "extended_price", "line_amount"):
                if out.get(k) is not None:
                    out["line_total"] = out[k]
                    break
        return out


class ExtractedReceiptSchema(BaseModel):
    merchant: Optional[str] = Field(
        None,
        max_length=200,
        description="Merchant or store name as printed. Null if unreadable.",
    )
    date: Optional[str] = Field(
        None,
        max_length=32,
        description="Transaction date in YYYY-MM-DD as printed on the receipt. Null if not printed.",
    )
    category: str = Field("Shopping", max_length=64)
    currency: Optional[str] = Field(
        None,
        max_length=12,
        description="3-letter ISO currency code (e.g. INR, USD) if clearly printed, else null.",
    )
    items: List[ExtractedReceiptLineItemSchema] = Field(default_factory=list)
    subtotal: Optional[float] = Field(
        None, description="Printed pre-tax/item subtotal if shown, else null."
    )
    tax_total: Optional[float] = Field(
        None, description="Total printed tax (sum of CGST+SGST/IGST/VAT) if shown, else null."
    )
    tax_inclusive: Optional[bool] = Field(
        None,
        description="True if bill states prices are inclusive of tax/GST, false if tax is added on top of subtotal, null if unknown.",
    )
    discount_total: Optional[float] = Field(
        None, description="Printed total discount as a positive number if shown, else null."
    )
    grand_total: Optional[float] = Field(
        None,
        description="Explicitly printed final grand total / net payable amount. Null if missing or unreadable. Never invent.",
    )
    notes: Optional[str] = Field(None, max_length=500)
    confident: bool = Field(True)

    @model_validator(mode="before")
    @classmethod
    def _normalize_receipt_aliases(cls, data: Any) -> Any:
        if not isinstance(data, dict):
            return data
        out = dict(data)
        if not out.get("items"):
            for k in ("line_items", "products", "entries"):
                if isinstance(out.get(k), list) and out[k]:
                    out["items"] = out[k]
                    break
        if out.get("grand_total") is None:
            for k in ("total", "net_payable", "payable_total", "bill_total"):
                if out.get(k) is not None:
                    out["grand_total"] = out[k]
                    break
        if out.get("tax_total") is None:
            for k in ("tax", "gst", "total_tax"):
                if out.get(k) is not None:
                    out["tax_total"] = out[k]
                    break
        raw_cat = str(out.get("category") or "").strip().lower()
        if raw_cat in {"food", "dining", "restaurant", "cafe", "food and dining", "meals"}:
            out["category"] = "Food & Dining"
        elif raw_cat in {"grocery", "supermarket", "provisions"}:
            out["category"] = "Groceries"
        elif raw_cat in {"travel", "cab", "auto", "fuel", "commute"}:
            out["category"] = "Transport"
        elif raw_cat in {"bills", "utilities", "utility", "broadband", "electricity"}:
            out["category"] = "Bills & Utilities"
        elif raw_cat in {"medical", "pharmacy", "healthcare", "medicine"}:
            out["category"] = "Health"
        return out


# ---------------------------------------------------------------------------
# Deterministic Integer-Paise Reconciliation Engine
# ---------------------------------------------------------------------------
def _optional_non_negative_paise(raw_val: Any) -> Optional[int]:
    """Parse an optional non-negative monetary amount into exact integer paise (None if absent/invalid)."""
    if raw_val is None or isinstance(raw_val, bool):
        return None
    if isinstance(raw_val, float) and not math.isfinite(raw_val):
        return None
    try:
        dec = Decimal(repr(raw_val) if isinstance(raw_val, float) else str(raw_val))
    except (InvalidOperation, ValueError):
        return None
    if not dec.is_finite() or dec < 0:
        return None
    quant = dec.quantize(PAISE_QUANT, rounding=ROUND_HALF_UP)
    return int((quant * 100).to_integral_value(rounding=ROUND_HALF_UP))


def _optional_positive_paise(raw_val: Any) -> Optional[int]:
    p = _optional_non_negative_paise(raw_val)
    return p if (p is not None and p >= 1) else None


def _optional_discount_paise(raw_val: Any) -> Optional[int]:
    """Parse printed discount into positive integer paise (accepts both 50.0 and -50.0)."""
    if raw_val is None or isinstance(raw_val, bool):
        return None
    if isinstance(raw_val, float) and not math.isfinite(raw_val):
        return None
    try:
        dec = abs(Decimal(repr(raw_val) if isinstance(raw_val, float) else str(raw_val)))
    except (InvalidOperation, ValueError):
        return None
    if not dec.is_finite() or dec <= 0:
        return None
    quant = dec.quantize(PAISE_QUANT, rounding=ROUND_HALF_UP)
    paise = int((quant * 100).to_integral_value(rounding=ROUND_HALF_UP))
    return paise if paise >= 1 else None


def _clean_optional_quantity(raw_qty: Any) -> Optional[float]:
    if raw_qty is None or isinstance(raw_qty, bool):
        return None
    try:
        val = float(raw_qty)
    except (TypeError, ValueError):
        return None
    if not math.isfinite(val) or val <= 0 or val > 10000:
        return None
    return round(val, 3)


def _normalize_currency(raw_currency: Optional[str]) -> Optional[str]:
    if not raw_currency or not str(raw_currency).strip():
        return None
    cleaned = str(raw_currency).strip().upper()
    if cleaned in {"RS", "RS.", "₹", "INR", "RUPEES", "RUPEE"}:
        return "INR"
    if re.match(r"^[A-Z]{3}$", cleaned):
        return cleaned
    return None


def normalize_merchant_key(merchant: Optional[str]) -> str:
    """Canonical lowercase alphanumeric key for duplicate receipt matching."""
    if not merchant:
        return ""
    return re.sub(r"[^a-z0-9]+", "", merchant.lower())


def reconcile_receipt(
    extracted: ExtractedReceiptSchema,
    *,
    allowed_categories: Sequence[str],
    doc_ai_status: str = "completed",
    was_trimmed: bool = False,
    reference_date: Optional[date] = None,
) -> Dict[str, Any]:
    """Deterministically validate & reconcile extracted receipt figures using integer paise.

    - Treats explicitly printed grand_total as primary evidence (never invents missing totals).
    - Checks qty * unit_price vs line_total per item.
    - Handles both tax-exclusive (subtotal + tax - discount) and tax-inclusive
      (subtotal - discount, GST breakup already inside item rates) without double-adding GST.
    - Surfaces structured warning codes for human review.
    """
    ref_today = today_ist(reference_date)
    period = build_period_info(ref_today)
    warnings: List[Dict[str, Any]] = []

    def add_warning(code: str, severity: str = "warning", details: Optional[Dict[str, Any]] = None) -> None:
        if any(w["code"] == code for w in warnings):
            return
        entry: Dict[str, Any] = {"code": code, "severity": severity}
        if details:
            entry["details"] = details
        warnings.append(entry)

    is_partial = doc_ai_status == "partially_completed"
    if is_partial:
        add_warning("PARTIAL_OCR_RESULT", severity="warning")

    if not extracted.confident:
        add_warning("LOW_EXTRACTION_CONFIDENCE", severity="warning")

    # 1. Merchant & Category & Currency
    clean_merchant = " ".join((extracted.merchant or "").strip().split()) or None
    if clean_merchant is None:
        add_warning("MISSING_MERCHANT", severity="warning")

    clean_category = validate_category(
        extracted.category, allowed_categories, strict=False, fallback="Shopping"
    )
    currency = _normalize_currency(extracted.currency)
    if currency and currency != "INR":
        add_warning("NON_INR_CURRENCY", severity="warning", details={"currency": currency})

    # 2. Date validation (keep unknown date explicitly flagged instead of pretending it was printed)
    date_detected = False
    validated_date: Optional[str] = None
    if extracted.date and extracted.date.strip():
        try:
            validated_date = validate_iso_date(
                extracted.date.strip(), reference_date=ref_today, allow_fallback=False
            )
            date_detected = True
        except ValidationError:
            validated_date = None
            date_detected = False

    if not date_detected:
        add_warning("MISSING_DATE", severity="info")

    suggested_date = validated_date or ref_today.isoformat()
    in_active_month = is_date_in_period(suggested_date, period)
    if date_detected and not in_active_month:
        add_warning(
            "PREVIOUS_MONTH_RECEIPT",
            severity="info",
            details={"receipt_date": suggested_date, "active_month_start": period["month_start"]},
        )

    # 3. Line items validation & unambiguous qty * unit_price vs line_total check
    normalized_items: List[Dict[str, Any]] = []
    items_sum_paise = 0
    all_items_have_totals = True
    line_mismatch_count = 0

    for idx, raw_item in enumerate(extracted.items):
        name = " ".join((raw_item.name or "").strip().split())
        if not name:
            continue

        qty = _clean_optional_quantity(raw_item.quantity)
        unit_p = _optional_non_negative_paise(raw_item.unit_price)
        line_p = _optional_non_negative_paise(raw_item.line_total)
        item_mismatch = False

        if qty is not None and unit_p is not None and line_p is not None:
            expected_p = int(
                (Decimal(str(qty)) * Decimal(unit_p)).quantize(
                    Decimal("1"), rounding=ROUND_HALF_UP
                )
            )
            if abs(expected_p - line_p) > LINE_ITEM_TOLERANCE_PAISE:
                item_mismatch = True
                line_mismatch_count += 1
            effective_p: Optional[int] = line_p
        elif line_p is not None:
            effective_p = line_p
            if qty == 1.0 and unit_p is None:
                unit_p = line_p
        elif qty is not None and unit_p is not None:
            effective_p = int(
                (Decimal(str(qty)) * Decimal(unit_p)).quantize(
                    Decimal("1"), rounding=ROUND_HALF_UP
                )
            )
            line_p = effective_p
        elif unit_p is not None:
            # Quantity unknown and line_total unknown: treat single unit price as effective total
            effective_p = unit_p
            line_p = unit_p
        else:
            effective_p = None
            all_items_have_totals = False

        if effective_p is not None and effective_p > 0:
            items_sum_paise += effective_p

        normalized_items.append(
            {
                "position": idx,
                "name": name[:200],
                "quantity": qty,
                "unit_price": paise_to_rupees(unit_p) if unit_p is not None else None,
                "line_total": paise_to_rupees(line_p) if line_p is not None else None,
                "mismatch": item_mismatch,
            }
        )

    if line_mismatch_count > 0:
        add_warning(
            "LINE_ITEM_MATH_MISMATCH",
            severity="warning",
            details={"mismatch_count": line_mismatch_count},
        )

    # 4. Subtotal, Tax, Discount, and Grand Total reconciliation
    subtotal_paise = _optional_positive_paise(extracted.subtotal)
    tax_paise = _optional_non_negative_paise(extracted.tax_total)
    discount_paise = _optional_discount_paise(extracted.discount_total)
    grand_total_paise = _optional_positive_paise(extracted.grand_total)

    items_sum_opt: Optional[int] = items_sum_paise if (normalized_items and items_sum_paise > 0) else None

    if (
        not was_trimmed
        and subtotal_paise is not None
        and items_sum_opt is not None
        and all_items_have_totals
    ):
        if abs(subtotal_paise - items_sum_opt) > SUBTOTAL_TOLERANCE_PAISE:
            add_warning(
                "SUBTOTAL_ITEMS_MISMATCH",
                severity="warning",
                details={
                    "subtotal": paise_to_rupees(subtotal_paise),
                    "items_sum": paise_to_rupees(items_sum_opt),
                },
            )

    tax_val = tax_paise or 0
    disc_val = discount_paise or 0
    base_paise = subtotal_paise if subtotal_paise is not None else items_sum_opt

    tax_mode: str = "unknown"
    reconciliation_status: str = "needs_review"

    if grand_total_paise is None:
        # NEVER silently invent a missing grand total!
        add_warning(
            "MISSING_GRAND_TOTAL",
            severity="error",
            details={
                "items_sum": paise_to_rupees(items_sum_opt) if items_sum_opt is not None else None,
            },
        )
        reconciliation_status = "missing_total"
        if extracted.tax_inclusive is True:
            tax_mode = "tax_inclusive"
        elif extracted.tax_inclusive is False:
            tax_mode = "tax_exclusive"
        elif tax_val == 0 and tax_paise is not None:
            tax_mode = "no_tax"
    elif base_paise is None:
        # Only grand total is printed (e.g. simple thermal slip without itemized breakdown)
        reconciliation_status = "matched" if not is_partial else "needs_review"
        if extracted.tax_inclusive is True:
            tax_mode = "tax_inclusive"
        elif extracted.tax_inclusive is False:
            tax_mode = "tax_exclusive"
        elif tax_val == 0:
            tax_mode = "no_tax"
    else:
        # Test valid Indian billing models without double-adding GST or assuming tax-exclusive
        expected_exclusive = max(0, base_paise + tax_val - disc_val)
        expected_inclusive = max(0, base_paise - disc_val)
        # Case where subtotal was already printed net of discount, then tax added on top
        expected_subtotal_plus_tax = (
            max(0, subtotal_paise + tax_val) if subtotal_paise is not None else None
        )
        # Case where subtotal was already printed net of discount AND tax-inclusive
        expected_subtotal_only = subtotal_paise if subtotal_paise is not None else None

        matches_exclusive = abs(expected_exclusive - grand_total_paise) <= GRAND_TOTAL_TOLERANCE_PAISE
        matches_inclusive = abs(expected_inclusive - grand_total_paise) <= GRAND_TOTAL_TOLERANCE_PAISE
        matches_sub_plus_tax = (
            expected_subtotal_plus_tax is not None
            and abs(expected_subtotal_plus_tax - grand_total_paise) <= GRAND_TOTAL_TOLERANCE_PAISE
        )
        matches_sub_only = (
            expected_subtotal_only is not None
            and abs(expected_subtotal_only - grand_total_paise) <= GRAND_TOTAL_TOLERANCE_PAISE
        )

        # Also check items_sum directly when subtotal differed from items_sum
        matches_items_exclusive = (
            items_sum_opt is not None
            and abs(max(0, items_sum_opt + tax_val - disc_val) - grand_total_paise)
            <= GRAND_TOTAL_TOLERANCE_PAISE
        )
        matches_items_inclusive = (
            items_sum_opt is not None
            and abs(max(0, items_sum_opt - disc_val) - grand_total_paise)
            <= GRAND_TOTAL_TOLERANCE_PAISE
        )

        if tax_val > 0:
            if matches_inclusive or matches_items_inclusive or (disc_val > 0 and matches_sub_only):
                tax_mode = "tax_inclusive"
                reconciliation_status = "matched"
            elif matches_exclusive or matches_items_exclusive or (disc_val > 0 and matches_sub_plus_tax):
                tax_mode = "tax_exclusive"
                reconciliation_status = "matched"
            else:
                tax_mode = (
                    "tax_inclusive"
                    if extracted.tax_inclusive is True
                    else ("tax_exclusive" if extracted.tax_inclusive is False else "unknown")
                )
                reconciliation_status = "mismatch"
                add_warning(
                    "TOTAL_MISMATCH",
                    severity="warning",
                    details={
                        "printed_total": paise_to_rupees(grand_total_paise),
                        "expected_exclusive": paise_to_rupees(expected_exclusive),
                        "expected_inclusive": paise_to_rupees(expected_inclusive),
                        "items_sum": paise_to_rupees(items_sum_opt) if items_sum_opt is not None else None,
                    },
                )
        else:
            tax_mode = "tax_inclusive" if extracted.tax_inclusive is True else "no_tax"
            if matches_inclusive or matches_items_inclusive or (disc_val > 0 and matches_sub_only):
                reconciliation_status = "matched"
            else:
                reconciliation_status = "mismatch"
                add_warning(
                    "TOTAL_MISMATCH",
                    severity="warning",
                    details={
                        "printed_total": paise_to_rupees(grand_total_paise),
                        "expected_total": paise_to_rupees(expected_inclusive),
                        "items_sum": paise_to_rupees(items_sum_opt) if items_sum_opt is not None else None,
                    },
                )

    if is_partial and reconciliation_status == "matched":
        reconciliation_status = "needs_review"

    clean_notes = " ".join((extracted.notes or "").strip().split())
    if not clean_notes and normalized_items:
        clean_notes = ", ".join(item["name"] for item in normalized_items[:4])

    return {
        "extracted": {
            "merchant": clean_merchant,
            "date": validated_date,
            "suggested_date": suggested_date,
            "date_detected": date_detected,
            "category": clean_category,
            "currency": currency,
            "subtotal": paise_to_rupees(subtotal_paise) if subtotal_paise is not None else None,
            "tax_total": paise_to_rupees(tax_paise) if tax_paise is not None else None,
            "discount_total": paise_to_rupees(discount_paise) if discount_paise is not None else None,
            "grand_total": paise_to_rupees(grand_total_paise) if grand_total_paise is not None else None,
            "items_sum": paise_to_rupees(items_sum_opt) if items_sum_opt is not None else None,
            "tax_mode": tax_mode,
            "notes": clean_notes[:500],
            "items": normalized_items,
        },
        "reconciliation": {
            "status": reconciliation_status,
            "tax_mode": tax_mode,
            "warnings": warnings,
            "requires_total_input": grand_total_paise is None,
            "has_warnings": len(warnings) > 0,
            "was_long_receipt_windowed": was_trimmed,
        },
        "in_active_month": in_active_month,
    }


def validate_confirmed_receipt_items(raw_items: Sequence[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """Validate structured receipt items submitted during confirmation."""
    cleaned: List[Dict[str, Any]] = []
    for idx, item in enumerate(raw_items[:200]):
        name = " ".join(str(item.get("name") or "").strip().split())
        if not name:
            continue
        qty = _clean_optional_quantity(item.get("quantity"))
        unit_p = _optional_non_negative_paise(item.get("unit_price"))
        line_p = _optional_non_negative_paise(item.get("line_total"))
        mismatch = bool(item.get("mismatch", False))
        cleaned.append(
            {
                "position": idx,
                "name": name[:200],
                "quantity": qty,
                "unit_price": paise_to_rupees(unit_p) if unit_p is not None else None,
                "line_total": paise_to_rupees(line_p) if line_p is not None else None,
                "mismatch": mismatch,
            }
        )
    return cleaned
