"""Import/export in the old app's JSON formats (see features.md "File formats").

Exercises and equipment are referenced by name, matched case-insensitively.
Imports skip (and report) items naming an unknown exercise, an equipment its
exercise doesn't have, or a setting value its equipment doesn't fit, workouts identical to one the user already has, and
templates/circuits whose name the user already uses.
"""

from collections.abc import Iterable
from dataclasses import dataclass
from types import SimpleNamespace

from pydantic import ValidationError
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from domains.workout import entries
from domains.workout import models as m
from domains.workout import schemas as s
from domains.workout.catalog import apply_equipment_settings, apply_exercise

# ── export ───────────────────────────────────────────────────────────────────


def _sets_file(row) -> list[dict]:
    return [
        {k: v for k, v in entries.set_values(set_).items() if v is not None}
        for set_ in row.sets
    ]


def _member_file(row) -> dict:
    result = {
        "type": "exercise",
        "exercise_name": row.exercise.name,
        "sets": _sets_file(row),
    }
    # Only when ticked, so files without equipment keep their old shape.
    if row.equipment_links:
        equipments = entries.equipments_out(row)
        result["equipments"] = [eq.name for eq in equipments]
        names = {eq.id: eq.name for eq in equipments}
        if row.setting_values:
            result["settings"] = [
                {
                    "equipment": names[v.equipment_id],
                    "name": v.name,
                    "value": v.value,
                }
                for v in entries.setting_values_out(row)
            ]
    return result


def _circuit_fields(circuit) -> dict:
    return {
        "name": circuit.name,
        "duration_minutes": circuit.duration_minutes,
        "rounds": circuit.rounds,
    }


def _entries_file(container) -> list[dict]:
    result = []
    for item in entries.top_level(container):
        if hasattr(item, "sets"):
            result.append(_member_file(item))
        else:
            result.append(
                {"type": "circuit", **_circuit_fields(item)}
                | {"exercises": [_member_file(row) for row in item.exercises]}
            )
    return result


def workout_file(workout: m.Workout) -> dict:
    return {
        "date": workout.date.isoformat(),
        "duration_minutes": workout.duration_minutes,
        "exercises": _entries_file(workout),
    }


def template_file(template: m.Template) -> dict:
    return {"name": template.name, "exercises": _entries_file(template)}


def circuit_file(circuit: m.SavedCircuit) -> dict:
    return _circuit_fields(circuit) | {
        "exercises": [_member_file(row) for row in circuit.exercises]
    }


# ── import helpers ───────────────────────────────────────────────────────────


def _names(file_entries) -> set[str]:
    return {member.exercise_name for member in entries.members(file_entries)}


def exercise_ids_by_name(db: Session, names: set[str]) -> dict[str, int]:
    """Lowercased name -> exercise id, for the names that exist."""
    if not names:
        return {}
    rows = db.execute(
        select(func.lower(m.Exercise.name), m.Exercise.id).where(
            func.lower(m.Exercise.name).in_([n.lower() for n in names])
        )
    )
    return dict(rows.all())


def equipment_ids_by_name(
    db: Session, exercise_ids: Iterable[int]
) -> dict[tuple[int, str], int]:
    """(exercise id, lowercased equipment name) -> equipment id, for each
    equipment of these exercises."""
    links = m.exercise_equipments.c
    rows = db.execute(
        select(links.exercise_id, func.lower(m.Equipment.name), m.Equipment.id)
        .join(m.Equipment, m.Equipment.id == links.equipment_id)
        .where(links.exercise_id.in_(set(exercise_ids)))
    )
    return {(exercise_id, name): eq_id for exercise_id, name, eq_id in rows}


def settings_by_name(
    db: Session, equipment_ids: Iterable[int]
) -> dict[tuple[int, str], m.EquipmentSetting]:
    """(equipment id, lowercased setting name) -> setting."""
    rows = db.scalars(
        select(m.EquipmentSetting).where(
            m.EquipmentSetting.equipment_id.in_(set(equipment_ids))
        )
    )
    return {(st.equipment_id, st.name.lower()): st for st in rows}


@dataclass(frozen=True, slots=True)
class Lookup:
    """Names in a file -> ids, for the exercises, equipment and settings that
    exist."""

    exercises: dict[str, int]
    equipments: dict[tuple[int, str], int]
    settings: dict[tuple[int, str], m.EquipmentSetting]

    @classmethod
    def load(cls, db: Session, names: set[str]) -> Lookup:
        exercises = exercise_ids_by_name(db, names)
        equipments = equipment_ids_by_name(db, exercises.values())
        return cls(exercises, equipments, settings_by_name(db, equipments.values()))

    def setting(self, exercise_id: int, value) -> m.EquipmentSetting | None:
        """The setting a file value names, if its equipment is the exercise's."""
        equipment_id = self.equipments.get((exercise_id, value.equipment.lower()))
        return self.settings.get((equipment_id, value.name.lower()))


def _missing(file_entries, ids: Lookup) -> str | None:
    """Why the entries can't be imported (the first unknown name), if so."""
    exercises = entries.members(file_entries)
    missing = sorted(
        {
            e.exercise_name
            for e in exercises
            if e.exercise_name.lower() not in ids.exercises
        }
    )
    if missing:
        return f"unknown exercise: {missing[0]}"
    for e in exercises:
        exercise_id = ids.exercises[e.exercise_name.lower()]
        for name in e.equipments:
            if (exercise_id, name.lower()) not in ids.equipments:
                return f"unknown equipment for {e.exercise_name}: {name}"
        ticked = {name.lower() for name in e.equipments}
        for value in e.settings:
            label = f"{e.exercise_name}: {value.equipment} {value.name}"
            setting = ids.setting(exercise_id, value)
            if setting is None or value.equipment.lower() not in ticked:
                return f"unknown setting for {label}"
            if (setting.type == "number") == isinstance(value.value, str):
                return f"{setting.type} expected for {label}"
    return None


def _resolved(file_entries, ids: Lookup) -> list:
    """File entries -> objects `entries.build` accepts (exercise ids)."""

    def member(f):
        exercise_id = ids.exercises[f.exercise_name.lower()]
        return SimpleNamespace(
            exercise_id=exercise_id,
            sets=f.sets,
            equipment_ids=[
                ids.equipments[(exercise_id, name.lower())] for name in f.equipments
            ],
            setting_values=[
                SimpleNamespace(
                    setting_id=ids.setting(exercise_id, v).id, value=v.value
                )
                for v in f.settings
                if v.value != ""
            ],
        )

    result = []
    for entry in file_entries:
        if entry.type == "circuit":
            result.append(
                SimpleNamespace(
                    type="circuit",
                    name=entry.name,
                    duration_minutes=entry.duration_minutes,
                    rounds=entry.rounds,
                    exercises=[member(f) for f in entry.exercises],
                )
            )
        else:
            result.append(SimpleNamespace(type="exercise", **vars(member(entry))))
    return result


def _set_key(set_) -> tuple:
    return tuple(
        None if v is None else float(v) for v in entries.set_values(set_).values()
    )


def _member_key(member) -> tuple:
    return (
        member.exercise_id,
        tuple(_set_key(st) for st in member.sets),
        tuple(sorted(entries.equipment_ids(member))),
        tuple(sorted(entries.setting_values(member).items())),
    )


def _entries_key(items) -> tuple:
    """Comparable form of entries, from resolved file entries or DB rows."""
    key = []
    for item in items:
        # Exercise rows (and resolved file exercises) have sets, circuits don't.
        if not hasattr(item, "sets"):
            key.append(
                (
                    "circuit",
                    item.name,
                    item.duration_minutes,
                    item.rounds,
                    tuple(_member_key(row) for row in item.exercises),
                )
            )
        else:
            key.append(("exercise", *_member_key(item)))
    return tuple(key)


def _workout_key(day, duration, items) -> tuple:
    return (day, duration, _entries_key(items))


# ── imports ──────────────────────────────────────────────────────────────────


def import_workouts(
    db: Session, user_id: int, files: list[s.WorkoutFile], result: s.ImportResult
) -> None:
    """Adds to `result`; the caller commits."""
    days = {f.date for f in files}
    seen = {
        _workout_key(w.date, w.duration_minutes, entries.top_level(w))
        for w in db.scalars(
            select(m.Workout).where(
                m.Workout.user_id == user_id,
                m.Workout.status == "completed",
                m.Workout.date.in_(days),
            )
        )
    }
    ids = Lookup.load(db, {n for f in files for n in _names(f.exercises)})
    for f in files:
        missing = _missing(f.exercises, ids)
        if missing:
            result.skipped += 1
            result.ignored.append(f"{f.date} ({missing})")
            continue
        resolved = _resolved(f.exercises, ids)
        key = _workout_key(f.date, f.duration_minutes, resolved)
        if key in seen:
            result.skipped += 1
            result.ignored.append(f"{f.date} (already there)")
            continue
        seen.add(key)
        workout = m.Workout(
            user_id=user_id,
            status="completed",
            date=f.date,
            duration_minutes=f.duration_minutes,
        )
        entries.build(workout, entries.WORKOUT, resolved)
        db.add(workout)
        result.created += 1


def _taken_names(db: Session, model, user_id: int) -> set[str]:
    return {
        name.lower()
        for name in db.scalars(select(model.name).where(model.user_id == user_id))
    }


def import_templates(
    db: Session, user_id: int, files: list[s.TemplateFile], result: s.ImportResult
) -> None:
    taken = _taken_names(db, m.Template, user_id)
    ids = Lookup.load(db, {n for f in files for n in _names(f.exercises)})
    for f in files:
        missing = _missing(f.exercises, ids)
        if missing:
            result.skipped += 1
            result.ignored.append(f"{f.name} ({missing})")
        elif f.name.lower() in taken:
            result.skipped += 1
            result.ignored.append(f"{f.name} (name already used)")
        else:
            taken.add(f.name.lower())
            template = m.Template(user_id=user_id, name=f.name)
            entries.build(template, entries.TEMPLATE, _resolved(f.exercises, ids))
            db.add(template)
            result.created += 1


def import_circuits(
    db: Session, user_id: int, files: list[s.SavedCircuitFile], result: s.ImportResult
) -> None:
    taken = _taken_names(db, m.SavedCircuit, user_id)
    ids = Lookup.load(db, {n for f in files for n in _names(f.exercises)})
    for f in files:
        missing = _missing(f.exercises, ids)
        if missing:
            result.skipped += 1
            result.ignored.append(f"{f.name} ({missing})")
        elif f.name.lower() in taken:
            result.skipped += 1
            result.ignored.append(f"{f.name} (name already used)")
        else:
            taken.add(f.name.lower())
            circuit = m.SavedCircuit(
                user_id=user_id,
                name=f.name,
                duration_minutes=f.duration_minutes,
                rounds=f.rounds,
            )
            entries.build_members(
                circuit, entries.SAVED_CIRCUIT, _resolved(f.exercises, ids)
            )
            db.add(circuit)
            result.created += 1


# ── catalog (admin) ──────────────────────────────────────────────────────────


def exercise_file(exercise: m.Exercise) -> dict:
    return {
        "name": exercise.name,
        "type": exercise.type,
        "muscles": [
            {"name": mu.muscle, "intensity": mu.intensity} for mu in exercise.muscles
        ],
        "equipments": [eq.name for eq in exercise.equipments],
    }


def import_exercises(db: Session, files: list[s.ExerciseFile]) -> s.ImportResult:
    """Creates or updates by name; a row failing validation is skipped."""
    result = s.ImportResult()
    by_name = {
        exercise.name.lower(): exercise for exercise in db.scalars(select(m.Exercise))
    }
    for f in files:
        try:
            body = s.ExerciseIn.model_validate(f.model_dump())
        except ValidationError as exc:
            result.skipped += 1
            reason = exc.errors()[0]["msg"].removeprefix("Value error, ")
            result.ignored.append(f"{f.name} ({reason})")
            continue
        exercise = by_name.get(body.name.lower())
        if exercise is None:
            exercise = by_name[body.name.lower()] = m.Exercise()
            db.add(exercise)
            result.created += 1
        else:
            result.updated += 1
        apply_exercise(db, exercise, body)
        db.flush()
    return result


def equipment_file(equipment: m.Equipment) -> str | dict:
    """A plain name, or `{name, settings}` when it has some."""
    if not equipment.settings:
        return equipment.name
    return {
        "name": equipment.name,
        "settings": [{"name": st.name, "type": st.type} for st in equipment.settings],
    }


def import_equipments(
    db: Session, files: list[str | s.EquipmentFile]
) -> s.ImportResult:
    """Creates the equipments not there yet; a row failing validation is
    skipped."""
    result = s.ImportResult()
    taken = {name.lower() for name in db.scalars(select(m.Equipment.name))}
    for f in files:
        raw = f if isinstance(f, str) else f.model_dump()
        if isinstance(f, str) and not f.strip():
            continue
        try:
            body = s.EquipmentIn.model_validate(
                {"name": raw} if isinstance(raw, str) else raw
            )
        except ValidationError as exc:
            result.skipped += 1
            label = (raw if isinstance(raw, str) else raw["name"]).strip()
            label = label if len(label) <= 40 else f"{label[:40]}…"
            reason = exc.errors()[0]["msg"].removeprefix("Value error, ")
            result.ignored.append(f"{label} ({reason})")
            continue
        if body.name.lower() in taken:
            result.skipped += 1
            result.ignored.append(f"{body.name} (already there)")
            continue
        taken.add(body.name.lower())
        equipment = m.Equipment(name=body.name)
        apply_equipment_settings(db, equipment, body.settings or [])
        db.add(equipment)
        result.created += 1
    return result
