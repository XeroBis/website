"""Building and serializing entries, shared by workouts, templates and saved
circuits (see models.py: the three use the same relationship names)."""

from dataclasses import dataclass

from fastapi import HTTPException, status
from sqlalchemy import func, select
from sqlalchemy.orm import Session, aliased

from domains.workout import models as m
from domains.workout import schemas as s


@dataclass(frozen=True)
class Kind:
    """The tables holding one kind of container's circuits, exercises and sets."""

    circuit: type | None
    exercise: type
    set: type
    equipment: type
    setting: type


WORKOUT = Kind(
    m.WorkoutCircuit,
    m.WorkoutExercise,
    m.WorkoutSet,
    m.WorkoutExerciseEquipment,
    m.WorkoutExerciseSetting,
)
TEMPLATE = Kind(
    m.TemplateCircuit,
    m.TemplateExercise,
    m.TemplateSet,
    m.TemplateExerciseEquipment,
    m.TemplateExerciseSetting,
)
SAVED_CIRCUIT = Kind(
    None,
    m.SavedCircuitExercise,
    m.SavedCircuitSet,
    m.SavedCircuitExerciseEquipment,
    m.SavedCircuitExerciseSetting,
)


def set_values(set_) -> dict:
    return {field: getattr(set_, field) for field in s.SET_FIELDS}


def equipment_ids(member) -> list[int]:
    """The equipment ticked on an exercise entry: a DB row, an input
    (`equipment_ids`) or an output (`equipments`)."""
    if hasattr(member, "equipment_links"):
        return [link.equipment_id for link in member.equipment_links]
    if hasattr(member, "equipment_ids"):
        return list(member.equipment_ids)
    return [equipment.id for equipment in member.equipments]


def setting_values(member) -> dict[int, str | float]:
    """Setting id -> value on an exercise entry: a DB row, an input or an
    output (all three have `setting_values` with `setting_id` and `value`)."""
    return {v.setting_id: v.value for v in getattr(member, "setting_values", [])}


def _value_columns(value: str | float) -> dict:
    if isinstance(value, str):
        return {"value_text": value, "value_number": None}
    return {"value_text": None, "value_number": float(value)}


# ── build ────────────────────────────────────────────────────────────────────


def _exercise_row(kind: Kind, member, position: int):
    return kind.exercise(
        exercise_id=member.exercise_id,
        position=position,
        sets=[kind.set(**set_values(set_)) for set_ in member.sets],
        equipment_links=[kind.equipment(equipment_id=i) for i in equipment_ids(member)],
        setting_values=[
            kind.setting(setting_id=i, **_value_columns(value))
            for i, value in setting_values(member).items()
        ],
    )


def set_equipments(row, kind: Kind, ids: list[int]) -> None:
    """Replace an exercise row's equipment, keeping the links that stay (a
    link removed and added back would collide on its primary key). Values of
    the unticked equipment's settings go."""
    kept = [link for link in row.equipment_links if link.equipment_id in ids]
    have = {link.equipment_id for link in kept}
    row.equipment_links = kept + [
        kind.equipment(equipment_id=i) for i in ids if i not in have
    ]
    row.setting_values = [
        v for v in row.setting_values if v.setting.equipment_id in ids
    ]


def set_setting_values(row, kind: Kind, values: dict[int, str | float]) -> None:
    """Replace an exercise row's setting values, updating the rows that stay
    (same primary key reason as `set_equipments`)."""
    kept = []
    for v in row.setting_values:
        if v.setting_id in values:
            for column, value in _value_columns(values[v.setting_id]).items():
                setattr(v, column, value)
            kept.append(v)
    have = {v.setting_id for v in kept}
    row.setting_values = kept + [
        kind.setting(setting_id=i, **_value_columns(value))
        for i, value in values.items()
        if i not in have
    ]


def build(container, kind: Kind, entries: list) -> None:
    """Replace a workout's or template's entries. `entries` are `EntryIn`s, or
    any objects with the same attributes (`exercise_id`, `sets`, …; equipment
    as `equipment_ids` or `equipments`)."""
    container.exercises = []
    container.circuits = []
    for position, entry in enumerate(entries):
        if entry.type == "circuit":
            circuit = kind.circuit(
                name=entry.name,
                duration_minutes=entry.duration_minutes,
                rounds=entry.rounds,
                position=position,
            )
            for i, member in enumerate(entry.exercises):
                row = _exercise_row(kind, member, i)
                circuit.exercises.append(row)
                container.exercises.append(row)
            container.circuits.append(circuit)
        else:
            container.exercises.append(_exercise_row(kind, entry, position))


def build_members(circuit, kind: Kind, members: list) -> None:
    """Replace a saved circuit's exercises."""
    circuit.exercises = [
        _exercise_row(kind, member, i) for i, member in enumerate(members)
    ]


def members(entries: list) -> list:
    """Every exercise of `entries`, circuit members included."""
    result = []
    for entry in entries:
        if getattr(entry, "type", "exercise") == "circuit":
            result.extend(entry.exercises)
        else:
            result.append(entry)
    return result


def check_exercises_exist(db: Session, ids: set[int]) -> None:
    found = set(db.scalars(select(m.Exercise.id).where(m.Exercise.id.in_(ids))))
    if ids - found:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Exercise not found")


def check_equipments(db: Session, exercises: list) -> None:
    """Each exercise's ticked equipment must be one of its own (422)."""
    pairs = {(e.exercise_id, i) for e in exercises for i in e.equipment_ids}
    if not pairs:
        return
    links = m.exercise_equipments.c
    linked = set(
        db.execute(
            select(links.exercise_id, links.equipment_id).where(
                links.exercise_id.in_({exercise_id for exercise_id, _ in pairs})
            )
        ).all()
    )
    if pairs - linked:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            "Equipment not available for this exercise",
        )


def check_settings(db: Session, exercises: list) -> None:
    """Each value is for a setting of an equipment ticked on its entry, of the
    setting's type (422)."""
    ids = {i for e in exercises for i in setting_values(e)}
    if not ids:
        return
    settings = {
        st.id: st
        for st in db.scalars(
            select(m.EquipmentSetting).where(m.EquipmentSetting.id.in_(ids))
        )
    }
    for e in exercises:
        ticked = set(equipment_ids(e))
        for setting_id, value in setting_values(e).items():
            setting = settings.get(setting_id)
            if setting is None or setting.equipment_id not in ticked:
                raise HTTPException(
                    status.HTTP_422_UNPROCESSABLE_CONTENT,
                    "Setting not available for this entry's equipment",
                )
            if (setting.type == "number") == isinstance(value, str):
                raise HTTPException(
                    status.HTTP_422_UNPROCESSABLE_CONTENT,
                    f"{setting.name} takes a {setting.type}",
                )


def check_entries(db: Session, entries: list) -> None:
    """Exercises exist (404), their equipment is theirs and their setting
    values fit (422)."""
    exercises = members(entries)
    check_exercises_exist(db, {e.exercise_id for e in exercises})
    check_equipments(db, exercises)
    check_settings(db, exercises)


def latest_setting_values(
    db: Session, user_id: int, exercise_id: int, equipment_id: int
) -> dict[int, str | float]:
    """The equipment's setting values on the user's latest completed entry of
    this exercise that has some, to pre-fill a session's entry."""
    we, v, st = m.WorkoutExercise, m.WorkoutExerciseSetting, m.EquipmentSetting

    def of_equipment(value, setting):
        return (
            select(value)
            .join(setting, setting.id == value.setting_id)
            .where(setting.equipment_id == equipment_id)
        )

    # Aliased inside, or the outer query would correlate them away.
    v2, st2 = aliased(v), aliased(st)
    latest = (
        select(we.id)
        .join(m.Workout, m.Workout.id == we.workout_id)
        .where(
            m.Workout.user_id == user_id,
            m.Workout.status == "completed",
            we.exercise_id == exercise_id,
            of_equipment(v2, st2).where(v2.workout_exercise_id == we.id).exists(),
        )
        .order_by(m.Workout.date.desc(), m.Workout.id.desc(), we.position.desc())
        .limit(1)
        .scalar_subquery()
    )
    rows = db.scalars(of_equipment(v, st).where(v.workout_exercise_id == latest))
    return {row.setting_id: row.value for row in rows}


def prefill_settings(
    db: Session, user_id: int, row: m.WorkoutExercise, equipment_ids: list[int]
) -> None:
    """Give each of these equipment ticked on a session's entry, if it has no
    value there yet, the values from the user's latest entry with it."""
    db.flush()  # so each value's `setting` loads
    have = {v.setting.equipment_id for v in row.setting_values}
    values = setting_values(row)
    for equipment_id in equipment_ids:
        if equipment_id not in have:
            values |= latest_setting_values(db, user_id, row.exercise_id, equipment_id)
    set_setting_values(row, WORKOUT, values)


def name_taken(db: Session, model, user_id: int, name: str, exclude_id=None) -> bool:
    """Whether the user already has a template/saved circuit with this name."""
    query = select(model.id).where(
        model.user_id == user_id, func.lower(model.name) == name.lower()
    )
    if exclude_id is not None:
        query = query.where(model.id != exclude_id)
    return db.scalar(query) is not None


# ── serialize ────────────────────────────────────────────────────────────────


def exercise_out(row) -> s.ExerciseEntryOut:
    return s.ExerciseEntryOut(
        id=row.id,
        exercise_id=row.exercise_id,
        exercise=s.ExerciseOut.model_validate(row.exercise),
        sets=[s.SetOut.model_validate(set_) for set_ in row.sets],
        equipments=equipments_out(row),
        setting_values=setting_values_out(row),
    )


def setting_values_out(row) -> list[s.SettingValueOut]:
    """An exercise row's setting values, by equipment name then setting."""
    names = {eq.id: eq.name.lower() for eq in equipments_out(row)}
    values = sorted(
        row.setting_values,
        key=lambda v: (names.get(v.setting.equipment_id, ""), v.setting.position),
    )
    return [
        s.SettingValueOut(
            setting_id=v.setting_id,
            equipment_id=v.setting.equipment_id,
            name=v.setting.name,
            type=v.setting.type,
            value=v.value,
        )
        for v in values
    ]


def equipments_out(row) -> list[s.EquipmentOut]:
    """An exercise row's equipment, by name."""
    return sorted(
        (s.EquipmentOut.model_validate(link.equipment) for link in row.equipment_links),
        key=lambda equipment: equipment.name.lower(),
    )


def circuit_out(circuit) -> s.CircuitEntryOut:
    return s.CircuitEntryOut(
        id=circuit.id,
        name=circuit.name,
        duration_minutes=circuit.duration_minutes,
        rounds=circuit.rounds,
        exercises=[exercise_out(row) for row in circuit.exercises],
    )


def top_level(container) -> list:
    """Top-level exercise rows and circuits, in their shared position order."""
    items = [row for row in container.exercises if row.circuit_id is None]
    items += list(container.circuits)
    return sorted(items, key=lambda item: item.position)


def entries_out(container) -> list:
    # Exercise rows have sets, circuits don't.
    return [
        exercise_out(item) if hasattr(item, "sets") else circuit_out(item)
        for item in top_level(container)
    ]


def workout_out(workout: m.Workout) -> s.WorkoutOut:
    return s.WorkoutOut(
        id=workout.id,
        user_id=workout.user_id,
        status=workout.status,
        date=workout.date,
        duration_minutes=workout.duration_minutes,
        started_at=workout.started_at,
        ended_at=workout.ended_at,
        exercises=entries_out(workout),
    )


def template_out(template: m.Template) -> s.TemplateOut:
    return s.TemplateOut(
        id=template.id,
        user_id=template.user_id,
        name=template.name,
        exercises=entries_out(template),
    )


def saved_circuit_out(circuit: m.SavedCircuit) -> s.SavedCircuitOut:
    return s.SavedCircuitOut(
        id=circuit.id,
        name=circuit.name,
        duration_minutes=circuit.duration_minutes,
        rounds=circuit.rounds,
        exercises=[exercise_out(row) for row in circuit.exercises],
    )
