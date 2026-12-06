"""The shared catalog: muscles, exercises, equipments. Any workout user reads
and adds; only admins edit and delete."""

from fastapi import APIRouter, Depends, HTTPException, Response, status
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from core.database import get_db
from core.deps import require_admin
from core.models import User
from domains.workout import models as m
from domains.workout import schemas as s
from domains.workout.access import not_found, workout_user
from domains.workout.catalog import (
    apply_equipment_settings,
    apply_exercise,
    exercise_in_use,
    exercise_usage,
    merge_exercise,
)
from domains.workout.muscles import MUSCLES

router = APIRouter(tags=["workout"])


@router.get("/muscles", response_model=list[str])
def list_muscles(_: User = Depends(workout_user)):
    return list(MUSCLES)


def _commit_or_conflict(db: Session, what: str) -> None:
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(
            status.HTTP_409_CONFLICT, f"An {what} with this name already exists"
        ) from None


# ── exercises ────────────────────────────────────────────────────────────────


def _exercise_or_404(db: Session, exercise_id: int) -> m.Exercise:
    exercise = db.get(m.Exercise, exercise_id)
    if exercise is None:
        raise not_found("Exercise")
    return exercise


@router.get("/exercises", response_model=list[s.ExerciseOut])
def list_exercises(_: User = Depends(workout_user), db: Session = Depends(get_db)):
    return db.scalars(select(m.Exercise).order_by(func.lower(m.Exercise.name))).all()


@router.get("/exercises/{exercise_id}", response_model=s.ExerciseOut)
def get_exercise(
    exercise_id: int, _: User = Depends(workout_user), db: Session = Depends(get_db)
):
    return _exercise_or_404(db, exercise_id)


@router.post(
    "/exercises", response_model=s.ExerciseOut, status_code=status.HTTP_201_CREATED
)
def create_exercise(
    body: s.ExerciseIn, _: User = Depends(workout_user), db: Session = Depends(get_db)
):
    exercise = m.Exercise()
    apply_exercise(db, exercise, body)
    db.add(exercise)
    _commit_or_conflict(db, "exercise")
    db.refresh(exercise)
    return exercise


@router.put("/exercises/{exercise_id}", response_model=s.ExerciseOut)
def update_exercise(
    exercise_id: int,
    body: s.ExerciseIn,
    _: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    exercise = _exercise_or_404(db, exercise_id)
    apply_exercise(db, exercise, body)
    _commit_or_conflict(db, "exercise")
    db.refresh(exercise)
    return exercise


@router.delete("/exercises/{exercise_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_exercise(
    exercise_id: int, _: User = Depends(require_admin), db: Session = Depends(get_db)
):
    exercise = _exercise_or_404(db, exercise_id)
    if db.scalar(select(exercise_in_use(exercise.id))):
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            "This exercise is used by a workout, template or circuit",
        )
    db.delete(exercise)
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/exercises/{exercise_id}/usage", response_model=s.ExerciseUsage)
def get_exercise_usage(
    exercise_id: int, _: User = Depends(require_admin), db: Session = Depends(get_db)
):
    return exercise_usage(db, _exercise_or_404(db, exercise_id).id)


@router.post("/exercises/{exercise_id}/merge", response_model=s.ExerciseOut)
def merge_exercise_into(
    exercise_id: int,
    body: s.ExerciseMergeIn,
    _: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    """Move every entry using this exercise onto `into_id`, then delete it."""
    if body.into_id == exercise_id:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            "An exercise can't be merged into itself",
        )
    source = _exercise_or_404(db, exercise_id)
    target = _exercise_or_404(db, body.into_id)
    merge_exercise(db, source, target)
    db.commit()
    return target


# ── equipments ───────────────────────────────────────────────────────────────


def _equipment_or_404(db: Session, equipment_id: int) -> m.Equipment:
    equipment = db.get(m.Equipment, equipment_id)
    if equipment is None:
        raise not_found("Equipment")
    return equipment


@router.get("/equipments", response_model=list[s.EquipmentOut])
def list_equipments(_: User = Depends(workout_user), db: Session = Depends(get_db)):
    return db.scalars(select(m.Equipment).order_by(func.lower(m.Equipment.name))).all()


@router.post(
    "/equipments", response_model=s.EquipmentOut, status_code=status.HTTP_201_CREATED
)
def create_equipment(
    body: s.EquipmentIn, _: User = Depends(workout_user), db: Session = Depends(get_db)
):
    equipment = m.Equipment(name=body.name)
    apply_equipment_settings(
        db,
        equipment,
        [st.model_copy(update={"id": None}) for st in body.settings or []],
    )
    db.add(equipment)
    _commit_or_conflict(db, "equipment")
    db.refresh(equipment)
    return equipment


@router.put("/equipments/{equipment_id}", response_model=s.EquipmentOut)
def update_equipment(
    equipment_id: int,
    body: s.EquipmentIn,
    _: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    equipment = _equipment_or_404(db, equipment_id)
    equipment.name = body.name
    if body.settings is not None:
        apply_equipment_settings(db, equipment, body.settings)
    _commit_or_conflict(db, "equipment")
    db.refresh(equipment)
    return equipment


@router.delete("/equipments/{equipment_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_equipment(
    equipment_id: int, _: User = Depends(require_admin), db: Session = Depends(get_db)
):
    db.delete(_equipment_or_404(db, equipment_id))
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)
