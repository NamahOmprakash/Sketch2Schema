from __future__ import annotations

from collections import defaultdict, deque

from app.core.security import is_reserved_keyword, quote_identifier
from app.models.database_models import (
    CompiledColumn,
    CompiledForeignKey,
    CompiledRelationship,
    CompiledSchemaPlan,
    CompiledTable,
)
from app.services.er_validator import ValidatedERModel, ValidatedEntity, ValidatedRelationship
from app.utils.error_handler import SqlCompilationError


def _fk_column_type(pk_sql_type: str) -> str:
    """Convert auto-increment PK types (SERIAL/BIGSERIAL) to matching FK integer types."""
    upper = pk_sql_type.upper()
    if upper == "SERIAL":
        return "INTEGER"
    if upper == "BIGSERIAL":
        return "BIGINT"
    return pk_sql_type


def _resolve_junction_table_name(
    rel: ValidatedRelationship,
    existing_table_names_lower: set[str],
) -> str:
    """Select a unique, deterministic junction table name for an M:N relationship."""
    if rel.junction_table_name:
        candidate = rel.junction_table_name
    elif rel.name and rel.name.lower() not in existing_table_names_lower:
        candidate = rel.name
    else:
        candidate = f"{rel.entity_a}_{rel.entity_b}"

    base = candidate
    suffix = 2
    while candidate.lower() in existing_table_names_lower:
        candidate = f"{base}_{suffix}"
        suffix += 1
    return candidate


def _unique_column_name(preferred: str, existing_lower: set[str]) -> str:
    """Ensure a generated FK column name does not collide with an unrelated column."""
    candidate = preferred
    suffix = 2
    while candidate.lower() in existing_lower:
        candidate = f"{preferred}_{suffix}"
        suffix += 1
    return candidate


_FK_ENTITY_ALIASES: dict[str, tuple[str, ...]] = {
    "department": ("dept_id",),
    "professor": ("prof_id",),
    "employee": ("emp_id",),
    "student": ("stud_id",),
    "customer": ("cust_id",),
}

_REDUNDANT_ENTITY_ALIASES: dict[str, tuple[str, ...]] = {
    "department": ("dept", "dept_name", "dept_title", "dept_code"),
    "professor": ("prof", "prof_name"),
    "employee": ("emp", "emp_name"),
}


def _fk_candidate_names(
    parent_name: str,
    parent_pk_name: str,
    self_ref: bool,
) -> list[str]:
    """Return ordered lowercase column names likely intended as an FK to ``parent_name``."""
    pk_lower = parent_pk_name.lower()
    parent_lower = parent_name.lower()
    if self_ref:
        return [
            f"parent_{pk_lower}",
            f"parent_{parent_lower}_{pk_lower}",
            f"parent_{parent_lower}_id",
        ]

    candidates: list[str] = []
    if pk_lower != "id":
        candidates.append(pk_lower)
    for alias in (
        f"{parent_lower}_{pk_lower}",
        f"{parent_lower}_id",
        *_FK_ENTITY_ALIASES.get(parent_lower, ()),
    ):
        if alias not in candidates:
            candidates.append(alias)
    return candidates


def _find_existing_fk_column(
    child_table: CompiledTable,
    parent_name: str,
    parent_pk_name: str,
    cardinality: str,
    self_ref: bool,
) -> CompiledColumn | None:
    """
    Find an existing unlinked column on ``child_table`` that already represents
    the foreign key to ``parent_name`` without clobbering generic surrogate PKs (e.g. ``id``).
    """
    col_by_lower = {c.name.lower(): c for c in child_table.columns}
    parent_pk_lower = parent_pk_name.lower()
    parent_lower = parent_name.lower()

    for candidate in _fk_candidate_names(parent_name, parent_pk_name, self_ref):
        existing = col_by_lower.get(candidate)
        if existing is None or existing.foreign_key:
            continue
        if not existing.primary_key:
            return existing
        # Allow composite PKs or explicit non-generic 1:1 shared domain PKs (never generic "id")
        is_composite_pk = len(child_table.primary_keys) > 1
        is_explicit_shared_1to1 = (
            cardinality == "1:1"
            and not self_ref
            and existing.name.lower() != "id"
            and existing.name.lower() in {parent_pk_lower, f"{parent_lower}_{parent_pk_lower}", f"{parent_lower}_id"}
        )
        if is_composite_pk or is_explicit_shared_1to1:
            return existing
    return None


def _redundant_descriptor_names(parent_name: str) -> set[str]:
    """Return non-FK attribute names that duplicate a parent entity's identity when an FK exists."""
    parent_lower = parent_name.lower()
    names = {
        parent_lower,
        f"{parent_lower}_name",
        f"{parent_lower}_title",
        f"{parent_lower}_code",
    }
    names.update(_REDUNDANT_ENTITY_ALIASES.get(parent_lower, ()))
    return names


def _topological_sort_tables(tables: dict[str, CompiledTable]) -> list[CompiledTable]:
    """
    Order tables so referenced parent tables appear before child tables.
    Self-references are ignored for ordering; true cycles fall back deterministically.
    """
    in_degree: dict[str, int] = {name: 0 for name in tables}
    dependents: dict[str, list[str]] = defaultdict(list)

    for table_name, table in tables.items():
        parents = {
            fk.references_table
            for fk in table.foreign_keys
            if fk.references_table in tables and fk.references_table != table_name
        }
        in_degree[table_name] = len(parents)
        for parent in parents:
            dependents[parent].append(table_name)

    queue: deque[str] = deque(
        name for name, deg in in_degree.items() if deg == 0
    )
    ordered_names: list[str] = []

    while queue:
        current = queue.popleft()
        ordered_names.append(current)
        for child in dependents[current]:
            in_degree[child] -= 1
            if in_degree[child] == 0:
                queue.append(child)

    if len(ordered_names) < len(tables):
        for name in tables:
            if name not in ordered_names:
                ordered_names.append(name)

    return [tables[name] for name in ordered_names]


def compile_er_model(validated: ValidatedERModel) -> CompiledSchemaPlan:
    """
    Deterministically compile a ValidatedERModel into PostgreSQL DDL statements
    and structured table/relationship metadata.

    Mapping rules:
    - 1:N : Foreign key placed on entity_b (many side) referencing entity_a (one side).
    - N:1 : Foreign key placed on entity_a (many side) referencing entity_b (one side).
    - 1:1 : Foreign key with UNIQUE constraint placed on entity_b referencing entity_a
            (or on entity_a if fk_side='entity_a').
    - M:N : Junction table created with foreign keys to both entities and a composite PK.
    """
    warnings: list[str] = []
    if is_reserved_keyword(validated.target_schema):
        warnings.append(
            f'Target schema "{validated.target_schema}" is a PostgreSQL reserved keyword and was safely quoted.'
        )

    entity_map: dict[str, ValidatedEntity] = {e.name: e for e in validated.entities}
    tables: dict[str, CompiledTable] = {}
    compiled_relationships: list[CompiledRelationship] = []

    # 1. Initialize base entity tables
    for entity in validated.entities:
        if is_reserved_keyword(entity.name):
            warnings.append(
                f'Entity "{entity.name}" is a PostgreSQL reserved keyword and was safely quoted.'
            )

        columns: list[CompiledColumn] = []
        unique_cols: list[str] = []
        for attr in entity.attributes:
            if is_reserved_keyword(attr.name):
                warnings.append(
                    f'Column "{entity.name}.{attr.name}" is a PostgreSQL reserved keyword and was safely quoted.'
                )
            columns.append(
                CompiledColumn(
                    name=attr.name,
                    type=attr.sql_type,
                    primary_key=attr.primary_key,
                    foreign_key=False,
                    nullable=attr.nullable,
                    unique=attr.unique,
                )
            )
            if attr.unique and not attr.primary_key:
                unique_cols.append(attr.name)

        tables[entity.name] = CompiledTable(
            name=entity.name,
            is_junction=False,
            columns=columns,
            primary_keys=list(entity.primary_keys),
            foreign_keys=[],
            unique_columns=unique_cols,
        )

    existing_table_names_lower: set[str] = {name.lower() for name in tables}

    # 2. Apply relationships
    for rel in validated.relationships:
        if rel.cardinality in ("1:N", "N:1", "1:1"):
            if rel.cardinality == "1:N":
                parent_name, child_name = rel.entity_a, rel.entity_b
            elif rel.cardinality == "N:1":
                parent_name, child_name = rel.entity_b, rel.entity_a
            else:  # 1:1
                if rel.fk_side == "entity_a":
                    parent_name, child_name = rel.entity_b, rel.entity_a
                elif rel.fk_side == "entity_b":
                    parent_name, child_name = rel.entity_a, rel.entity_b
                else:
                    # Prefer placing FK on the side that already declares an explicit FK column
                    ent_a = entity_map[rel.entity_a]
                    ent_b = entity_map[rel.entity_b]
                    a_has_fk = (
                        len(ent_b.primary_keys) == 1
                        and _find_existing_fk_column(
                            tables[rel.entity_a], rel.entity_b, ent_b.primary_keys[0], "1:1", rel.entity_a == rel.entity_b
                        )
                        is not None
                    )
                    b_has_fk = (
                        len(ent_a.primary_keys) == 1
                        and _find_existing_fk_column(
                            tables[rel.entity_b], rel.entity_a, ent_a.primary_keys[0], "1:1", rel.entity_a == rel.entity_b
                        )
                        is not None
                    )
                    if a_has_fk and not b_has_fk:
                        parent_name, child_name = rel.entity_b, rel.entity_a
                    else:
                        parent_name, child_name = rel.entity_a, rel.entity_b
                        warnings.append(
                            f'1:1 relationship "{rel.name}" defaulted foreign key placement to "{child_name}" referencing "{parent_name}".'
                        )

            parent_entity = entity_map[parent_name]
            if len(parent_entity.primary_keys) != 1:
                raise SqlCompilationError(
                    message=(
                        f"Entity '{parent_name}' has a composite primary key; "
                        "single-column primary key is required for automatic FK placement."
                    ),
                    details={"entity": parent_name, "relationship": rel.name},
                )

            parent_pk_name = parent_entity.primary_keys[0]
            parent_pk_attr = next(
                a for a in parent_entity.attributes if a.name == parent_pk_name
            )
            fk_type = _fk_column_type(parent_pk_attr.sql_type)

            child_table = tables[child_name]
            col_by_lower = {c.name.lower(): c for c in child_table.columns}
            self_ref = parent_name == child_name

            # Disambiguate when self-referencing, parent uses generic "id", or name already exists on child
            if self_ref:
                preferred_fk_col = f"parent_{parent_pk_name}"
            elif parent_pk_name.lower() == "id" or parent_pk_name.lower() in col_by_lower:
                preferred_fk_col = f"{parent_name.lower()}_{parent_pk_name}"
            else:
                preferred_fk_col = parent_pk_name

            existing_col = _find_existing_fk_column(
                child_table,
                parent_name,
                parent_pk_name,
                rel.cardinality,
                self_ref,
            )
            is_one_to_one = rel.cardinality == "1:1"
            on_delete = rel.on_delete or "RESTRICT"

            if existing_col is not None:
                fk_col_name = existing_col.name
                if existing_col.type.upper() != fk_type.upper():
                    warnings.append(
                        f'Adjusted foreign key column "{child_name}"."{fk_col_name}" type from '
                        f'"{existing_col.type}" to "{fk_type}" to match "{parent_name}"."{parent_pk_name}".'
                    )
                    existing_col.type = fk_type
                existing_col.foreign_key = True
                existing_col.references_table = parent_name
                existing_col.references_column = parent_pk_name
                existing_col.on_delete = on_delete
                if is_one_to_one:
                    existing_col.unique = True
                    if fk_col_name not in child_table.unique_columns:
                        child_table.unique_columns.append(fk_col_name)
            else:
                fk_col_name = _unique_column_name(
                    preferred_fk_col, set(col_by_lower.keys())
                )
                new_col = CompiledColumn(
                    name=fk_col_name,
                    type=fk_type,
                    primary_key=False,
                    foreign_key=True,
                    nullable=False,
                    unique=is_one_to_one,
                    references_table=parent_name,
                    references_column=parent_pk_name,
                    on_delete=on_delete,
                )
                child_table.columns.append(new_col)
                if is_one_to_one and fk_col_name not in child_table.unique_columns:
                    child_table.unique_columns.append(fk_col_name)

            # Avoid duplicate FK constraints
            already_has_fk = any(
                fk.column_name == fk_col_name
                and fk.references_table == parent_name
                and fk.references_column == parent_pk_name
                for fk in child_table.foreign_keys
            )
            if not already_has_fk:
                constraint_name = f"fk_{child_name}_{fk_col_name}"
                child_table.foreign_keys.append(
                    CompiledForeignKey(
                        constraint_name=constraint_name,
                        column_name=fk_col_name,
                        references_table=parent_name,
                        references_column=parent_pk_name,
                        on_delete=on_delete,
                    )
                )

            # Preserve explicit user-defined attributes while warning about redundant parent descriptors
            redundant_names = _redundant_descriptor_names(parent_name)
            candidate_fk_names = set(_fk_candidate_names(parent_name, parent_pk_name, self_ref))
            for col in child_table.columns:
                if col.primary_key or col.foreign_key or col.name == fk_col_name:
                    continue
                col_lower = col.name.lower()
                if col_lower in redundant_names or col_lower in candidate_fk_names:
                    warn_msg = (
                        f'Table "{child_name}" already references "{parent_name}" via foreign key '
                        f'"{fk_col_name}"; attribute "{col.name}" was preserved and may be redundant unless intentionally kept.'
                    )
                    if warn_msg not in warnings:
                        warnings.append(warn_msg)

            compiled_relationships.append(
                CompiledRelationship(
                    name=rel.name,
                    from_table=child_name,
                    from_column=fk_col_name,
                    to_table=parent_name,
                    to_column=parent_pk_name,
                    cardinality=rel.cardinality,  # type: ignore[arg-type]
                )
            )

        elif rel.cardinality == "M:N":
            ent_a = entity_map[rel.entity_a]
            ent_b = entity_map[rel.entity_b]
            if len(ent_a.primary_keys) != 1 or len(ent_b.primary_keys) != 1:
                raise SqlCompilationError(
                    message=(
                        f"M:N relationship '{rel.name}' requires single-column primary keys on both entities."
                    ),
                    details={"relationship": rel.name},
                )

            pk_a_name = ent_a.primary_keys[0]
            pk_b_name = ent_b.primary_keys[0]
            pk_a_attr = next(a for a in ent_a.attributes if a.name == pk_a_name)
            pk_b_attr = next(a for a in ent_b.attributes if a.name == pk_b_name)

            junction_name = _resolve_junction_table_name(
                rel, existing_table_names_lower
            )
            existing_table_names_lower.add(junction_name.lower())

            if is_reserved_keyword(junction_name):
                warnings.append(
                    f'Junction table "{junction_name}" is a PostgreSQL reserved keyword and was safely quoted.'
                )

            # Disambiguate FK column names when both entities share a PK name or self-reference
            if rel.entity_a == rel.entity_b or pk_a_name.lower() == pk_b_name.lower():
                col_a_name = f"{rel.entity_a.lower()}_{pk_a_name}"
                col_b_name = f"{rel.entity_b.lower()}_{pk_b_name}"
                if col_a_name.lower() == col_b_name.lower():
                    col_a_name = f"{col_a_name}_a"
                    col_b_name = f"{col_b_name}_b"
            else:
                col_a_name = pk_a_name
                col_b_name = pk_b_name

            on_delete = rel.on_delete or "CASCADE"

            j_columns: list[CompiledColumn] = [
                CompiledColumn(
                    name=col_a_name,
                    type=_fk_column_type(pk_a_attr.sql_type),
                    primary_key=True,
                    foreign_key=True,
                    nullable=False,
                    unique=False,
                    references_table=rel.entity_a,
                    references_column=pk_a_name,
                    on_delete=on_delete,
                ),
                CompiledColumn(
                    name=col_b_name,
                    type=_fk_column_type(pk_b_attr.sql_type),
                    primary_key=True,
                    foreign_key=True,
                    nullable=False,
                    unique=False,
                    references_table=rel.entity_b,
                    references_column=pk_b_name,
                    on_delete=on_delete,
                ),
            ]
            j_pks: list[str] = [col_a_name, col_b_name]
            j_uniques: list[str] = []

            existing_j_cols = {col_a_name.lower(), col_b_name.lower()}
            for extra_attr in rel.attributes:
                if extra_attr.name.lower() in existing_j_cols:
                    continue
                existing_j_cols.add(extra_attr.name.lower())
                if extra_attr.primary_key:
                    # If relationship specifies an explicit surrogate PK, keep composite FK pair UNIQUE
                    j_pks = [extra_attr.name]
                    for col in j_columns:
                        col.primary_key = False
                j_columns.append(
                    CompiledColumn(
                        name=extra_attr.name,
                        type=extra_attr.sql_type,
                        primary_key=extra_attr.primary_key,
                        foreign_key=False,
                        nullable=extra_attr.nullable,
                        unique=extra_attr.unique,
                    )
                )
                if extra_attr.unique and not extra_attr.primary_key:
                    j_uniques.append(extra_attr.name)

            j_fks = [
                CompiledForeignKey(
                    constraint_name=f"fk_{junction_name}_{col_a_name}",
                    column_name=col_a_name,
                    references_table=rel.entity_a,
                    references_column=pk_a_name,
                    on_delete=on_delete,
                ),
                CompiledForeignKey(
                    constraint_name=f"fk_{junction_name}_{col_b_name}",
                    column_name=col_b_name,
                    references_table=rel.entity_b,
                    references_column=pk_b_name,
                    on_delete=on_delete,
                ),
            ]

            tables[junction_name] = CompiledTable(
                name=junction_name,
                is_junction=True,
                columns=j_columns,
                primary_keys=j_pks,
                foreign_keys=j_fks,
                unique_columns=j_uniques,
            )

            compiled_relationships.append(
                CompiledRelationship(
                    name=rel.name,
                    from_table=junction_name,
                    from_column=col_a_name,
                    to_table=rel.entity_a,
                    to_column=pk_a_name,
                    cardinality="M:N",
                )
            )
            compiled_relationships.append(
                CompiledRelationship(
                    name=rel.name,
                    from_table=junction_name,
                    from_column=col_b_name,
                    to_table=rel.entity_b,
                    to_column=pk_b_name,
                    cardinality="M:N",
                )
            )

    # 3. Order tables topologically and emit deterministic PostgreSQL DDL
    ordered_tables = _topological_sort_tables(tables)
    created_so_far: set[str] = set()
    deferred_fks: list[tuple[str, CompiledForeignKey]] = []

    schema_q = quote_identifier(validated.target_schema)
    statements: list[str] = [f"CREATE SCHEMA IF NOT EXISTS {schema_q};"]

    for table in ordered_tables:
        table_q = quote_identifier(table.name)
        lines: list[str] = []

        for col in table.columns:
            parts = [f"  {quote_identifier(col.name)} {col.type}"]
            if not col.nullable and not col.primary_key:
                parts.append("NOT NULL")
            elif col.primary_key:
                parts.append("NOT NULL")
            lines.append(" ".join(parts))

        # Primary key constraint
        pk_cols_q = ", ".join(quote_identifier(pk) for pk in table.primary_keys)
        pk_constraint_q = quote_identifier(f"pk_{table.name}")
        lines.append(f"  CONSTRAINT {pk_constraint_q} PRIMARY KEY ({pk_cols_q})")

        # Unique constraints (skip non-FK sole PK columns, always keep 1:1 FK UNIQUE constraints)
        seen_uniques: set[str] = set()
        fk_col_names = {c.name for c in table.columns if c.foreign_key}
        for u_col in table.unique_columns:
            if u_col in seen_uniques:
                continue
            if table.primary_keys == [u_col] and u_col not in fk_col_names:
                continue
            seen_uniques.add(u_col)
            uq_q = quote_identifier(f"uq_{table.name}_{u_col}")
            lines.append(f"  CONSTRAINT {uq_q} UNIQUE ({quote_identifier(u_col)})")

        # If junction table switched to a surrogate PK, enforce unique pair on the two FK columns
        if table.is_junction and len(table.primary_keys) == 1 and len(table.foreign_keys) == 2:
            fk_pair_cols = [fk.column_name for fk in table.foreign_keys]
            if fk_pair_cols[0] not in table.primary_keys:
                uq_pair_q = quote_identifier(f"uq_{table.name}_pair")
                pair_q = ", ".join(quote_identifier(c) for c in fk_pair_cols)
                lines.append(f"  CONSTRAINT {uq_pair_q} UNIQUE ({pair_q})")

        # Foreign key constraints (inline if parent already created or self-ref, else deferred)
        for fk in table.foreign_keys:
            if fk.references_table in created_so_far or fk.references_table == table.name:
                fk_name_q = quote_identifier(fk.constraint_name)
                col_q = quote_identifier(fk.column_name)
                ref_tbl_q = quote_identifier(fk.references_table)
                ref_col_q = quote_identifier(fk.references_column)
                lines.append(
                    f"  CONSTRAINT {fk_name_q} FOREIGN KEY ({col_q}) "
                    f"REFERENCES {schema_q}.{ref_tbl_q} ({ref_col_q}) "
                    f"ON DELETE {fk.on_delete}"
                )
            else:
                deferred_fks.append((table.name, fk))

        stmt = f"CREATE TABLE {schema_q}.{table_q} (\n" + ",\n".join(lines) + "\n);"
        statements.append(stmt)
        created_so_far.add(table.name)

    for table_name, fk in deferred_fks:
        tbl_q = quote_identifier(table_name)
        fk_name_q = quote_identifier(fk.constraint_name)
        col_q = quote_identifier(fk.column_name)
        ref_tbl_q = quote_identifier(fk.references_table)
        ref_col_q = quote_identifier(fk.references_column)
        stmt = (
            f"ALTER TABLE {schema_q}.{tbl_q}\n"
            f"  ADD CONSTRAINT {fk_name_q} FOREIGN KEY ({col_q}) "
            f"REFERENCES {schema_q}.{ref_tbl_q} ({ref_col_q}) "
            f"ON DELETE {fk.on_delete};"
        )
        statements.append(stmt)

    full_sql = (
        "-- Deterministic PostgreSQL DDL compiled by Sketch2Schema\n"
        + "\n\n".join(statements)
    )

    return CompiledSchemaPlan(
        project_id=validated.project_id,
        target_schema=validated.target_schema,
        sql=full_sql,
        statements=statements,
        tables=ordered_tables,
        relationships=compiled_relationships,
        warnings=warnings,
    )
