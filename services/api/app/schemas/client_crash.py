from __future__ import annotations

from pydantic import BaseModel, Field


class ClientCrashRequest(BaseModel):
    message: str = Field(min_length=1, max_length=500)
    stack: str | None = Field(default=None, max_length=4000)
    fatal: bool = False
    platform: str | None = Field(default=None, max_length=32)
    app_version: str | None = Field(default=None, max_length=32)


class ClientCrashResponse(BaseModel):
    accepted: bool = True
