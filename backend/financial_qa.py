"""Deterministic financial Q&A, conversational expense correction, impulse guardrails,
and revision-aware Voice Coach analytics for HisabVoice (Phase 7).

Design principles:
- Strict allowlisted query schemas (zero arbitrary model-generated SQL).
- Parameterized, session-scoped SQLite queries across 100% of matching rows (no 25-row cap).
- Exact integer-paise arithmetic via backend.accounting (zero float drift).
- Honest handling of empty comparison periods, unsupported questions, and ambiguous targets.
"""

from __future__ import annotations

import hashlib
import re
import sqlite3
import time
from datetime import date, timedelta
from decimal import Decimal, ROUND_HALF_UP
from typing import Any, Dict, List, Literal, Optional, Sequence, Tuple

from pydantic import BaseModel, Field, model_validator

try:
    from backend.accounting import (
        ValidationError,
        build_period_info,
        compute_monthly_metrics,
        month_bounds,
        paise_to_rupees,
        row_amount_to_paise,
        to_paise,
        today_ist,
        validate_category,
        validate_iso_date,
        validate_merchant,
        validate_notes,
    )
except ImportError:
    from accounting import (
        ValidationError,
        build_period_info,
        compute_monthly_metrics,
        month_bounds,
        paise_to_rupees,
        row_amount_to_paise,
        to_paise,
        today_ist,
        validate_category,
        validate_iso_date,
        validate_merchant,
        validate_notes,
    )

# ---------------------------------------------------------------------------
# Strict Allowlisted Schemas (Model -> Validated Parameters -> Deterministic SQL)
# ---------------------------------------------------------------------------
QueryType = Literal[
    "total_spend",
    "category_spend",
    "merchant_spend",
    "biggest_expense",
    "top_category",
    "remaining_budget",
    "daily_safe_allowance",
    "compare_months",
    "unsupported",
]

QueryPeriod = Literal[
    "this_month",
    "last_month",
    "today",
    "yesterday",
    "last_7_days",
    "all_time",
    "specific_date",
]


class FinancialQuerySchema(BaseModel):
    query_type: QueryType = Field(
        ...,
        description="Allowlisted financial aggregation type; use 'unsupported' for out-of-scope questions.",
    )
    period: QueryPeriod = Field(
        "this_month",
        description="Allowlisted time period for the query.",
    )
    specific_date: Optional[str] = Field(
        None,
        max_length=16,
        description="ISO YYYY-MM-DD ONLY when period=='specific_date', else null.",
    )
    category: Optional[str] = Field(
        None,
        max_length=64,
        description="Canonical expense category if asked about a specific category, else null.",
    )
    merchant: Optional[str] = Field(
        None,
        max_length=80,
        description="Merchant or brand substring (e.g. 'Swiggy', 'Zepto', 'Uber') if asked, else null.",
    )
    clarification_needed: bool = Field(
        False,
        description="True if the question is too ambiguous or out of scope to answer accurately from the ledger.",
    )


class ExpenseCorrectionSchema(BaseModel):
    target_hint: Optional[str] = Field(
        None,
        max_length=100,
        description="Merchant or category mentioned to identify which expense to edit (e.g. 'auto', 'Swiggy'), or null if referring implicitly to the last expense.",
    )
    refers_to_latest: bool = Field(
        True,
        description="True when the user is correcting the just-logged/most recent expense (e.g. 'No, it was 120 rupees').",
    )
    new_amount: Optional[float] = Field(
        None,
        description="Corrected rupee amount if stated, else null.",
    )
    new_merchant: Optional[str] = Field(
        None,
        max_length=200,
        description="Corrected merchant name if stated, else null.",
    )
    new_category: Optional[str] = Field(
        None,
        max_length=64,
        description="Corrected canonical category if stated, else null.",
    )
    new_date: Optional[str] = Field(
        None,
        max_length=16,
        description="Corrected YYYY-MM-DD date if stated, else null.",
    )
    new_notes: Optional[str] = Field(
        None,
        max_length=500,
        description="Corrected note if stated, else null.",
    )
    confident: bool = Field(
        True,
        description="False if no valid correction change could be understood.",
    )

    @model_validator(mode="before")
    @classmethod
    def _normalize_aliases(cls, data: Any) -> Any:
        if not isinstance(data, dict):
            return data
        out = dict(data)
        alias_map = {
            "new_amount": ("amount", "corrected_amount", "updated_amount"),
            "new_merchant": ("merchant", "corrected_merchant", "updated_merchant"),
            "new_category": ("category", "corrected_category", "updated_category"),
            "new_date": ("date", "corrected_date", "updated_date"),
            "new_notes": ("notes", "corrected_notes", "updated_notes"),
        }
        for canonical, aliases in alias_map.items():
            if out.get(canonical) is None:
                for alias in aliases:
                    if out.get(alias) is not None:
                        out[canonical] = out[alias]
                        break
        return out


class PurchaseQuerySchema(BaseModel):
    item: Optional[str] = Field(
        None,
        max_length=200,
        description="Item or purchase being considered (e.g. 'Running shoes', 'AirPods').",
    )
    price: Optional[float] = Field(
        None,
        description="Proposed purchase price in INR if clearly stated, else null.",
    )
    confident: bool = Field(True)


# ---------------------------------------------------------------------------
# Calendar Bounds & Parameterized Deterministic SQL Aggregations
# ---------------------------------------------------------------------------
def previous_month_bounds(reference_date: Optional[date] = None) -> Tuple[date, date]:
    ref = today_ist(reference_date)
    if ref.month == 1:
        return month_bounds(ref.year - 1, 12)
    return month_bounds(ref.year, ref.month - 1)


def resolve_period_range(
    period_key: QueryPeriod,
    *,
    specific_date: Optional[str] = None,
    reference_date: Optional[date] = None,
) -> Tuple[Optional[str], Optional[str], str]:
    """Return half-open [start_iso, end_exclusive_iso) and canonical period key."""
    ref = today_ist(reference_date)
    if period_key == "this_month":
        start, end_excl = month_bounds(ref.year, ref.month)
        return start.isoformat(), end_excl.isoformat(), "this_month"
    if period_key == "last_month":
        start, end_excl = previous_month_bounds(ref)
        return start.isoformat(), end_excl.isoformat(), "last_month"
    if period_key == "today":
        return ref.isoformat(), (ref + timedelta(days=1)).isoformat(), "today"
    if period_key == "yesterday":
        yest = ref - timedelta(days=1)
        return yest.isoformat(), ref.isoformat(), "yesterday"
    if period_key == "last_7_days":
        start = ref - timedelta(days=6)
        return start.isoformat(), (ref + timedelta(days=1)).isoformat(), "last_7_days"
    if period_key == "specific_date" and specific_date:
        try:
            iso = validate_iso_date(specific_date, reference_date=ref, allow_fallback=False)
            d_obj = date.fromisoformat(iso)
            return iso, (d_obj + timedelta(days=1)).isoformat(), "specific_date"
        except ValidationError:
            pass
    if period_key == "all_time":
        return None, None, "all_time"

    start, end_excl = month_bounds(ref.year, ref.month)
    return start.isoformat(), end_excl.isoformat(), "this_month"


def _query_session_rows(
    conn: sqlite3.Connection,
    *,
    session_id: str,
    start_iso: Optional[str] = None,
    end_excl_iso: Optional[str] = None,
    category: Optional[str] = None,
    merchant_query: Optional[str] = None,
) -> List[Dict[str, Any]]:
    """Execute strictly parameterized SQL over ALL matching rows in a session."""
    clauses = ["session_id = ?"]
    params: List[Any] = [session_id]

    if start_iso is not None:
        clauses.append("date >= ?")
        params.append(start_iso)
    if end_excl_iso is not None:
        clauses.append("date < ?")
        params.append(end_excl_iso)
    if category is not None:
        clauses.append("LOWER(category) = LOWER(?)")
        params.append(category)

    sql = f"""
        SELECT id, amount, category, merchant, date, notes, source, language
        FROM expenses
        WHERE {' AND '.join(clauses)}
        ORDER BY date DESC, id DESC
    """
    rows = [dict(r) for r in conn.execute(sql, params).fetchall()]

    if merchant_query:
        needle = merchant_query.strip().lower()
        needle_alnum = re.sub(r"[^a-z0-9]+", "", needle)
        filtered: List[Dict[str, Any]] = []
        for row in rows:
            hay_m = str(row["merchant"] or "").lower()
            hay_n = str(row["notes"] or "").lower()
            hay_alnum = re.sub(r"[^a-z0-9]+", "", hay_m)
            if needle in hay_m or needle in hay_n or (
                len(needle_alnum) >= 2 and needle_alnum in hay_alnum
            ):
                filtered.append(row)
        return filtered

    return rows


def execute_financial_query(
    conn: sqlite3.Connection,
    *,
    session_id: str,
    query: FinancialQuerySchema,
    budget_paise: int,
    allowed_categories: Sequence[str],
    reference_date: Optional[date] = None,
) -> Dict[str, Any]:
    """Run deterministic integer-paise aggregations for an allowlisted financial query."""
    ref = today_ist(reference_date)
    period_info = build_period_info(ref)

    if query.query_type == "unsupported" or query.clarification_needed:
        return {
            "supported": False,
            "query_type": "unsupported",
            "facts": {},
            "evidence": None,
        }

    # Normalize optional category filter strictly against allowlist
    clean_category: Optional[str] = None
    if query.category and query.category.strip():
        matched = validate_category(
            query.category, allowed_categories, strict=False, fallback=""
        )
        if matched:
            clean_category = matched

    clean_merchant: Optional[str] = None
    if query.merchant and query.merchant.strip():
        clean_merchant = " ".join(query.merchant.strip().split())[:80]

    # Guard invalid category_spend / merchant_spend lacking a filter
    if query.query_type == "category_spend" and not clean_category:
        # Downgrade to top_category or unsupported? Ask clarification if no category found
        return {
            "supported": False,
            "query_type": "unsupported",
            "facts": {},
            "evidence": None,
        }
    if query.query_type == "merchant_spend" and not clean_merchant:
        return {
            "supported": False,
            "query_type": "unsupported",
            "facts": {},
            "evidence": None,
        }

    # --- Special Case 1: Active-Month Budget & Daily Safe Allowance ---
    if query.query_type in {"remaining_budget", "daily_safe_allowance"}:
        month_rows = _query_session_rows(
            conn,
            session_id=session_id,
            start_iso=period_info["month_start"],
            end_excl_iso=period_info["next_month_start"],
        )
        all_count = int(
            conn.execute(
                "SELECT COUNT(*) FROM expenses WHERE session_id = ?", (session_id,)
            ).fetchone()[0]
        )
        metrics = compute_monthly_metrics(
            budget_paise=budget_paise,
            month_transactions=month_rows,
            all_time_transaction_count=all_count,
            period=period_info,
        )
        return {
            "supported": True,
            "query_type": query.query_type,
            "facts": {
                "query_type": query.query_type,
                "period": "this_month",
                "monthly_budget_inr": metrics["monthly_budget"],
                "total_spent_inr": metrics["total_spent"],
                "remaining_budget_inr": metrics["remaining_budget"],
                "spent_percent": metrics["spent_percent"],
                "budget_status": metrics["budget_status"],
                "daily_safe_allowance_inr": metrics["daily_safe_allowance"],
                "days_remaining": period_info["days_remaining"],
                "projected_month_end_left_inr": metrics["projected_month_end_left"],
                "transaction_count": metrics["transaction_count"],
            },
            "evidence": {
                "query_type": query.query_type,
                "count": metrics["transaction_count"],
                "period": "this_month",
                "category": None,
                "merchant": None,
            },
        }

    # --- Special Case 2: Compare This Month vs Last Month ---
    if query.query_type == "compare_months":
        prev_start, prev_end = previous_month_bounds(ref)
        curr_rows = _query_session_rows(
            conn,
            session_id=session_id,
            start_iso=period_info["month_start"],
            end_excl_iso=period_info["next_month_start"],
            category=clean_category,
            merchant_query=clean_merchant,
        )
        prev_rows = _query_session_rows(
            conn,
            session_id=session_id,
            start_iso=prev_start.isoformat(),
            end_excl_iso=prev_end.isoformat(),
            category=clean_category,
            merchant_query=clean_merchant,
        )
        curr_paise = sum(row_amount_to_paise(r["amount"]) for r in curr_rows)
        prev_paise = sum(row_amount_to_paise(r["amount"]) for r in prev_rows)
        delta_paise = curr_paise - prev_paise
        has_prev = len(prev_rows) > 0 and prev_paise > 0
        delta_pct: Optional[float] = (
            float(
                ((Decimal(delta_paise) / Decimal(prev_paise)) * Decimal(100)).quantize(
                    Decimal("0.1"), rounding=ROUND_HALF_UP
                )
            )
            if has_prev
            else None
        )

        return {
            "supported": True,
            "query_type": "compare_months",
            "facts": {
                "query_type": "compare_months",
                "this_month_range": f"{period_info['month_start']} to {period_info['today']}",
                "last_month_range": f"{prev_start.isoformat()} to {(prev_end - timedelta(days=1)).isoformat()}",
                "category_filter": clean_category,
                "merchant_filter": clean_merchant,
                "this_month_spent_inr": paise_to_rupees(curr_paise),
                "this_month_count": len(curr_rows),
                "last_month_spent_inr": paise_to_rupees(prev_paise),
                "last_month_count": len(prev_rows),
                "has_previous_month_data": has_prev,
                "delta_inr": paise_to_rupees(delta_paise),
                "delta_percent": delta_pct,
                "direction": (
                    "no_previous_data"
                    if not has_prev
                    else ("higher" if delta_paise > 0 else ("lower" if delta_paise < 0 else "same"))
                ),
            },
            "evidence": {
                "query_type": "compare_months",
                "count": len(curr_rows),
                "comparison_count": len(prev_rows),
                "period": "compare_months",
                "category": clean_category,
                "merchant": clean_merchant,
            },
        }

    # --- Standard Period Queries: total_spend, category_spend, merchant_spend, biggest_expense, top_category ---
    start_iso, end_excl_iso, norm_period = resolve_period_range(
        query.period,
        specific_date=query.specific_date,
        reference_date=ref,
    )
    rows = _query_session_rows(
        conn,
        session_id=session_id,
        start_iso=start_iso,
        end_excl_iso=end_excl_iso,
        category=clean_category,
        merchant_query=clean_merchant,
    )
    total_paise = sum(row_amount_to_paise(r["amount"]) for r in rows)
    txn_count = len(rows)

    if query.query_type == "biggest_expense":
        if txn_count == 0:
            biggest = None
        else:
            top_row = max(rows, key=lambda r: (row_amount_to_paise(r["amount"]), r["date"], r["id"]))
            biggest = {
                "merchant": top_row["merchant"],
                "category": top_row["category"],
                "amount_inr": paise_to_rupees(row_amount_to_paise(top_row["amount"])),
                "date": top_row["date"],
                "notes": top_row["notes"],
            }
        return {
            "supported": True,
            "query_type": "biggest_expense",
            "facts": {
                "query_type": "biggest_expense",
                "period": norm_period,
                "category_filter": clean_category,
                "merchant_filter": clean_merchant,
                "transaction_count": txn_count,
                "period_total_inr": paise_to_rupees(total_paise),
                "biggest_expense": biggest,
            },
            "evidence": {
                "query_type": "biggest_expense",
                "count": txn_count,
                "period": norm_period,
                "specific_date": query.specific_date if norm_period == "specific_date" else None,
                "category": clean_category,
                "merchant": clean_merchant,
            },
        }

    if query.query_type == "top_category":
        cat_totals: Dict[str, Dict[str, Any]] = {}
        for r in rows:
            cat = str(r["category"])
            p = row_amount_to_paise(r["amount"])
            if cat not in cat_totals:
                cat_totals[cat] = {"category": cat, "amount_paise": 0, "count": 0}
            cat_totals[cat]["amount_paise"] += p
            cat_totals[cat]["count"] += 1

        ranked = sorted(cat_totals.values(), key=lambda c: c["amount_paise"], reverse=True)
        top_cat = None
        if ranked and total_paise > 0:
            c0 = ranked[0]
            share = float(
                ((Decimal(c0["amount_paise"]) / Decimal(total_paise)) * Decimal(100)).quantize(
                    Decimal("0.1"), rounding=ROUND_HALF_UP
                )
            )
            top_cat = {
                "category": c0["category"],
                "amount_inr": paise_to_rupees(c0["amount_paise"]),
                "count": c0["count"],
                "share_percent": share,
            }
        return {
            "supported": True,
            "query_type": "top_category",
            "facts": {
                "query_type": "top_category",
                "period": norm_period,
                "transaction_count": txn_count,
                "period_total_inr": paise_to_rupees(total_paise),
                "top_category": top_cat,
                "categories_count": len(ranked),
            },
            "evidence": {
                "query_type": "top_category",
                "count": txn_count,
                "period": norm_period,
                "category": top_cat["category"] if top_cat else None,
                "merchant": None,
            },
        }

    # total_spend / category_spend / merchant_spend
    avg_paise = (
        int((Decimal(total_paise) / Decimal(txn_count)).quantize(Decimal("1"), rounding=ROUND_HALF_UP))
        if txn_count > 0
        else 0
    )
    matched_merchants = sorted({str(r["merchant"]) for r in rows})[:5]
    return {
        "supported": True,
        "query_type": query.query_type,
        "facts": {
            "query_type": query.query_type,
            "period": norm_period,
            "specific_date": query.specific_date if norm_period == "specific_date" else None,
            "category_filter": clean_category,
            "merchant_filter": clean_merchant,
            "total_spent_inr": paise_to_rupees(total_paise),
            "transaction_count": txn_count,
            "average_inr": paise_to_rupees(avg_paise),
            "matched_merchants": matched_merchants,
        },
        "evidence": {
            "query_type": query.query_type,
            "count": txn_count,
            "period": norm_period,
            "specific_date": query.specific_date if norm_period == "specific_date" else None,
            "category": clean_category,
            "merchant": clean_merchant,
        },
    }


# ---------------------------------------------------------------------------
# Safe Conversational Expense Correction Target Resolution (Session-Scoped)
# ---------------------------------------------------------------------------
def resolve_correction_target(
    conn: sqlite3.Connection,
    *,
    session_id: str,
    correction: ExpenseCorrectionSchema,
    last_logged_expense_id: Optional[int],
    allowed_categories: Sequence[str],
) -> Dict[str, Any]:
    """Resolve the single safe recent expense to correct, or request clarification if ambiguous.

    Strictly scoped to `session_id`; never inspects or modifies another session's rows.
    """
    recent_rows = [
        dict(r)
        for r in conn.execute(
            """
            SELECT * FROM expenses
            WHERE session_id = ?
            ORDER BY date DESC, id DESC
            LIMIT 8
            """,
            (session_id,),
        ).fetchall()
    ]
    if last_logged_expense_id is not None and not any(
        int(r["id"]) == last_logged_expense_id for r in recent_rows
    ):
        tracked = conn.execute(
            "SELECT * FROM expenses WHERE id = ? AND session_id = ?",
            (last_logged_expense_id, session_id),
        ).fetchone()
        if tracked:
            recent_rows.insert(0, dict(tracked))

    if not recent_rows:
        return {"status": "no_match", "target": None, "candidates": []}

    hint = " ".join((correction.target_hint or "").strip().split())
    if hint and hint.lower() not in {"last", "latest", "recent", "previous", "that", "it"}:
        hint_lower = hint.lower()
        hint_alnum = re.sub(r"[^a-z0-9]+", "", hint_lower)
        matched_cat = validate_category(hint, allowed_categories, strict=False, fallback="")

        matches: List[Dict[str, Any]] = []
        for row in recent_rows:
            m_low = str(row["merchant"] or "").lower()
            n_low = str(row["notes"] or "").lower()
            c_low = str(row["category"] or "").lower()
            m_alnum = re.sub(r"[^a-z0-9]+", "", m_low)
            if (
                hint_lower in m_low
                or hint_lower in n_low
                or (len(hint_alnum) >= 2 and hint_alnum in m_alnum)
                or (matched_cat and c_low == matched_cat.lower())
            ):
                matches.append(row)

        if len(matches) == 1:
            return {"status": "resolved", "target": matches[0], "candidates": matches}
        if len(matches) > 1:
            # If the user explicitly referred to their just-logged item AND it is in matches, pick it
            if correction.refers_to_latest and last_logged_expense_id is not None:
                for m in matches:
                    if int(m["id"]) == last_logged_expense_id:
                        return {"status": "resolved", "target": m, "candidates": matches}
            return {
                "status": "ambiguous",
                "target": None,
                "candidates": [
                    {
                        "id": int(m["id"]),
                        "merchant": m["merchant"],
                        "amount": float(m["amount"]),
                        "category": m["category"],
                        "date": m["date"],
                    }
                    for m in matches[:4]
                ],
            }
        # Hint named something not in recent expenses — ask user to clarify instead of guessing!
        return {"status": "no_match", "target": None, "candidates": []}

    # Implicit reference ("No, it was 120 rupees"): prefer tracked last_logged_expense_id in this session
    if last_logged_expense_id is not None:
        for row in recent_rows:
            if int(row["id"]) == last_logged_expense_id:
                return {"status": "resolved", "target": row, "candidates": [row]}

    # Otherwise safely target the single most recent expense in this session if refers_to_latest
    if correction.refers_to_latest:
        return {"status": "resolved", "target": recent_rows[0], "candidates": [recent_rows[0]]}

    return {
        "status": "ambiguous",
        "target": None,
        "candidates": [
            {
                "id": int(m["id"]),
                "merchant": m["merchant"],
                "amount": float(m["amount"]),
                "category": m["category"],
                "date": m["date"],
            }
            for m in recent_rows[:3]
        ],
    }


def apply_validated_correction_fields(
    original: Dict[str, Any],
    correction: ExpenseCorrectionSchema,
    *,
    allowed_categories: Sequence[str],
    reference_date: Optional[date] = None,
) -> Tuple[Dict[str, Any], Dict[str, Dict[str, Any]]]:
    """Validate proposed correction updates and return (next_fields, diff_changes)."""
    next_amount = float(original["amount"])
    next_merchant = str(original["merchant"])
    next_category = str(original["category"])
    next_date = str(original["date"])
    next_notes = str(original.get("notes") or "")
    changes: Dict[str, Dict[str, Any]] = {}

    if correction.new_amount is not None:
        new_p = to_paise(correction.new_amount, field_name="amount")
        orig_p = row_amount_to_paise(original["amount"])
        next_amount = paise_to_rupees(new_p)
        if new_p != orig_p:
            changes["amount"] = {"from": paise_to_rupees(orig_p), "to": next_amount}

    if correction.new_merchant and correction.new_merchant.strip():
        cand_m = validate_merchant(correction.new_merchant)
        if cand_m != next_merchant:
            changes["merchant"] = {"from": next_merchant, "to": cand_m}
            next_merchant = cand_m

    if correction.new_category and correction.new_category.strip():
        cand_c = validate_category(correction.new_category, allowed_categories, strict=True)
        if cand_c != next_category:
            changes["category"] = {"from": next_category, "to": cand_c}
            next_category = cand_c

    if correction.new_date and correction.new_date.strip():
        cand_d = validate_iso_date(
            correction.new_date, reference_date=reference_date, allow_fallback=False
        )
        if cand_d != next_date:
            changes["date"] = {"from": next_date, "to": cand_d}
            next_date = cand_d

    if correction.new_notes is not None and correction.new_notes.strip():
        cand_n = validate_notes(correction.new_notes)
        if cand_n != next_notes:
            changes["notes"] = {"from": next_notes, "to": cand_n}
            next_notes = cand_n

    return (
        {
            "amount": next_amount,
            "merchant": next_merchant,
            "category": next_category,
            "date": next_date,
            "notes": next_notes,
        },
        changes,
    )


# ---------------------------------------------------------------------------
# Impulse Oracle Transparent Guardrails
# ---------------------------------------------------------------------------
def apply_impulse_guardrail(
    *,
    prism_verdict: str,
    impulse_metrics: Dict[str, Any],
) -> Tuple[str, bool, Optional[str]]:
    """Never let a misleading 'BUY' obscure an actual budget shortfall or exhausted budget.

    Returns (final_verdict, guardrail_applied, guardrail_reason).
    Preserves Prism's raw probabilities and verdict transparently alongside this guardrail.
    """
    exceeds = bool(impulse_metrics.get("exceeds_budget"))
    status = str(impulse_metrics.get("budget_share_status") or "")

    if exceeds and prism_verdict == "BUY":
        reason = (
            "BUDGET_EXHAUSTED"
            if status in {"budget_exhausted", "over_budget"}
            else "EXCEEDS_REMAINING_BUDGET"
        )
        return "SKIP", True, reason

    return prism_verdict, False, None


# ---------------------------------------------------------------------------
# Meaningful Voice Coach Metrics & Revision-Aware Cache
# ---------------------------------------------------------------------------
def build_voice_coach_metrics(
    conn: sqlite3.Connection,
    *,
    session_id: str,
    budget_paise: int,
    reference_date: Optional[date] = None,
) -> Tuple[Dict[str, Any], str]:
    """Compute real active-month Voice Coach observations + deterministic cache revision key."""
    ref = today_ist(reference_date)
    period = build_period_info(ref)
    month_rows = _query_session_rows(
        conn,
        session_id=session_id,
        start_iso=period["month_start"],
        end_excl_iso=period["next_month_start"],
    )
    prev_start, prev_end = previous_month_bounds(ref)
    prev_rows = _query_session_rows(
        conn,
        session_id=session_id,
        start_iso=prev_start.isoformat(),
        end_excl_iso=prev_end.isoformat(),
    )
    all_count = int(
        conn.execute(
            "SELECT COUNT(*) FROM expenses WHERE session_id = ?", (session_id,)
        ).fetchone()[0]
    )

    metrics = compute_monthly_metrics(
        budget_paise=budget_paise,
        month_transactions=month_rows,
        all_time_transaction_count=all_count,
        period=period,
    )

    elapsed_pct = round((period["current_day"] / max(1, period["days_in_month"])) * 100.0, 1)
    spent_pct = metrics["spent_percent"]
    if metrics["transaction_count"] == 0:
        pace_status = "no_spend"
    elif spent_pct > elapsed_pct + 12.0 or metrics["budget_status"] == "over_budget":
        pace_status = "ahead_of_pace"
    elif spent_pct < elapsed_pct - 12.0:
        pace_status = "under_pace"
    else:
        pace_status = "on_pace"

    prev_paise = sum(row_amount_to_paise(r["amount"]) for r in prev_rows)
    has_prev_data = len(prev_rows) > 0 and prev_paise > 0

    largest_cat = metrics["category_breakdown"][0] if metrics["category_breakdown"] else None

    coach_payload: Dict[str, Any] = {
        "period_range": f"{period['month_start']} to {period['today']}",
        "monthly_budget_inr": metrics["monthly_budget"],
        "total_spent_inr": metrics["total_spent"],
        "remaining_budget_inr": metrics["remaining_budget"],
        "spent_percent": spent_pct,
        "elapsed_month_percent": elapsed_pct,
        "pace_status": pace_status,
        "budget_status": metrics["budget_status"],
        "daily_safe_allowance_inr": metrics["daily_safe_allowance"],
        "days_remaining": period["days_remaining"],
        "estimated_month_end_balance_inr": metrics["projected_month_end_left"],
        "transactions_this_month": metrics["transaction_count"],
        "largest_category": (
            {
                "category": largest_cat["category"],
                "amount_inr": largest_cat["amount"],
                "share_percent": largest_cat["percent"],
            }
            if largest_cat
            else None
        ),
        "has_previous_month_data": has_prev_data,
    }
    if has_prev_data:
        coach_payload["previous_month_spent_inr"] = paise_to_rupees(prev_paise)
        coach_payload["previous_month_count"] = len(prev_rows)

    # Deterministic state signature for safe revision-aware caching
    row_sig = "|".join(
        f"{r['id']}:{row_amount_to_paise(r['amount'])}:{r['category']}:{r['date']}"
        for r in month_rows[:100]
    )
    prev_sig = f"{len(prev_rows)}:{prev_paise}"
    raw_key = f"{session_id}|{period['today']}|{budget_paise}|{all_count}|{row_sig}|{prev_sig}"
    revision_hash = hashlib.sha256(raw_key.encode("utf-8")).hexdigest()[:20]

    return coach_payload, revision_hash


class RevisionCoachCache:
    """In-memory revision-keyed cache for Voice Coach briefings (auto-invalidates on any ledger change)."""

    def __init__(self, ttl_s: float = 900.0, max_entries: int = 64) -> None:
        self._ttl_s = ttl_s
        self._max_entries = max_entries
        self._store: Dict[Tuple[str, str, str], Tuple[float, Dict[str, Any]]] = {}

    def get(self, session_id: str, language: str, revision_hash: str) -> Optional[Dict[str, Any]]:
        key = (session_id, language, revision_hash)
        entry = self._store.get(key)
        if not entry:
            return None
        ts, payload = entry
        if time.monotonic() - ts > self._ttl_s:
            self._store.pop(key, None)
            return None
        return dict(payload)

    def put(
        self,
        session_id: str,
        language: str,
        revision_hash: str,
        payload: Dict[str, Any],
    ) -> None:
        if len(self._store) >= self._max_entries:
            oldest_key = min(self._store, key=lambda k: self._store[k][0])
            self._store.pop(oldest_key, None)
        self._store[(session_id, language, revision_hash)] = (time.monotonic(), dict(payload))

    def invalidate_session(self, session_id: str) -> None:
        for k in [key for key in self._store if key[0] == session_id]:
            self._store.pop(k, None)

    def clear(self) -> None:
        self._store.clear()


VOICE_COACH_CACHE = RevisionCoachCache()
