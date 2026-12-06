"""Catalog writes shared by the exercise and equipment routes and the admin
import."""

from fastapi import HTTPException, status
from sqlalchemy import delete, exists, func, or_, select, update
from sqlalchemy.orm import Session

from domains.workout import models as m
from domains.workout import schemas as s


def equipments_by_name(db: Session, names: list[str]) -> list[m.Equipment]:
    """Existing equipments matched case-insensitively; the others are created."""
    if not names:
        return []
    existing = {
        eq.name.lower(): eq
        for eq in db.scalars(
            select(m.Equipment).where(
                func.lower(m.Equipment.name).in_([n.lower() for n in names])
            )
        )
    }
    result = []
    for name in names:
        eq = existing.get(name.lower())
        if eq is None:
            eq = existing[name.lower()] = m.Equipment(name=name)
            db.add(eq)
        result.append(eq)
    return result


def apply_exercise(db: Session, exercise: m.Exercise, body: s.ExerciseIn) -> None:
    exercise.name = body.name
    exercise.type = body.type
    exercise.muscles = [
        m.ExerciseMuscle(muscle=mu.name, intensity=mu.intensity) for mu in body.muscles
    ]
    exercise.equipments = equipments_by_name(db, body.equipments)
    if exercise.id is not None:
        _drop_entry_equipments(
            db, exercise.id, [eq.id for eq in exercise.equipments if eq.id is not None]
        )


# Each entry-equipment link table and setting value table, with its entry
# column and entry table.
_ENTRY_EQUIPMENTS = (
    (m.WorkoutExerciseEquipment.workout_exercise_id, m.WorkoutExercise),
    (m.TemplateExerciseEquipment.template_exercise_id, m.TemplateExercise),
    (m.SavedCircuitExerciseEquipment.circuit_exercise_id, m.SavedCircuitExercise),
)
_ENTRY_SETTINGS = (
    (m.WorkoutExerciseSetting.workout_exercise_id, m.WorkoutExercise),
    (m.TemplateExerciseSetting.template_exercise_id, m.TemplateExercise),
    (m.SavedCircuitExerciseSetting.circuit_exercise_id, m.SavedCircuitExercise),
)


def _drop_entry_equipments(db: Session, exercise_id: int, kept: list[int]) -> None:
    """Entries of the exercise lose the equipment it no longer has, and those
    equipment's setting values; their sets stay readable."""
    for entry_column, entry in _ENTRY_EQUIPMENTS:
        link = entry_column.class_
        db.execute(
            delete(link).where(
                link.equipment_id.not_in(kept),
                entry_column.in_(
                    select(entry.id).where(entry.exercise_id == exercise_id)
                ),
            )
        )
    dropped = select(m.EquipmentSetting.id).where(
        m.EquipmentSetting.equipment_id.not_in(kept)
    )
    for entry_column, entry in _ENTRY_SETTINGS:
        value = entry_column.class_
        db.execute(
            delete(value).where(
                value.setting_id.in_(dropped),
                entry_column.in_(
                    select(entry.id).where(entry.exercise_id == exercise_id)
                ),
            )
        )


def _setting_has_values(db: Session, setting_id: int) -> bool:
    return db.scalar(
        select(
            or_(
                *(
                    exists().where(entry_column.class_.setting_id == setting_id)
                    for entry_column, _ in _ENTRY_SETTINGS
                )
            )
        )
    )


def apply_equipment_settings(
    db: Session, equipment: m.Equipment, settings: list[s.EquipmentSettingIn]
) -> None:
    """Make the equipment's settings these, in this order: an item with an
    `id` keeps that setting (422 if it isn't one of the equipment's; 409 to
    change its type once it has values), one without is created, and a
    setting left out is deleted with its values."""
    current = {setting.id: setting for setting in equipment.settings}
    result = []
    for position, item in enumerate(settings):
        if item.id is None:
            setting = m.EquipmentSetting()
        elif item.id not in current:
            raise HTTPException(
                status.HTTP_422_UNPROCESSABLE_CONTENT, "Unknown setting"
            )
        else:
            setting = current[item.id]
            if setting.type != item.type and _setting_has_values(db, setting.id):
                raise HTTPException(
                    status.HTTP_409_CONFLICT,
                    f"{setting.name} has values: its type can't change",
                )
        setting.name = item.name
        setting.type = item.type
        setting.position = position
        result.append(setting)
    equipment.settings = result


def exercise_in_use(exercise_id_column):
    """SQL condition: the exercise is used by a workout, template or circuit."""
    return or_(
        *(
            exists().where(model.exercise_id == exercise_id_column)
            for model in (m.WorkoutExercise, m.TemplateExercise, m.SavedCircuitExercise)
        )
    )


# Each table pointing at an exercise, with the column of its container.
_USES = (
    (m.WorkoutExercise, m.WorkoutExercise.workout_id),
    (m.TemplateExercise, m.TemplateExercise.template_id),
    (m.SavedCircuitExercise, m.SavedCircuitExercise.circuit_id),
)


def exercise_usage(db: Session, exercise_id: int) -> s.ExerciseUsage:
    workouts, templates, circuits = (
        db.scalar(
            select(func.count(func.distinct(container))).where(
                model.exercise_id == exercise_id
            )
        )
        for model, container in _USES
    )
    return s.ExerciseUsage(workouts=workouts, templates=templates, circuits=circuits)


def merge_exercise(db: Session, source: m.Exercise, target: m.Exercise) -> None:
    """Point every entry using `source` at `target` (sets and ticked equipment
    untouched), then delete `source`. `target` gains the source's equipment,
    so the moved entries' equipment stays among its own. The caller commits,
    so it's all or nothing."""
    target.equipments += [eq for eq in source.equipments if eq not in target.equipments]
    db.flush()
    source_id, target_id = source.id, target.id
    for model, _ in _USES:
        db.execute(
            update(model)
            .where(model.exercise_id == source_id)
            .values(exercise_id=target_id)
        )
    db.execute(delete(m.Exercise).where(m.Exercise.id == source_id))
