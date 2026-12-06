"""workout backfill entry equipments

Every exercise entry recorded before entry equipment existed (no equipment
ticked yet) gets all of its exercise's equipment: workouts, templates and
saved circuits. Entries that already have equipment are left as they are.

Revision ID: 0021
Revises: 0020
Create Date: 2026-12-06 21:00:00.000000

"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0021"
down_revision: str | None = "0020"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

# (entry table, its equipment link table, the link's entry column)
ENTRY_TABLES = (
    ("workout_exercises", "workout_exercise_equipments", "workout_exercise_id"),
    ("template_exercises", "template_exercise_equipments", "template_exercise_id"),
    (
        "saved_circuit_exercises",
        "saved_circuit_exercise_equipments",
        "circuit_exercise_id",
    ),
)


def upgrade() -> None:
    for entries, links, entry_col in ENTRY_TABLES:
        op.execute(sa.text(f"""
            INSERT INTO workout.{links} ({entry_col}, equipment_id)
            SELECT e.id, ee.equipment_id
            FROM workout.{entries} e
            JOIN workout.exercise_equipments ee ON ee.exercise_id = e.exercise_id
            WHERE NOT EXISTS (
                SELECT 1 FROM workout.{links} l WHERE l.{entry_col} = e.id
            )
            """))


def downgrade() -> None:
    # Backfilled links can't be told apart from ones picked by hand: keep them.
    pass
