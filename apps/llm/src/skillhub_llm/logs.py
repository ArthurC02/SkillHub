from __future__ import annotations

import json
import logging
from contextvars import ContextVar
from datetime import UTC, datetime

from fastapi import Request
from starlette.types import ASGIApp, Receive, Scope, Send

_request_fields: ContextVar[dict[str, str] | None] = ContextVar("request_fields", default=None)


class JsonFormatter(logging.Formatter):
    def format(self, record: logging.LogRecord) -> str:
        entry = {
            "time": datetime.fromtimestamp(record.created, UTC).isoformat(),
            "level": "WARN" if record.levelno == logging.WARNING else record.levelname,
            "logger": record.name,
            "msg": record.getMessage(),
            **(_request_fields.get() or {}),
        }
        if record.exc_info:
            entry["exception"] = self.formatException(record.exc_info)
        return json.dumps(entry)


def configure_logging() -> None:
    root = logging.getLogger()
    if not root.handlers:
        root.addHandler(logging.StreamHandler())
    for name in (None, "uvicorn", "uvicorn.access"):
        for handler in logging.getLogger(name).handlers:
            handler.setFormatter(JsonFormatter())


class RequestLogFields:
    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        token = _request_fields.set({})
        await self.app(scope, receive, send)
        _request_fields.reset(token)


async def bind_run_id(request: Request) -> None:
    fields = _request_fields.get()
    if request.method != "POST":
        return
    try:
        body = await request.json()
    except ValueError:
        return
    run_id = body.get("run_id") if isinstance(body, dict) else None
    if fields is not None and isinstance(run_id, str) and run_id:
        fields["run_id"] = run_id
