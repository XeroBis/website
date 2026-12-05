---
paths:
  - "backend/core/models.py"
  - "backend/core/database.py"
  - "backend/domains/**/models.py"
  - "backend/alembic/**/*.py"
---
<!-- Sources: https://code.claude.com/docs/en/memory#path-specific-rules
     SQLAlchemy 2.x: https://docs.sqlalchemy.org/en/20/orm/declarative_tables.html , https://docs.sqlalchemy.org/en/20/orm/queryguide/relationships.html
     Alembic: https://alembic.sqlalchemy.org/en/latest/autogenerate.html
     CLAUDE.md, documentation/data-model.md and decisions.md win over this rule on any conflict. -->

# Database rules: SQLAlchemy 2 + Alembic + Postgres 18

## Models
- One Postgres schema per app plus `core` (`core/database.py` `SCHEMAS`). Every model sets `__table_args__ = {"schema": "<app>"}` (or a tuple ending with that dict when it also has constraints). A new schema is added to `SCHEMAS`.
- A new models module is imported in **both** `backend/alembic/env.py` and `backend/tests/conftest.py`, or autogenerate and the test schema miss it.
- Typed declarative style only: `Mapped[...]` + `mapped_column(...)`, `relationship()` typed with `Mapped[list[X]]` / `Mapped[X | None]`. No legacy `Column(...)`.
- Nullability comes from the annotation (`Mapped[str | None]`); strings that are "empty" store `""` only when the UI really has no "unknown" state.
- Constraint names come from `NAMING_CONVENTION`; for `CheckConstraint` give a short `name=` (it becomes `ck_<table>_<name>`).
- Invariants live in the database: `UniqueConstraint`, `CheckConstraint`, partial unique `Index(..., unique=True, postgresql_where=...)`, `ForeignKey(..., ondelete=...)` chosen on purpose (`CASCADE` for truly dependent rows, `RESTRICT`/`SET NULL` otherwise).
- Enums: `enum.StrEnum` in Python, stored as a Postgres enum **in the app's schema** (see `_pg_enum` in `domains/media/models.py`).
- Timestamps: `DateTime(timezone=True)` with `server_default=func.now()`; in Python `datetime.now(UTC)`, never naive datetimes.
- Index a column only when it is filtered or sorted on; FKs used in joins get one.
- Every table, column and rule change is written in `documentation/data-model.md` (section of that schema), in the same change.

## Queries
- 2.0 style: `db.scalars(select(X).where(...))`, `db.get(X, id)`, `db.execute(update(...))`. No legacy `db.query(...)`.
- No N+1: `selectinload(X.children)` for collections, `joinedload` / `contains_eager` for many-to-one, always naming the relationship. A list endpoint that serialises a relation loads it in the same query.
- Count and filter in SQL (`func.count()`, `exists()`), not by loading rows into Python.
- Raw SQL only through `text()` with bound parameters, never an f-string with a value in it.

## Transactions
- One request = one session (`get_db`). Commit once at the end of a write route; `db.refresh(obj)` if the response needs server defaults.
- A unique-violation race: catch `IntegrityError` around the `commit()`, `db.rollback()`, then answer 409/422 with a readable message.
- No slow external HTTP call while holding uncommitted writes: fetch first, then write.

## Migrations (Alembic)
- New migration: `cd backend && uv run alembic revision --autogenerate -m "<what changed>"` with the dev `db` up. **Read the generated file**: autogenerate misses or gets wrong enum changes, renames (drop + add = data loss), server defaults and `CREATE EXTENSION`.
- Enum types: create/drop them explicitly with the schema (`postgresql.ENUM(..., schema=..., create_type=...)`) and handle `ALTER TYPE … ADD VALUE` by hand.
- Every migration has a working `downgrade()`.
- Data migrations use `op.execute(sa.text(...))` or lightweight `sa.table()` definitions, never imports of the app's models (they change later).
- Never edit a migration already merged to `main` (prod ran it): add a new one.
- The backend container runs `alembic upgrade head` on start: after adding one, check `docker compose logs backend` shows it applied.

## Learned from official docs
<!-- Filled by the learn-doc skill: one line per rule, with source link and date. -->
