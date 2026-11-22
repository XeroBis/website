"""`/api/tools`: the paint mixer's paints and saved recipes.

Every route needs the `tools` app (`require_app`) and only sees the current
user's rows: anyone else's id is a 404.
"""

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from core.database import get_db
from core.deps import require_app
from core.models import User
from domains.tools import schemas
from domains.tools.models import Paint, PaintRecipe

router = APIRouter(prefix="/api/tools", tags=["tools"])

tools_user = require_app("tools")

MAX_PAINTS = 12

# What a first visit starts with (data-model.md "Default paints").
DEFAULT_PAINTS = (
    ("Blue", "#1b3a8c"),
    ("Red", "#c62828"),
    ("Yellow", "#f5c400"),
    ("White", "#ffffff"),
    ("Black", "#1a1a1a"),
)


def _paints(db: Session, user: User) -> list[Paint]:
    return list(
        db.scalars(
            select(Paint)
            .where(Paint.user_id == user.id)
            .order_by(Paint.position, Paint.id)
        )
    )


def _get_paint(db: Session, user: User, paint_id: int) -> Paint:
    paint = db.get(Paint, paint_id)
    if paint is None or paint.user_id != user.id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Paint not found")
    return paint


def _commit_name(db: Session) -> None:
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(
            status.HTTP_409_CONFLICT, "A paint with this name already exists"
        ) from None


# ── paints ───────────────────────────────────────────────────────────────────


@router.get("/paints", response_model=list[schemas.PaintOut])
def list_paints(user: User = Depends(tools_user), db: Session = Depends(get_db)):
    paints = _paints(db, user)
    if not paints:
        db.add_all(
            Paint(user_id=user.id, name=name, color=color, position=i)
            for i, (name, color) in enumerate(DEFAULT_PAINTS)
        )
        db.commit()
        paints = _paints(db, user)
    return paints


@router.post("/paints", response_model=schemas.PaintOut, status_code=201)
def create_paint(
    body: schemas.PaintIn,
    user: User = Depends(tools_user),
    db: Session = Depends(get_db),
):
    count, last = db.execute(
        select(func.count(), func.max(Paint.position)).where(Paint.user_id == user.id)
    ).one()
    if count >= MAX_PAINTS:
        raise HTTPException(status.HTTP_409_CONFLICT, f"At most {MAX_PAINTS} paints")
    paint = Paint(
        user_id=user.id,
        position=(last if last is not None else -1) + 1,
        **body.model_dump(),
    )
    db.add(paint)
    _commit_name(db)
    db.refresh(paint)
    return paint


@router.patch("/paints/{paint_id}", response_model=schemas.PaintOut)
def update_paint(
    paint_id: int,
    body: schemas.PaintUpdate,
    user: User = Depends(tools_user),
    db: Session = Depends(get_db),
):
    paint = _get_paint(db, user, paint_id)
    for field, value in body.model_dump(exclude_unset=True).items():
        if value is None:
            raise HTTPException(422, f"{field} can't be null")
        setattr(paint, field, value)
    _commit_name(db)
    db.refresh(paint)
    return paint


@router.delete("/paints/{paint_id}", status_code=204)
def delete_paint(
    paint_id: int, user: User = Depends(tools_user), db: Session = Depends(get_db)
):
    db.delete(_get_paint(db, user, paint_id))
    db.commit()


# ── recipes ──────────────────────────────────────────────────────────────────


@router.get("/recipes", response_model=list[schemas.RecipeOut])
def list_recipes(user: User = Depends(tools_user), db: Session = Depends(get_db)):
    return db.scalars(
        select(PaintRecipe)
        .where(PaintRecipe.user_id == user.id)
        .order_by(PaintRecipe.created_at.desc(), PaintRecipe.id.desc())
    ).all()


@router.post("/recipes", response_model=schemas.RecipeOut, status_code=201)
def create_recipe(
    body: schemas.RecipeIn,
    user: User = Depends(tools_user),
    db: Session = Depends(get_db),
):
    recipe = PaintRecipe(user_id=user.id, **body.model_dump())
    db.add(recipe)
    db.commit()
    db.refresh(recipe)
    return recipe


@router.delete("/recipes/{recipe_id}", status_code=204)
def delete_recipe(
    recipe_id: int, user: User = Depends(tools_user), db: Session = Depends(get_db)
):
    recipe = db.get(PaintRecipe, recipe_id)
    if recipe is None or recipe.user_id != user.id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Recipe not found")
    db.delete(recipe)
    db.commit()
