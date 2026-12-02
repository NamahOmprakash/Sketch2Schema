from __future__ import annotations

import logging
from datetime import date, datetime
from decimal import Decimal
from typing import Any

from psycopg.errors import (
    DuplicateObject,
    DuplicateSchema,
    DuplicateTable,
    InsufficientPrivilege,
)
from sqlalchemy import text
from sqlalchemy.engine import Connection
from sqlalchemy.exc import IntegrityError, OperationalError, ProgrammingError, SQLAlchemyError

from app.core.security import quote_identifier
from app.models.database_models import (
    CompiledSchemaPlan,
    TableResult,
    TableResultColumn,
)
from app.utils.error_handler import DatabaseConnectionError, SqlExecutionError

logger = logging.getLogger("sketch2schema.executor")


def _serialize_cell(value: Any) -> Any:
    """Convert PostgreSQL column values to JSON-serializable primitives."""
    if isinstance(value, Decimal):
        return float(value)
    if isinstance(value, (datetime, date)):
        return value.isoformat()
    return value


def _map_pg_error(exc: SQLAlchemyError, context: str) -> SqlExecutionError:
    orig = getattr(exc, "orig", None)
    if isinstance(orig, (DuplicateTable, DuplicateSchema, DuplicateObject)):
        return SqlExecutionError(
            error_code="DUPLICATE_SCHEMA_OR_TABLE",
            message=f"Target table or object already exists during {context}.",
            status_code=409,
            details={"context": context},
        )
    if isinstance(orig, InsufficientPrivilege):
        return SqlExecutionError(
            error_code="DATABASE_PERMISSION_ERROR",
            message=f"Insufficient PostgreSQL privileges during {context}.",
            status_code=403,
            details={"context": context},
        )
    return SqlExecutionError(
        error_code="SQL_EXECUTION_ERROR",
        message=f"PostgreSQL execution failed during {context}.",
        status_code=400,
        details={"context": context, "error_type": type(orig or exc).__name__},
    )


def execute_ddl_and_seed(
    conn: Connection,
    plan: CompiledSchemaPlan,
    sample_data: dict[str, list[dict[str, Any]]],
) -> None:
    """
    Execute compiled DDL statements and insert generated sample records
    within the provided transactional Connection.
    """
    try:
        for stmt in plan.statements:
            conn.execute(text(stmt))
    except OperationalError as exc:
        raise DatabaseConnectionError(
            message="Lost connection to PostgreSQL while executing DDL."
        ) from exc
    except (ProgrammingError, IntegrityError, SQLAlchemyError) as exc:
        logger.warning("DDL execution failed: %s", exc)
        raise _map_pg_error(exc, "DDL execution") from exc

    schema_q = quote_identifier(plan.target_schema)
    for table in plan.tables:
        rows = sample_data.get(table.name, [])
        if not rows:
            continue

        table_q = quote_identifier(table.name)
        col_names = [col.name for col in table.columns]
        cols_q = ", ".join(quote_identifier(c) for c in col_names)
        placeholders = ", ".join(f":p_{idx}" for idx in range(len(col_names)))
        insert_sql = text(
            f"INSERT INTO {schema_q}.{table_q} ({cols_q}) VALUES ({placeholders})"
        )

        try:
            for row in rows:
                params = {f"p_{idx}": row[col_name] for idx, col_name in enumerate(col_names)}
                conn.execute(insert_sql, params)

            # Advance SERIAL / BIGSERIAL sequences after explicit PK inserts
            for col in table.columns:
                if col.type.upper() in {"SERIAL", "BIGSERIAL"}:
                    col_q = quote_identifier(col.name)
                    qualified = f'"{plan.target_schema}"."{table.name}"'
                    conn.execute(
                        text(
                            f"""
                            SELECT setval(
                                pg_get_serial_sequence(:table_name, :col_name),
                                COALESCE((SELECT MAX({col_q}) FROM {schema_q}.{table_q}), 1),
                                true
                            )
                            """
                        ),
                        {"table_name": qualified, "col_name": col.name},
                    )
        except OperationalError as exc:
            raise DatabaseConnectionError(
                message="Lost connection to PostgreSQL while inserting sample records."
            ) from exc
        except (IntegrityError, ProgrammingError, SQLAlchemyError) as exc:
            logger.warning("Sample data insert failed on %s: %s", table.name, exc)
            raise SqlExecutionError(
                error_code="SAMPLE_DATA_INSERTION_ERROR",
                message=f"Failed to insert sample records into table '{table.name}'.",
                status_code=500,
                details={"table": table.name},
            ) from exc


def introspect_created_tables(
    conn: Connection,
    plan: CompiledSchemaPlan,
    sample_limit: int = 25,
) -> list[TableResult]:
    """
    Query actual PostgreSQL catalog metadata and sample rows for every table in plan.
    Never invents or caches fake rows.
    """
    schema_name = plan.target_schema
    schema_q = quote_identifier(schema_name)

    # Fetch PK and FK columns from information_schema for each table
    pk_rows = conn.execute(
        text(
            """
            SELECT tc.table_name, kcu.column_name
            FROM information_schema.table_constraints tc
            JOIN information_schema.key_column_usage kcu
              ON tc.constraint_name = kcu.constraint_name
             AND tc.table_schema = kcu.table_schema
            WHERE tc.table_schema = :schema_name
              AND tc.constraint_type = 'PRIMARY KEY'
            """
        ),
        {"schema_name": schema_name},
    ).fetchall()
    pk_set = {(r[0], r[1]) for r in pk_rows}

    fk_rows = conn.execute(
        text(
            """
            SELECT tc.table_name, kcu.column_name
            FROM information_schema.table_constraints tc
            JOIN information_schema.key_column_usage kcu
              ON tc.constraint_name = kcu.constraint_name
             AND tc.table_schema = kcu.table_schema
            WHERE tc.table_schema = :schema_name
              AND tc.constraint_type = 'FOREIGN KEY'
            """
        ),
        {"schema_name": schema_name},
    ).fetchall()
    fk_set = {(r[0], r[1]) for r in fk_rows}

    col_rows = conn.execute(
        text(
            """
            SELECT
                table_name,
                column_name,
                data_type,
                character_maximum_length,
                numeric_precision,
                numeric_scale,
                is_nullable
            FROM information_schema.columns
            WHERE table_schema = :schema_name
            ORDER BY table_name, ordinal_position
            """
        ),
        {"schema_name": schema_name},
    ).fetchall()

    cols_by_table: dict[str, list[TableResultColumn]] = {}
    for tbl, col_name, data_type, char_len, num_prec, num_scale, is_null in col_rows:
        upper_dt = str(data_type).upper()
        if upper_dt == "CHARACTER VARYING" and char_len:
            formatted_type = f"VARCHAR({char_len})"
        elif upper_dt == "CHARACTER" and char_len:
            formatted_type = f"CHAR({char_len})"
        elif upper_dt == "NUMERIC" and num_prec is not None:
            formatted_type = (
                f"NUMERIC({num_prec}, {num_scale})"
                if num_scale is not None
                else f"NUMERIC({num_prec})"
            )
        else:
            formatted_type = upper_dt

        cols_by_table.setdefault(tbl, []).append(
            TableResultColumn(
                name=col_name,
                type=formatted_type,
                primary_key=(tbl, col_name) in pk_set,
                foreign_key=(tbl, col_name) in fk_set,
                nullable=(is_null == "YES"),
            )
        )

    results: list[TableResult] = []
    for compiled_tbl in plan.tables:
        t_name = compiled_tbl.name
        if t_name not in cols_by_table:
            continue
        table_q = quote_identifier(t_name)
        db_rows = conn.execute(
            text(f"SELECT * FROM {schema_q}.{table_q} LIMIT :lim"),
            {"lim": sample_limit},
        ).mappings().fetchall()
        serialized_rows = [
            {k: _serialize_cell(v) for k, v in dict(row).items()}
            for row in db_rows
        ]
        results.append(
            TableResult(
                name=t_name,
                columns=cols_by_table[t_name],
                sample_rows=serialized_rows,
            )
        )

    return results
