---
paths:
  - "backend/**/*.py"
---
<!-- Sources: https://code.claude.com/docs/en/memory#path-specific-rules
     https://peps.python.org/pep-0008/ , https://peps.python.org/pep-0257/ , https://peps.python.org/pep-0695/ ,
     https://docs.python.org/3/library/typing.html , https://typing.python.org/en/latest/reference/best_practices.html ,
     https://docs.astral.sh/ruff/ , https://google.github.io/styleguide/pyguide.html
     CLAUDE.md and documentation/ win over this rule on any conflict. -->

# Python rules (backend/)

## Tooling
- Python **3.14** (`requires-python = ">=3.14"`, black `target-version = py314`).
- On the host: always `uv run …` / `uv add` / `uv sync` from `backend/`, never `python` or `pip`. Inside the backend container: `/opt/venv/bin/python`.
- Lint blocking in CI: **ruff** (`E, F, W, I, UP`) + **black --check**, line length 88. A hook runs `ruff --fix` + black after every edit and `ruff check` before each reply ends; `make lint` does the whole backend.
- No `# noqa` to silence a real problem: fix the code. A `# noqa` always names its code (`# noqa: E402`) and is only for an intentional pattern (late imports in `tests/conftest.py`, side-effect model imports in `alembic/env.py`).

## Style
- Naming: `snake_case` functions, variables and modules; `CapWords` classes; `UPPER_CASE` constants; `Error` suffix for exceptions; leading `_` for anything module-private (e.g. `_summary()` helpers in a router). ([source](https://peps.python.org/pep-0008/))
- Absolute imports (`from core.deps import require_app`, `from domains.media import rules`), ordered stdlib / third party / local (ruff `I` sorts them). Never `from x import *`.
- Modules named after what they hold (`rules.py`, `catalog.py`, `covers.py`), never `utils.py` or `helpers.py`.
- Every module starts with a docstring saying what it holds and, when relevant, which `documentation/` section it implements (`"""Request/response bodies of /api/media (see features.md "Media")."""`).
- Comments explain **why** (a constraint, a trade-off, a past bug), not what the next line does.
- Compare to `None` with `is` / `is not`; check types with `isinstance()`. No mutable default arguments. `pathlib.Path`, not `os.path`.
- No `print()`: `logging`.

## Exceptions and logging
- Never a bare `except:`. `except Exception` only at a boundary that logs and carries on (e.g. the startup sweep in `app.py`). Catch the narrowest exception, keep the `try` block minimal. ([source](https://peps.python.org/pep-0008/))
- Translate an exception with chaining: `raise SourceError(...) from err`.
- Never `assert` to validate input: raise an explicit exception (or `HTTPException` in a router).
- `logger = logging.getLogger(__name__)` at module level. `logger.info("user %s", uid)`, never an f-string in a log call. In an `except`: `logger.exception(...)`.
- Never log a password, token, cookie, API key or personal data.

## Typing
- Annotate parameters and return type of every new function.
- `X | None` and `X | Y`, never `Optional` / `Union`. Built-in generics (`list[int]`) and `collections.abc` (`Iterable`, `Sequence`, `Mapping`, `Callable`), never `typing.List`. ([source](https://typing.python.org/en/latest/reference/best_practices.html))
- Abstract types for parameters (`Sequence`, `Mapping`), concrete types for return values. Avoid `Any`: `object` when the value can be anything.
- PEP 695 syntax for generics and aliases (`def f[T](x: T) -> T`, `type Alias = …`). ([source](https://peps.python.org/pep-0695/))
- Closed sets of values: `enum.StrEnum` (stored as Postgres enums, see `database.md`) or `Literal[...]` for API-only choices.
- `TypedDict` for a fixed-shape dict, `Protocol` for structural typing, `Final` for constants, `@override` on a redefined method. ([source](https://docs.python.org/3/library/typing.html))
- Value object outside the ORM and Pydantic: `@dataclass(frozen=True, slots=True, kw_only=True)`.

## Learned from official docs
<!-- Filled by the learn-doc skill: one line per rule, with source link and date. -->
