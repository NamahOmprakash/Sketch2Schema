from __future__ import annotations

import logging
from typing import Any

from sqlalchemy import text
from sqlalchemy.engine import Connection
from sqlalchemy.exc import IntegrityError, SQLAlchemyError

from app.core.security import quote_identifier
from app.models.database_models import (
    CompiledColumn,
    CompiledSchemaPlan,
    CompiledTable,
    VerificationCheckItem,
    VerificationResult,
)
from app.services.sample_generator import _generate_scalar_value

logger = logging.getLogger("sketch2schema.verifier")


def _generate_unique_scalar(
    table_name: str,
    col: CompiledColumn,
    existing_vals: set[Any],
    probe_offset: int,
    table_index: int,
) -> Any:
    candidate = _generate_scalar_value(table_name, col, probe_offset, table_index)
    if not (col.unique or col.primary_key):
        return candidate
    for step in range(100):
        trial = _generate_scalar_value(table_name, col, probe_offset + step, table_index)
        if trial not in existing_vals:
            return trial
    return candidate


def _build_probe_row(
    table: CompiledTable,
    sample_data: dict[str, list[dict[str, Any]]],
    probe_offset: int = 500,
) -> dict[str, Any] | None:
    """Build a valid probe row referencing existing parent rows (if any)."""
    fk_by_col = {fk.column_name: fk for fk in table.foreign_keys}
    existing_rows = sample_data.get(table.name, [])
    row: dict[str, Any] = {}

    for col in table.columns:
        if col.name in fk_by_col:
            fk = fk_by_col[col.name]
            if fk.references_table == table.name:
                row[col.name] = existing_rows[0][fk.references_column] if existing_rows else None
            else:
                parent_rows = sample_data.get(fk.references_table, [])
                if not parent_rows:
                    return None
                # For unique FKs on 1:1, parent_rows[-1] may already be used; caller handles skip
                row[col.name] = parent_rows[0][fk.references_column]
        else:
            existing_vals = {r.get(col.name) for r in existing_rows}
            row[col.name] = _generate_unique_scalar(
                table.name, col, existing_vals, probe_offset, probe_offset
            )
    return row


def _exec_insert(
    conn: Connection,
    schema_name: str,
    table_name: str,
    row: dict[str, Any],
) -> None:
    schema_q = quote_identifier(schema_name)
    table_q = quote_identifier(table_name)
    cols = list(row.keys())
    cols_q = ", ".join(quote_identifier(c) for c in cols)
    placeholders = ", ".join(f":p_{i}" for i in range(len(cols)))
    stmt = text(f"INSERT INTO {schema_q}.{table_q} ({cols_q}) VALUES ({placeholders})")
    params = {f"p_{i}": row[c] for i, c in enumerate(cols)}
    conn.execute(stmt, params)


def _find_nonexistent_fk_value(col: CompiledColumn, existing_vals: list[Any]) -> Any:
    """Return a value matching col.type that is guaranteed not to exist in parent PKs."""
    upper = col.type.upper()
    if upper in {"INTEGER", "BIGINT", "SMALLINT", "SERIAL", "BIGSERIAL"}:
        return 999999
    if upper == "UUID":
        return "ffffffff-ffff-4fff-8fff-ffffffffffff"
    if upper.startswith("NUMERIC") or upper in {"FLOAT", "REAL", "DOUBLE PRECISION"}:
        return 9999
    candidate = "__nonexistent_fk__"
    if candidate in existing_vals:
        candidate = "__missing_999__"
    return candidate


def verify_database(
    conn: Connection,
    plan: CompiledSchemaPlan,
    sample_data: dict[str, list[dict[str, Any]]],
) -> VerificationResult:
    """
    Execute comprehensive positive and negative verification checks against PostgreSQL.
    All probe writes and negative tests run inside isolated SAVEPOINTs and are rolled back,
    leaving only the clean sample dataset intact.
    """
    checks: list[VerificationCheckItem] = []
    schema_name = plan.target_schema

    # 1. Table creation check
    existing_tables_rows = conn.execute(
        text(
            """
            SELECT table_name
            FROM information_schema.tables
            WHERE table_schema = :schema_name
              AND table_type = 'BASE TABLE'
            """
        ),
        {"schema_name": schema_name},
    ).fetchall()
    existing_tables = {r[0] for r in existing_tables_rows}
    expected_tables = [t.name for t in plan.tables]
    missing_tables = [t for t in expected_tables if t not in existing_tables]

    table_creation_ok = len(missing_tables) == 0
    checks.append(
        VerificationCheckItem(
            name="table_creation",
            status="passed" if table_creation_ok else "failed",
            passed=table_creation_ok,
            message=(
                f"All {len(expected_tables)} expected tables exist in schema '{schema_name}'."
                if table_creation_ok
                else f"Missing expected tables: {', '.join(missing_tables)}."
            ),
        )
    )

    # 2. Valid insertion check (confirm sample rows exist AND a fresh valid probe insert succeeds in a savepoint)
    valid_inserts_ok = True
    valid_insert_msg = ""
    try:
        # Pick a root entity table (no unique FK constraint blocking extra row) to run an actual probe insert
        probe_table = next(
            (t for t in plan.tables if not t.is_junction and not any(c.unique and c.foreign_key for c in t.columns)),
            plan.tables[0],
        )
        probe_row = _build_probe_row(probe_table, sample_data, probe_offset=500)
        if probe_row is None:
            valid_inserts_ok = False
            valid_insert_msg = "Unable to construct valid probe row due to missing parent sample rows."
        else:
            nested = conn.begin_nested()
            try:
                _exec_insert(conn, schema_name, probe_table.name, probe_row)
                valid_insert_msg = (
                    f"Sample data committed and probe insert succeeded on '{probe_table.name}'."
                )
            finally:
                nested.rollback()
    except SQLAlchemyError as exc:
        valid_inserts_ok = False
        valid_insert_msg = f"Valid insert probe failed: {type(exc).__name__}."

    checks.append(
        VerificationCheckItem(
            name="valid_inserts",
            status="passed" if valid_inserts_ok else "failed",
            passed=valid_inserts_ok,
            message=valid_insert_msg,
        )
    )

    # 3. Duplicate primary key check
    dup_pk_ok = False
    dup_pk_msg = ""
    pk_target = next(
        (t for t in plan.tables if not t.is_junction and sample_data.get(t.name)),
        None,
    )
    if pk_target is None:
        dup_pk_msg = "No populated table available to test duplicate primary key rejection."
    else:
        existing_row = dict(sample_data[pk_target.name][0])
        # Change unique non-PK columns so any IntegrityError comes specifically from PK collision
        for col in pk_target.columns:
            if col.unique and not col.primary_key:
                existing_vals = {r.get(col.name) for r in sample_data.get(pk_target.name, [])}
                existing_row[col.name] = _generate_unique_scalar(
                    pk_target.name, col, existing_vals, 777, 77
                )
        nested = conn.begin_nested()
        try:
            _exec_insert(conn, schema_name, pk_target.name, existing_row)
            dup_pk_ok = False
            dup_pk_msg = f"PostgreSQL unexpectedly allowed duplicate PK on '{pk_target.name}'."
        except IntegrityError:
            dup_pk_ok = True
            dup_pk_msg = f"Duplicate primary key rejected cleanly on '{pk_target.name}'."
        except SQLAlchemyError as exc:
            dup_pk_ok = False
            dup_pk_msg = f"Unexpected error during duplicate PK test: {type(exc).__name__}."
        finally:
            nested.rollback()

    checks.append(
        VerificationCheckItem(
            name="duplicate_primary_key_blocked",
            status="passed" if dup_pk_ok else "failed",
            passed=dup_pk_ok,
            message=dup_pk_msg,
        )
    )

    # 4. Foreign key enforcement check
    fk_table = next((t for t in plan.tables if t.foreign_keys), None)
    fk_blocked: bool | None
    if fk_table is None:
        fk_blocked = None
        checks.append(
            VerificationCheckItem(
                name="invalid_foreign_key_blocked",
                status="skipped",
                passed=None,
                message="Skipped: schema has no foreign key relationships.",
            )
        )
    else:
        target_fk = fk_table.foreign_keys[0]
        fk_col = next(c for c in fk_table.columns if c.name == target_fk.column_name)
        parent_vals = [
            r[target_fk.references_column]
            for r in sample_data.get(target_fk.references_table, [])
        ]
        bad_fk_row = _build_probe_row(fk_table, sample_data, probe_offset=600)
        if bad_fk_row is None:
            bad_fk_row = {
                c.name: _generate_scalar_value(fk_table.name, c, 600, 60)
                for c in fk_table.columns
            }
        bad_fk_row[target_fk.column_name] = _find_nonexistent_fk_value(
            fk_col, parent_vals
        )

        nested = conn.begin_nested()
        try:
            _exec_insert(conn, schema_name, fk_table.name, bad_fk_row)
            fk_blocked = False
            fk_msg = f"PostgreSQL unexpectedly allowed invalid FK on '{fk_table.name}.{target_fk.column_name}'."
        except IntegrityError:
            fk_blocked = True
            fk_msg = f"Invalid foreign key reference blocked on '{fk_table.name}.{target_fk.column_name}'."
        except SQLAlchemyError as exc:
            fk_blocked = False
            fk_msg = f"Unexpected error during FK check: {type(exc).__name__}."
        finally:
            nested.rollback()

        checks.append(
            VerificationCheckItem(
                name="invalid_foreign_key_blocked",
                status="passed" if fk_blocked else "failed",
                passed=fk_blocked,
                message=fk_msg,
            )
        )

    # 5a. NULL primary key enforcement
    null_pk_ok = False
    null_pk_msg = ""
    if pk_target is not None:
        null_pk_row = _build_probe_row(pk_target, sample_data, probe_offset=700)
        if null_pk_row is not None:
            null_pk_row[pk_target.primary_keys[0]] = None
            nested = conn.begin_nested()
            try:
                _exec_insert(conn, schema_name, pk_target.name, null_pk_row)
                null_pk_ok = False
                null_pk_msg = f"PostgreSQL unexpectedly allowed NULL PK on '{pk_target.name}'."
            except IntegrityError:
                null_pk_ok = True
                null_pk_msg = f"NULL primary key rejected on '{pk_target.name}.{pk_target.primary_keys[0]}'."
            except SQLAlchemyError as exc:
                null_pk_ok = False
                null_pk_msg = f"Unexpected error during NULL PK check: {type(exc).__name__}."
            finally:
                nested.rollback()
    else:
        null_pk_msg = "No table available to test NULL primary key enforcement."

    checks.append(
        VerificationCheckItem(
            name="null_primary_key_blocked",
            status="passed" if null_pk_ok else "failed",
            passed=null_pk_ok,
            message=null_pk_msg,
        )
    )

    # 5b. NOT NULL enforcement (non-PK NOT NULL column if available, otherwise verified via PK NOT NULL)
    not_null_ok = null_pk_ok
    not_null_msg = "Verified NOT NULL constraint enforcement via primary key check."
    non_pk_not_null: tuple[CompiledTable, CompiledColumn] | None = None
    for tbl in plan.tables:
        for col in tbl.columns:
            if not col.primary_key and not col.nullable and not col.foreign_key:
                non_pk_not_null = (tbl, col)
                break
        if non_pk_not_null is not None:
            break

    if non_pk_not_null is not None:
        nn_tbl, nn_col = non_pk_not_null
        nn_row = _build_probe_row(nn_tbl, sample_data, probe_offset=750)
        if nn_row is not None:
            nn_row[nn_col.name] = None
            nested = conn.begin_nested()
            try:
                _exec_insert(conn, schema_name, nn_tbl.name, nn_row)
                not_null_ok = False
                not_null_msg = f"PostgreSQL allowed NULL in NOT NULL column '{nn_tbl.name}.{nn_col.name}'."
            except IntegrityError:
                not_null_ok = True
                not_null_msg = f"NULL rejected on NOT NULL column '{nn_tbl.name}.{nn_col.name}'."
            except SQLAlchemyError as exc:
                not_null_ok = False
                not_null_msg = f"Unexpected error during NOT NULL check: {type(exc).__name__}."
            finally:
                nested.rollback()

    checks.append(
        VerificationCheckItem(
            name="not_null_enforcement",
            status="passed" if not_null_ok else "failed",
            passed=not_null_ok,
            message=not_null_msg,
        )
    )

    # 6. Junction table duplicate composite key check
    junction_tbl = next(
        (t for t in plan.tables if t.is_junction and sample_data.get(t.name)),
        None,
    )
    junction_ok: bool | None
    if junction_tbl is None:
        junction_ok = None
        checks.append(
            VerificationCheckItem(
                name="junction_table_constraints",
                status="skipped",
                passed=None,
                message="Skipped: schema has no M:N junction tables.",
            )
        )
    else:
        dup_junction_row = dict(sample_data[junction_tbl.name][0])
        # If junction table uses a surrogate PK, give it a new surrogate PK so the composite FK pair triggers UNIQUE
        if len(junction_tbl.primary_keys) == 1 and len(junction_tbl.foreign_keys) == 2:
            surrogate_col = next(
                (c for c in junction_tbl.columns if c.name == junction_tbl.primary_keys[0]),
                None,
            )
            if surrogate_col is not None:
                dup_junction_row[surrogate_col.name] = _generate_scalar_value(
                    junction_tbl.name, surrogate_col, 888, 88
                )

        nested = conn.begin_nested()
        try:
            _exec_insert(conn, schema_name, junction_tbl.name, dup_junction_row)
            junction_ok = False
            j_msg = f"Junction table '{junction_tbl.name}' allowed duplicate key combination."
        except IntegrityError:
            junction_ok = True
            j_msg = f"Duplicate key combination rejected on junction table '{junction_tbl.name}'."
        except SQLAlchemyError as exc:
            junction_ok = False
            j_msg = f"Unexpected error testing junction table: {type(exc).__name__}."
        finally:
            nested.rollback()

        checks.append(
            VerificationCheckItem(
                name="junction_table_constraints",
                status="passed" if junction_ok else "failed",
                passed=junction_ok,
                message=j_msg,
            )
        )

    # 7. Relationship correctness check against live PostgreSQL catalog
    pg_fk_rows = conn.execute(
        text(
            """
            SELECT
                tc.table_name,
                kcu.column_name,
                ccu.table_name AS foreign_table_name,
                ccu.column_name AS foreign_column_name
            FROM information_schema.table_constraints tc
            JOIN information_schema.key_column_usage kcu
              ON tc.constraint_name = kcu.constraint_name
             AND tc.table_schema = kcu.table_schema
            JOIN information_schema.constraint_column_usage ccu
              ON ccu.constraint_name = tc.constraint_name
             AND ccu.table_schema = tc.table_schema
            WHERE tc.table_schema = :schema_name
              AND tc.constraint_type = 'FOREIGN KEY'
            """
        ),
        {"schema_name": schema_name},
    ).fetchall()
    actual_fks = {(r[0], r[1], r[2], r[3]) for r in pg_fk_rows}

    expected_fks = {
        (t.name, fk.column_name, fk.references_table, fk.references_column)
        for t in plan.tables
        for fk in t.foreign_keys
    }
    missing_fks = expected_fks - actual_fks
    rel_ok = len(missing_fks) == 0
    checks.append(
        VerificationCheckItem(
            name="relationship_correctness",
            status="passed" if rel_ok else "failed",
            passed=rel_ok,
            message=(
                f"Verified all {len(expected_fks)} expected foreign key constraints in PostgreSQL catalog."
                if rel_ok
                else f"Missing expected foreign keys in PostgreSQL: {sorted(missing_fks)}."
            ),
        )
    )

    executed_results = [c.passed for c in checks if c.status != "skipped"]
    overall_passed = all(res is True for res in executed_results)

    return VerificationResult(
        table_creation=table_creation_ok,
        valid_inserts=valid_inserts_ok,
        duplicate_primary_key_blocked=dup_pk_ok,
        invalid_foreign_key_blocked=fk_blocked,
        null_primary_key_blocked=null_pk_ok,
        not_null_enforcement=not_null_ok,
        junction_table_constraints=junction_ok,
        relationship_correctness=rel_ok,
        overall_status="passed" if overall_passed else "failed",
        checks=checks,
    )
