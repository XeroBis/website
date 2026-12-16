"""/api/auth/mcp: a user's personal MCP tokens and the MCP's tool list.

See features.md "Auth" (`/mcp` page, API) and data-model.md `core.mcp_tokens`.
"""

from datetime import UTC, datetime

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from core import mcp_tokens
from core.database import get_db
from core.deps import require_mcp_user
from core.mcp_catalog import TOOLS, offered_access
from core.models import McpToken, User
from core.rate_limit import limiter
from domains.auth.schemas import (
    McpTokenCreate,
    McpTokenCreated,
    McpTokenOut,
    McpToolOut,
)

router = APIRouter(prefix="/api/auth/mcp", tags=["auth"])

TOO_MANY_TOKENS = (
    f"You already have {mcp_tokens.MAX_ACTIVE_TOKENS} active tokens: "
    "revoke one first"
)


@router.get("/tools", response_model=list[McpToolOut])
def list_tools(user: User = Depends(require_mcp_user)):
    """The MCP's tools for the apps the user can use."""
    return [tool for tool in TOOLS if user.can_use(tool.app)]


@router.get("/tokens", response_model=list[McpTokenOut])
def list_tokens(user: User = Depends(require_mcp_user), db: Session = Depends(get_db)):
    """Active tokens only (at most MAX_ACTIVE_TOKENS), newest first."""
    return db.scalars(
        select(McpToken)
        .where(McpToken.user_id == user.id, mcp_tokens.is_active())
        .order_by(McpToken.created_at.desc(), McpToken.id.desc())
    ).all()


@router.post(
    "/tokens", response_model=McpTokenCreated, status_code=status.HTTP_201_CREATED
)
@limiter.limit("10/hour")
def create_token(
    request: Request,
    payload: McpTokenCreate,
    user: User = Depends(require_mcp_user),
    db: Session = Depends(get_db),
):
    for app, level in payload.scopes.items():
        if not user.can_use(app) or level not in offered_access(app):
            raise HTTPException(
                status.HTTP_422_UNPROCESSABLE_CONTENT,
                f"The MCP offers no {level} access to {app} for you",
            )
    # Lock the user's row so two concurrent creations can't both pass the cap.
    db.execute(select(User.id).where(User.id == user.id).with_for_update())
    if mcp_tokens.count_active(db, user.id) >= mcp_tokens.MAX_ACTIVE_TOKENS:
        raise HTTPException(status.HTTP_409_CONFLICT, TOO_MANY_TOKENS)
    token = mcp_tokens.new_token()
    row = McpToken(
        user_id=user.id,
        label=payload.label,
        token_hash=mcp_tokens.hash_token(token),
        scopes=payload.scopes,
        expires_at=datetime.now(UTC) + mcp_tokens.TOKEN_LIFETIME,
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return McpTokenCreated.model_validate(
        {**McpTokenOut.model_validate(row).model_dump(), "token": token}
    )


@router.delete("/tokens/{token_id}", status_code=status.HTTP_204_NO_CONTENT)
def revoke_token(
    token_id: int,
    user: User = Depends(require_mcp_user),
    db: Session = Depends(get_db),
):
    row = db.scalar(
        select(McpToken).where(
            McpToken.id == token_id,
            McpToken.user_id == user.id,
            mcp_tokens.is_active(),
        )
    )
    if row is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Token not found")
    row.revoked_at = datetime.now(UTC)
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)
