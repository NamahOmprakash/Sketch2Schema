from __future__ import annotations

import re
import uuid
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from typing import Any

from app.models.database_models import CompiledColumn, CompiledSchemaPlan, CompiledTable

_FIRST_NAMES = ["Rahul", "Priya", "Aarav", "Maya", "Devon"]
_FULL_NAMES = [
    "Rahul Sharma",
    "Priya Patel",
    "Aarav Mehta",
    "Maya Lin",
    "Devon Brooks",
]
_COURSE_TITLES = [
    "Database Systems",
    "Computer Networks",
    "Operating Systems",
    "Machine Learning",
]
_DEPT_NAMES = [
    "Computer Science",
    "Data Engineering",
    "Mathematics",
    "Electrical Engineering",
]
_PRODUCT_NAMES = [
    "Wireless Keyboard",
    "Studio Microphone",
    "USB-C Hub",
    "Engineering Notebook",
]
_CITIES = ["Bengaluru", "San Francisco", "Austin", "London", "Toronto"]
_STATUSES = ["active", "pending", "completed"]


def _truncate(text: str, max_len: int | None) -> str:
    if max_len is None or max_len <= 0:
        return text
    return text[:max_len]


def _format_unique_text(
    base_value: str,
    row_index: int,
    pool_len: int,
    is_unique: bool,
    max_len: int | None,
) -> str:
    """
    Preserve readable domain strings for initial sample rows while appending a
    deterministic suffix that fits within max_len when unique values exceed the pool
    or come from verification probes.
    """
    if not is_unique or row_index < pool_len:
        return _truncate(base_value, max_len)

    suffix = f"_{row_index + 1}"
    if max_len is None or max_len <= 0:
        return f"{base_value}{suffix}"
    if max_len <= len(suffix):
        compact = format(row_index + 1, "x")
        return compact[-max_len:].rjust(max_len, "0")
    head_len = max_len - len(suffix)
    return f"{base_value[:head_len]}{suffix}"


def _extract_varchar_len(sql_type: str) -> int | None:
    match = re.match(r"^(?:VARCHAR|CHAR)\((\d+)\)$", sql_type.upper())
    return int(match.group(1)) if match else None


def _extract_numeric_bounds(sql_type: str) -> tuple[int, int]:
    match = re.match(r"^NUMERIC\((\d+)(?:,\s*(\d+))?\)$", sql_type.upper())
    if not match:
        return (10, 2)
    precision = int(match.group(1))
    scale = int(match.group(2)) if match.group(2) is not None else 0
    return (precision, scale)


def _generate_scalar_value(
    table_name: str,
    col: CompiledColumn,
    row_index: int,
    table_index: int,
) -> Any:
    """Generate a deterministic, type-safe, domain-aware value for a column."""
    col_lower = col.name.lower()
    table_lower = table_name.lower()
    sql_type = col.type.upper()

    # Numeric integer types (including primary keys)
    if sql_type in {"INTEGER", "BIGINT", "SMALLINT", "SERIAL", "BIGSERIAL"}:
        if col.primary_key:
            base = 101 if table_index == 1 and "course" in table_lower else 1
            return base + row_index
        if "age" in col_lower:
            return 20 + row_index
        if "credit" in col_lower and not (col.unique or col.primary_key):
            return 3 + (row_index % 2)
        if "qty" in col_lower or "quantity" in col_lower or "stock" in col_lower:
            return (row_index + 1) * 5
        if "year" in col_lower:
            return 2024 + row_index
        return (row_index + 1) * 10

    # Floating / decimal types
    if sql_type.startswith("NUMERIC") or sql_type in {"FLOAT", "REAL", "DOUBLE PRECISION"}:
        if sql_type.startswith("NUMERIC"):
            precision, scale = _extract_numeric_bounds(sql_type)
            int_digits = max(1, precision - scale)
            max_int = min(999, (10**int_digits) - 1)
            raw_int = 49 + row_index * 25
            base_val = (raw_int % max(1, max_int + 1)) if (col.unique or col.primary_key) else min(max_int, raw_int)
            if scale > 0:
                frac = "50"[:scale].ljust(scale, "0")
                return Decimal(f"{base_val}.{frac}")
            return Decimal(str(base_val))
        return round(49.5 + row_index * 25.25, 2)

    if sql_type == "BOOLEAN":
        return row_index % 2 == 0

    if sql_type == "DATE":
        return date(2026, 11, 1) + timedelta(days=row_index)

    if sql_type in {"TIMESTAMP", "TIMESTAMPTZ"}:
        return datetime(2026, 11, 1, 10, 0, 0, tzinfo=timezone.utc) + timedelta(
            days=row_index
        )

    if sql_type == "UUID":
        return str(uuid.UUID(int=(table_index + 1) * 1000 + row_index + 1))

    # Textual types
    max_len = _extract_varchar_len(sql_type)

    if "email" in col_lower:
        first = _FIRST_NAMES[row_index % len(_FIRST_NAMES)].lower()
        val = f"{first}{row_index + 1}@example.com"
        if max_len is not None and len(val) > max_len and (col.unique or col.primary_key):
            tag = f"{row_index + 1}@x.co"
            if max_len <= len(tag):
                return _format_unique_text(first, row_index, 0, True, max_len)
            return f"{first[: max_len - len(tag)]}{tag}"
        return _truncate(val, max_len)

    if "phone" in col_lower or "mobile" in col_lower:
        return _format_unique_text(
            f"+1-415-555-{1000 + (row_index % 9000):04d}",
            row_index,
            9000,
            col.unique or col.primary_key,
            max_len,
        )

    if "url" in col_lower or "website" in col_lower:
        return _truncate(f"https://example.com/{table_lower}/{row_index + 1}", max_len)

    if "status" in col_lower or "state" in col_lower:
        return _format_unique_text(
            _STATUSES[row_index % len(_STATUSES)],
            row_index,
            len(_STATUSES),
            col.unique or col.primary_key,
            max_len,
        )

    if "city" in col_lower or "location" in col_lower or "address" in col_lower:
        return _format_unique_text(
            _CITIES[row_index % len(_CITIES)],
            row_index,
            len(_CITIES),
            col.unique or col.primary_key,
            max_len,
        )

    if "course" in table_lower and ("name" in col_lower or "title" in col_lower):
        return _format_unique_text(
            _COURSE_TITLES[row_index % len(_COURSE_TITLES)],
            row_index,
            len(_COURSE_TITLES),
            col.unique or col.primary_key,
            max_len,
        )

    if "department" in table_lower or "dept" in table_lower:
        if "name" in col_lower or "title" in col_lower:
            return _format_unique_text(
                _DEPT_NAMES[row_index % len(_DEPT_NAMES)],
                row_index,
                len(_DEPT_NAMES),
                col.unique or col.primary_key,
                max_len,
            )

    if "product" in table_lower and ("name" in col_lower or "title" in col_lower):
        return _format_unique_text(
            _PRODUCT_NAMES[row_index % len(_PRODUCT_NAMES)],
            row_index,
            len(_PRODUCT_NAMES),
            col.unique or col.primary_key,
            max_len,
        )

    if "name" in col_lower:
        if col.unique or col.primary_key or table_lower in {"student", "professor", "customer", "employee", "user"}:
            return _format_unique_text(
                _FULL_NAMES[row_index % len(_FULL_NAMES)],
                row_index,
                len(_FULL_NAMES),
                col.unique or col.primary_key,
                max_len,
            )
        return _truncate(f"{table_name} {row_index + 1}", max_len)

    if "title" in col_lower:
        return _format_unique_text(
            _COURSE_TITLES[row_index % len(_COURSE_TITLES)],
            row_index,
            len(_COURSE_TITLES),
            col.unique or col.primary_key,
            max_len,
        )

    if "code" in col_lower or "sku" in col_lower:
        return _format_unique_text(
            f"CODE-{row_index + 1:03d}",
            row_index,
            999,
            col.unique or col.primary_key,
            max_len,
        )

    if col.primary_key or col.unique:
        return _format_unique_text(
            f"{table_lower[:8]}_{row_index + 1}",
            row_index,
            0,
            True,
            max_len,
        )

    return _truncate(f"Sample {col.name} {row_index + 1}", max_len)


def generate_sample_data(
    plan: CompiledSchemaPlan, rows_per_entity: int = 3
) -> dict[str, list[dict[str, Any]]]:
    """
    Generate deterministic, constraint-valid sample rows for every table in plan.tables.
    Respects topological parent-before-child ordering, PK uniqueness, FK references,
    1:1 UNIQUE FK limits, self-references, and M:N composite keys.
    """
    sample_data: dict[str, list[dict[str, Any]]] = {}

    for table_idx, table in enumerate(plan.tables):
        rows: list[dict[str, Any]] = []

        if table.is_junction and len(table.foreign_keys) == 2:
            fk_a, fk_b = table.foreign_keys[0], table.foreign_keys[1]
            parent_a_rows = sample_data.get(fk_a.references_table, [])
            parent_b_rows = sample_data.get(fk_b.references_table, [])

            pairs: list[tuple[Any, Any]] = []
            for row_a in parent_a_rows:
                for row_b in parent_b_rows:
                    pairs.append(
                        (row_a[fk_a.references_column], row_b[fk_b.references_column])
                    )
                    if len(pairs) >= rows_per_entity:
                        break
                if len(pairs) >= rows_per_entity:
                    break

            for row_idx, (val_a, val_b) in enumerate(pairs):
                record: dict[str, Any] = {}
                for col in table.columns:
                    if col.name == fk_a.column_name:
                        record[col.name] = val_a
                    elif col.name == fk_b.column_name:
                        record[col.name] = val_b
                    else:
                        record[col.name] = _generate_scalar_value(
                            table.name, col, row_idx, table_idx
                        )
                rows.append(record)

            sample_data[table.name] = rows
            continue

        # Standard entity table: cap rows if a UNIQUE FK constrains cardinality
        target_rows = rows_per_entity
        for fk in table.foreign_keys:
            if fk.references_table != table.name:
                parent_rows = sample_data.get(fk.references_table, [])
                if not parent_rows:
                    target_rows = 0
                else:
                    fk_col = next(c for c in table.columns if c.name == fk.column_name)
                    if fk_col.unique or fk_col.primary_key:
                        target_rows = min(target_rows, len(parent_rows))

        fk_by_col = {fk.column_name: fk for fk in table.foreign_keys}

        for row_idx in range(target_rows):
            record = {}
            # First populate PKs and non-FK columns so self-referential FKs can reference row 0
            for col in table.columns:
                if col.name in fk_by_col:
                    continue
                record[col.name] = _generate_scalar_value(
                    table.name, col, row_idx, table_idx
                )

            for col in table.columns:
                if col.name not in fk_by_col:
                    continue
                fk = fk_by_col[col.name]
                if fk.references_table == table.name:
                    # Self-referential FK
                    if row_idx == 0:
                        record[col.name] = (
                            None if col.nullable else record[fk.references_column]
                        )
                    else:
                        record[col.name] = rows[0][fk.references_column]
                else:
                    parent_rows = sample_data[fk.references_table]
                    parent_row = parent_rows[row_idx % len(parent_rows)]
                    record[col.name] = parent_row[fk.references_column]

            rows.append(record)

        sample_data[table.name] = rows

    return sample_data
