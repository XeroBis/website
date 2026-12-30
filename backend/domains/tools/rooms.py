"""`/api/tools/rooms` and `/api/tools/furniture`: the room planner's rooms,
their named layouts, and the user's catalogue of custom furniture
(features.md "Tools", `/rooms`).

Every route needs the `tools` app and only sees the user's own rows: anyone
else's id is a 404. The page saves a room's shape and a layout's items whole,
as JSON documents validated by `schemas`.
"""

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel
from sqlalchemy import ColumnElement, func, select
from sqlalchemy.orm import Session, selectinload

from core.database import get_db
from core.deps import require_app
from core.models import User
from domains.tools import schemas
from domains.tools.models import Furniture, Room, RoomLayout

router = APIRouter(prefix="/api/tools", tags=["tools"])

tools_user = require_app("tools")

MAX_ROOMS = 50
MAX_LAYOUTS = 20
MAX_FURNITURE = 100
FIRST_LAYOUT = "Layout 1"


def _count(db: Session, model: type, *where: ColumnElement[bool]) -> int:
    return db.scalar(select(func.count()).select_from(model).where(*where))


def _too_many(what: str, limit: int) -> HTTPException:
    return HTTPException(status.HTTP_409_CONFLICT, f"At most {limit} {what}")


def _get_room(db: Session, user: User, room_id: int) -> Room:
    room = db.get(Room, room_id)
    if room is None or room.user_id != user.id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Room not found")
    return room


def _get_layout(db: Session, user: User, room_id: int, layout_id: int) -> RoomLayout:
    room = _get_room(db, user, room_id)
    layout = db.get(RoomLayout, layout_id)
    if layout is None or layout.room_id != room.id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Layout not found")
    return layout


def _get_furniture(db: Session, user: User, furniture_id: int) -> Furniture:
    piece = db.get(Furniture, furniture_id)
    if piece is None or piece.user_id != user.id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Furniture not found")
    return piece


def _add_furniture(
    db: Session, user: User, bodies: list[schemas.FurnitureIn]
) -> list[Furniture]:
    count = _count(db, Furniture, Furniture.user_id == user.id)
    if count + len(bodies) > MAX_FURNITURE:
        raise _too_many("pieces of furniture", MAX_FURNITURE)
    pieces = [
        Furniture(
            user_id=user.id,
            name=body.name,
            boxes=[b.model_dump(mode="json") for b in body.boxes],
        )
        for body in bodies
    ]
    db.add_all(pieces)
    db.commit()
    for piece in pieces:
        db.refresh(piece)
    return pieces


def _layout(name: str, items: list[schemas.Item]) -> RoomLayout:
    return RoomLayout(name=name, items=[i.model_dump(mode="json") for i in items])


def _apply(row: object, body: BaseModel, json_fields: tuple[str, ...]) -> None:
    """Applies a PATCH body: only the fields sent, none of them null."""
    for field in body.model_fields_set:
        value = getattr(body, field)
        if value is None:
            raise HTTPException(422, f"{field} can't be null")
        if field in json_fields:
            value = [v.model_dump(mode="json") for v in value]
        setattr(row, field, value)


# ── rooms ────────────────────────────────────────────────────────────────────


@router.get("/rooms", response_model=list[schemas.RoomSummary])
def list_rooms(user: User = Depends(tools_user), db: Session = Depends(get_db)):
    return db.scalars(
        select(Room)
        .where(Room.user_id == user.id)
        .options(selectinload(Room.layouts))
        .order_by(Room.updated_at.desc(), Room.id.desc())
    ).all()


@router.post(
    "/rooms", response_model=schemas.RoomDetail, status_code=status.HTTP_201_CREATED
)
def create_room(
    body: schemas.RoomIn,
    user: User = Depends(tools_user),
    db: Session = Depends(get_db),
):
    if _count(db, Room, Room.user_id == user.id) >= MAX_ROOMS:
        raise _too_many("rooms", MAX_ROOMS)
    layouts = [_layout(lay.name, lay.items) for lay in body.layouts]
    room = Room(
        user_id=user.id,
        name=body.name,
        height=body.height,
        rects=[r.model_dump(mode="json") for r in body.rects],
        openings=[o.model_dump(mode="json") for o in body.openings],
        layouts=layouts or [_layout(FIRST_LAYOUT, [])],
    )
    db.add(room)
    db.commit()
    db.refresh(room)
    return room


@router.get("/rooms/{room_id}", response_model=schemas.RoomDetail)
def get_room(
    room_id: int, user: User = Depends(tools_user), db: Session = Depends(get_db)
):
    return _get_room(db, user, room_id)


@router.patch("/rooms/{room_id}", response_model=schemas.RoomOut)
def update_room(
    room_id: int,
    body: schemas.RoomUpdate,
    user: User = Depends(tools_user),
    db: Session = Depends(get_db),
):
    room = _get_room(db, user, room_id)
    _apply(room, body, ("rects", "openings"))
    # Either one may come alone: check the room as it will be saved.
    if not schemas.windows_fit(
        schemas.RoomOut.model_validate(room).openings, room.height
    ):
        raise HTTPException(422, schemas.WINDOW_TOO_HIGH)
    db.commit()
    db.refresh(room)
    return room


@router.delete("/rooms/{room_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_room(
    room_id: int, user: User = Depends(tools_user), db: Session = Depends(get_db)
):
    db.delete(_get_room(db, user, room_id))
    db.commit()


@router.post(
    "/rooms/{room_id}/duplicate",
    response_model=schemas.RoomDetail,
    status_code=status.HTTP_201_CREATED,
)
def duplicate_room(
    room_id: int, user: User = Depends(tools_user), db: Session = Depends(get_db)
):
    room = _get_room(db, user, room_id)
    if _count(db, Room, Room.user_id == user.id) >= MAX_ROOMS:
        raise _too_many("rooms", MAX_ROOMS)
    copy = Room(
        user_id=user.id,
        name=f"{room.name} (copy)"[:100],
        height=room.height,
        rects=room.rects,
        openings=room.openings,
        layouts=[RoomLayout(name=lay.name, items=lay.items) for lay in room.layouts],
    )
    db.add(copy)
    db.commit()
    db.refresh(copy)
    return copy


# ── layouts ──────────────────────────────────────────────────────────────────


@router.post(
    "/rooms/{room_id}/layouts",
    response_model=schemas.LayoutOut,
    status_code=status.HTTP_201_CREATED,
)
def create_layout(
    room_id: int,
    body: schemas.LayoutIn,
    user: User = Depends(tools_user),
    db: Session = Depends(get_db),
):
    room = _get_room(db, user, room_id)
    if _count(db, RoomLayout, RoomLayout.room_id == room.id) >= MAX_LAYOUTS:
        raise _too_many("layouts per room", MAX_LAYOUTS)
    layout = _layout(body.name, body.items)
    room.layouts.append(layout)
    room.updated_at = func.now()
    db.commit()
    db.refresh(layout)
    return layout


@router.patch("/rooms/{room_id}/layouts/{layout_id}", response_model=schemas.LayoutOut)
def update_layout(
    room_id: int,
    layout_id: int,
    body: schemas.LayoutUpdate,
    user: User = Depends(tools_user),
    db: Session = Depends(get_db),
):
    layout = _get_layout(db, user, room_id, layout_id)
    _apply(layout, body, ("items",))
    layout.room.updated_at = func.now()
    db.commit()
    db.refresh(layout)
    return layout


@router.delete(
    "/rooms/{room_id}/layouts/{layout_id}", status_code=status.HTTP_204_NO_CONTENT
)
def delete_layout(
    room_id: int,
    layout_id: int,
    user: User = Depends(tools_user),
    db: Session = Depends(get_db),
):
    layout = _get_layout(db, user, room_id, layout_id)
    if _count(db, RoomLayout, RoomLayout.room_id == room_id) <= 1:
        raise HTTPException(
            status.HTTP_409_CONFLICT, "A room keeps at least one layout"
        )
    layout.room.updated_at = func.now()
    db.delete(layout)
    db.commit()


# ── furniture catalogue ──────────────────────────────────────────────────────


@router.get("/furniture", response_model=list[schemas.FurnitureOut])
def list_furniture(user: User = Depends(tools_user), db: Session = Depends(get_db)):
    return db.scalars(
        select(Furniture)
        .where(Furniture.user_id == user.id)
        .order_by(func.lower(Furniture.name), Furniture.id)
    ).all()


@router.post(
    "/furniture",
    response_model=schemas.FurnitureOut,
    status_code=status.HTTP_201_CREATED,
)
def create_furniture(
    body: schemas.FurnitureIn,
    user: User = Depends(tools_user),
    db: Session = Depends(get_db),
):
    return _add_furniture(db, user, [body])[0]


@router.post(
    "/furniture/import",
    response_model=list[schemas.FurnitureOut],
    status_code=status.HTTP_201_CREATED,
)
def import_furniture(
    body: schemas.FurnitureImport,
    user: User = Depends(tools_user),
    db: Session = Depends(get_db),
):
    """Adds every piece, in the order sent, or none of them."""
    return _add_furniture(db, user, body.pieces)


@router.patch("/furniture/{furniture_id}", response_model=schemas.FurnitureOut)
def update_furniture(
    furniture_id: int,
    body: schemas.FurnitureUpdate,
    user: User = Depends(tools_user),
    db: Session = Depends(get_db),
):
    piece = _get_furniture(db, user, furniture_id)
    _apply(piece, body, ("boxes",))
    db.commit()
    db.refresh(piece)
    return piece


@router.delete("/furniture/{furniture_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_furniture(
    furniture_id: int, user: User = Depends(tools_user), db: Session = Depends(get_db)
):
    db.delete(_get_furniture(db, user, furniture_id))
    db.commit()
