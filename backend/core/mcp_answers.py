"""The base of every MCP tool's answer model (features.md "MCP").

An answer leaves out its null fields: on a page of entries most of them are
null (no series, no season, no rating yet…) and only cost the model tokens.
Give each nullable field a `None` default, so the tool's output schema does not
list it as required and a strict client accepts the answer without it.
"""

from pydantic import BaseModel, SerializerFunctionWrapHandler, model_serializer


class McpAnswer(BaseModel):
    @model_serializer(mode="wrap")
    def _drop_nulls(self, handler: SerializerFunctionWrapHandler) -> dict[str, object]:
        # Nested answers drop their own nulls: each is an McpAnswer too.
        return {key: value for key, value in handler(self).items() if value is not None}
