"""Pure financial accounting, Asia/Kolkata calendar math, and monetary validation for HisabVoice.

Uses integer paise (1 INR = 100 paise) and Decimal arithmetic to eliminate floating-point
drift across monthly totals, averages, projections, category percentages, and impulse checks.
"""

from __future__ import annotations

import math
import re
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
from typing import Any, Dict, Iterable, List, Optional, Sequence, Tuple
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

try:
    IST = ZoneInfo("Asia/Kolkata")
except ZoneInfoNotFoundError:
    # India Standard Time is permanently UTC+05:30 with no daylight saving transitions.
    IST = timezone(timedelta(hours=5, minutes=30), name="Asia/Kolkata")

ISO_DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
MIN_VALID_DATE = date(2000, 1, 1)
MAX_FUTURE_DAYS = 365
MAX_AMOUNT_INR = Decimal("1000000000")  # ₹100 crore upper sanity bound
PAISE_QUANT = Decimal("0.01")

# Unicode zero codepoints for all 10 supported Indic numeral scripts + fullwidth digits
_INDIC_DIGIT_STARTS = (
    0x0966,  # Devanagari ०-९
    0x09E6,  # Bengali ০-৯
    0x0A66,  # Gurmukhi ੦-੯
    0x0AE6,  # Gujarati ૦-૯
    0x0B66,  # Odia ୦-୯
    0x0BE6,  # Tamil ௦-௯
    0x0C66,  # Telugu ౦-౯
    0x0CE6,  # Kannada ೦-೯
    0x0D66,  # Malayalam ൦-൯
    0xFF10,  # Fullwidth ０-９
)


def normalize_indic_digits(text: str) -> str:
    """Convert native Indic script numerals (e.g. '४२०.५०', '৪২০') into ASCII digits."""
    out: List[str] = []
    for ch in text:
        cp = ord(ch)
        mapped = ch
        for start in _INDIC_DIGIT_STARTS:
            if start <= cp <= start + 9:
                mapped = chr(ord("0") + (cp - start))
                break
        out.append(mapped)
    return "".join(out)


class ValidationError(ValueError):
    """Domain validation error convertible cleanly to HTTP 422."""


def today_ist(reference_date: Optional[date] = None) -> date:
    """Return today's date in Asia/Kolkata (or explicit test reference date)."""
    if reference_date is not None:
        return reference_date
    return datetime.now(IST).date()


def month_bounds(year: int, month: int) -> Tuple[date, date]:
    """Return explicit half-open [month_start, next_month_start) calendar boundaries."""
    if not (1 <= month <= 12):
        raise ValidationError(f"Invalid month: {month}")
    start = date(year, month, 1)
    if month == 12:
        next_start = date(year + 1, 1, 1)
    else:
        next_start = date(year, month + 1, 1)
    return start, next_start


def build_period_info(reference_date: Optional[date] = None) -> Dict[str, Any]:
    """Build canonical IST active-month metadata shared by backend and frontend."""
    ref = today_ist(reference_date)
    start, next_start = month_bounds(ref.year, ref.month)
    days_in_month = (next_start - start).days
    current_day = ref.day
    days_remaining = max(1, days_in_month - current_day + 1)

    return {
        "timezone": "Asia/Kolkata",
        "year": ref.year,
        "month": ref.month,
        "month_start": start.isoformat(),
        "next_month_start": next_start.isoformat(),
        "today": ref.isoformat(),
        "current_day": current_day,
        "days_in_month": days_in_month,
        "days_remaining": days_remaining,
        "reset_year": next_start.year,
        "reset_month": next_start.month,
        "reset_day": next_start.day,
    }


def is_date_in_period(iso_date: str, period: Dict[str, Any]) -> bool:
    """Check whether a YYYY-MM-DD date belongs to [month_start, next_month_start)."""
    return period["month_start"] <= iso_date < period["next_month_start"]


def to_paise(
    raw_value: Any,
    *,
    field_name: str = "amount",
    max_inr: Decimal = MAX_AMOUNT_INR,
) -> int:
    """Parse and strictly validate a positive rupee value into exact integer paise.

    Rejects None, booleans, NaN, Infinity, <= 0, malformed strings, excessive values,
    and sub-paisa positive numbers that would accidentally round to zero.
    """
    if raw_value is None or isinstance(raw_value, bool):
        raise ValidationError(f"Invalid {field_name}: must be a positive rupee number.")

    if isinstance(raw_value, float):
        if not math.isfinite(raw_value):
            raise ValidationError(f"Invalid {field_name}: must be finite.")
        dec_str = repr(raw_value)
    elif isinstance(raw_value, int):
        dec_str = str(raw_value)
    elif isinstance(raw_value, Decimal):
        if not raw_value.is_finite():
            raise ValidationError(f"Invalid {field_name}: must be finite.")
        dec_str = str(raw_value)
    elif isinstance(raw_value, str):
        cleaned = (
            normalize_indic_digits(raw_value)
            .strip()
            .replace(",", "")
            .replace("₹", "")
            .strip()
        )
        if not cleaned:
            raise ValidationError(f"Invalid {field_name}: cannot be empty.")
        dec_str = cleaned
    else:
        raise ValidationError(f"Invalid {field_name}: unsupported type.")

    try:
        dec = Decimal(dec_str)
    except InvalidOperation as exc:
        raise ValidationError(f"Malformed {field_name}: '{raw_value}'.") from exc

    if not dec.is_finite():
        raise ValidationError(f"Invalid {field_name}: must be finite.")
    if dec <= 0:
        raise ValidationError(f"Invalid {field_name}: must be greater than zero.")
    if dec > max_inr:
        raise ValidationError(
            f"Invalid {field_name}: exceeds maximum allowed value of ₹{max_inr:,}."
        )

    quantized = dec.quantize(PAISE_QUANT, rounding=ROUND_HALF_UP)
    paise = int((quantized * 100).to_integral_value(rounding=ROUND_HALF_UP))
    if paise < 1:
        raise ValidationError(
            f"Invalid {field_name}: amount is too small and rounds to ₹0.00."
        )
    return paise


def paise_to_rupees(paise: int) -> float:
    """Convert integer paise cleanly into a 2-decimal rupee float for JSON/SQLite."""
    return float((Decimal(paise) / Decimal(100)).quantize(PAISE_QUANT, rounding=ROUND_HALF_UP))


def row_amount_to_paise(raw_value: Any) -> int:
    """Read an existing SQLite REAL amount into integer paise without failing on legacy rows."""
    try:
        dec = Decimal(str(raw_value))
        if not dec.is_finite():
            return 0
        quantized = dec.quantize(PAISE_QUANT, rounding=ROUND_HALF_UP)
        return int((quantized * 100).to_integral_value(rounding=ROUND_HALF_UP))
    except (InvalidOperation, ValueError, TypeError):
        return 0


def validate_iso_date(
    raw_date: Optional[str],
    *,
    reference_date: Optional[date] = None,
    allow_fallback: bool = False,
) -> str:
    """Validate strict YYYY-MM-DD calendar dates (including leap years and bounds)."""
    ref = today_ist(reference_date)
    if raw_date is None or (isinstance(raw_date, str) and not raw_date.strip()):
        if allow_fallback:
            return ref.isoformat()
        raise ValidationError("Invalid date: date cannot be empty (expected YYYY-MM-DD).")

    if not isinstance(raw_date, str):
        if allow_fallback:
            return ref.isoformat()
        raise ValidationError("Invalid date: expected YYYY-MM-DD string.")

    cleaned = raw_date.strip()
    if not ISO_DATE_RE.match(cleaned):
        if allow_fallback:
            return ref.isoformat()
        raise ValidationError(f"Invalid date format '{cleaned}': expected YYYY-MM-DD.")

    try:
        parsed = date.fromisoformat(cleaned)
    except ValueError as exc:
        if allow_fallback:
            return ref.isoformat()
        raise ValidationError(f"Invalid calendar date '{cleaned}'.") from exc

    max_date = ref + timedelta(days=MAX_FUTURE_DAYS)
    if parsed < MIN_VALID_DATE or parsed > max_date:
        if allow_fallback:
            return ref.isoformat()
        raise ValidationError(
            f"Date '{cleaned}' is outside supported range ({MIN_VALID_DATE.isoformat()} to {max_date.isoformat()})."
        )

    return parsed.isoformat()


def validate_merchant(raw_merchant: Any) -> str:
    """Strip and collapse whitespace; reject empty or overly long merchant names."""
    if not isinstance(raw_merchant, str):
        raise ValidationError("Merchant name must be a non-empty string.")
    cleaned = " ".join(raw_merchant.strip().split())
    if not cleaned:
        raise ValidationError("Merchant name cannot be empty or whitespace.")
    if len(cleaned) > 200:
        raise ValidationError("Merchant name must be 200 characters or fewer.")
    return cleaned


def validate_notes(raw_notes: Any) -> str:
    """Clean optional notes safely."""
    if raw_notes is None:
        return ""
    if not isinstance(raw_notes, str):
        raise ValidationError("Notes must be text.")
    cleaned = " ".join(raw_notes.strip().split())
    if len(cleaned) > 500:
        raise ValidationError("Notes must be 500 characters or fewer.")
    return cleaned


def validate_category(
    raw_category: Optional[str],
    allowed_categories: Sequence[str],
    *,
    strict: bool = False,
    fallback: str = "Other",
) -> str:
    """Match category case-insensitively; raise ValidationError in strict mode."""
    if raw_category is None or not str(raw_category).strip():
        if strict:
            raise ValidationError("Category cannot be empty.")
        return fallback

    cleaned = " ".join(str(raw_category).strip().split())
    lookup = {c.lower(): c for c in allowed_categories}
    matched = lookup.get(cleaned.lower())
    if matched:
        return matched

    if strict:
        raise ValidationError(
            f"Invalid category '{cleaned}'. Allowed: {', '.join(allowed_categories)}."
        )
    return fallback


def compute_monthly_metrics(
    budget_paise: int,
    month_transactions: Iterable[Dict[str, Any]],
    all_time_transaction_count: int,
    period: Dict[str, Any],
) -> Dict[str, Any]:
    """Compute exact current-month financial metrics using integer paise and Decimal."""
    txns = list(month_transactions)
    total_spent_paise = sum(row_amount_to_paise(t["amount"]) for t in txns)
    remaining_paise = budget_paise - total_spent_paise

    dec_budget = Decimal(budget_paise)
    dec_spent = Decimal(total_spent_paise)
    dec_remaining = Decimal(remaining_paise)

    if budget_paise > 0:
        spent_percent = float(
            ((dec_spent / dec_budget) * Decimal(100)).quantize(
                Decimal("0.1"), rounding=ROUND_HALF_UP
            )
        )
        clamped_fill = max(Decimal(0), min(Decimal(1), dec_remaining / dec_budget))
        gullak_fill_percent = float(
            (clamped_fill * Decimal(100)).quantize(Decimal("0.1"), rounding=ROUND_HALF_UP)
        )
    else:
        spent_percent = 0.0
        gullak_fill_percent = 0.0

    txn_count = len(txns)
    if txn_count > 0:
        avg_paise = int(
            (dec_spent / Decimal(txn_count)).quantize(Decimal("1"), rounding=ROUND_HALF_UP)
        )
    else:
        avg_paise = 0

    days_remaining = max(1, int(period["days_remaining"]))
    if remaining_paise > 0:
        daily_safe_paise = int(
            (dec_remaining / Decimal(days_remaining)).quantize(
                Decimal("1"), rounding=ROUND_HALF_UP
            )
        )
    else:
        daily_safe_paise = 0

    current_day = max(1, int(period["current_day"]))
    days_in_month = max(1, int(period["days_in_month"]))
    projected_spend_paise = int(
        ((dec_spent / Decimal(current_day)) * Decimal(days_in_month)).quantize(
            Decimal("1"), rounding=ROUND_HALF_UP
        )
    )
    projected_left_paise = max(0, budget_paise - projected_spend_paise)

    if remaining_paise < 0:
        budget_status = "over_budget"
    elif remaining_paise == 0:
        budget_status = "exhausted"
    elif spent_percent >= 85.0:
        budget_status = "low_headroom"
    elif spent_percent >= 55.0:
        budget_status = "watch_pace"
    else:
        budget_status = "on_track"

    cat_map: Dict[str, Dict[str, Any]] = {}
    for t in txns:
        cat = str(t["category"])
        amt_paise = row_amount_to_paise(t["amount"])
        if cat not in cat_map:
            cat_map[cat] = {"category": cat, "amount_paise": 0, "count": 0}
        cat_map[cat]["amount_paise"] += amt_paise
        cat_map[cat]["count"] += 1

    sorted_cats = sorted(cat_map.values(), key=lambda c: c["amount_paise"], reverse=True)
    category_breakdown: List[Dict[str, Any]] = []
    for item in sorted_cats:
        pct = (
            float(
                ((Decimal(item["amount_paise"]) / dec_spent) * Decimal(100)).quantize(
                    Decimal("0.1"), rounding=ROUND_HALF_UP
                )
            )
            if total_spent_paise > 0
            else 0.0
        )
        category_breakdown.append(
            {
                "category": item["category"],
                "amount": paise_to_rupees(item["amount_paise"]),
                "count": item["count"],
                "percent": pct,
            }
        )

    historical_count = max(0, all_time_transaction_count - txn_count)

    return {
        "monthly_budget": paise_to_rupees(budget_paise),
        "total_spent": paise_to_rupees(total_spent_paise),
        "remaining_budget": paise_to_rupees(remaining_paise),
        "spent_percent": spent_percent,
        "budget_status": budget_status,
        "daily_safe_allowance": paise_to_rupees(daily_safe_paise),
        "avg_transaction_amount": paise_to_rupees(avg_paise),
        "gullak_fill_percent": gullak_fill_percent,
        "projected_month_end_spend": paise_to_rupees(projected_spend_paise),
        "projected_month_end_left": paise_to_rupees(projected_left_paise),
        "transaction_count": txn_count,
        "all_time_transaction_count": all_time_transaction_count,
        "historical_transaction_count": historical_count,
        "category_breakdown": category_breakdown,
        "period": period,
    }


def compute_impulse_metrics(
    price_paise: int,
    remaining_paise: int,
    budget_paise: int,
    days_remaining: int = 1,
) -> Dict[str, Any]:
    """Compute exact Impulse Oracle ratios and daily consequences without artificial 999% sentinels."""
    remaining_after_paise = remaining_paise - price_paise
    dec_price = Decimal(price_paise)
    safe_days = max(1, int(days_remaining))

    monthly_budget_pct = (
        float(
            ((dec_price / Decimal(budget_paise)) * Decimal(100)).quantize(
                Decimal("0.1"), rounding=ROUND_HALF_UP
            )
        )
        if budget_paise > 0
        else 0.0
    )

    if remaining_paise < 0:
        budget_share_status = "over_budget"
        budget_percent: Optional[float] = None
    elif remaining_paise == 0:
        budget_share_status = "budget_exhausted"
        budget_percent = None
    else:
        budget_percent = float(
            ((dec_price / Decimal(remaining_paise)) * Decimal(100)).quantize(
                Decimal("0.1"), rounding=ROUND_HALF_UP
            )
        )
        budget_share_status = (
            "exceeds_remaining" if price_paise > remaining_paise else "within_remaining"
        )

    daily_safe_before_paise = (
        int(
            (Decimal(remaining_paise) / Decimal(safe_days)).quantize(
                Decimal("1"), rounding=ROUND_HALF_UP
            )
        )
        if remaining_paise > 0
        else 0
    )
    daily_safe_after_paise = (
        int(
            (Decimal(remaining_after_paise) / Decimal(safe_days)).quantize(
                Decimal("1"), rounding=ROUND_HALF_UP
            )
        )
        if remaining_after_paise > 0
        else 0
    )
    equivalent_safe_days: Optional[float] = (
        float(
            (dec_price / Decimal(daily_safe_before_paise)).quantize(
                Decimal("0.1"), rounding=ROUND_HALF_UP
            )
        )
        if daily_safe_before_paise > 0
        else None
    )
    exceeds_budget = remaining_paise <= 0 or price_paise > remaining_paise

    return {
        "budget_percent": budget_percent,
        "budget_share_status": budget_share_status,
        "monthly_budget_percent": monthly_budget_pct,
        "remaining_after": paise_to_rupees(remaining_after_paise),
        "daily_safe_before": paise_to_rupees(daily_safe_before_paise),
        "daily_safe_after": paise_to_rupees(daily_safe_after_paise),
        "equivalent_safe_days": equivalent_safe_days,
        "exceeds_budget": exceeds_budget,
        "days_remaining": safe_days,
    }
