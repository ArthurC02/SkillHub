import asyncio
import io
import json
import logging
import subprocess
import sys
from unittest.mock import AsyncMock, patch

import httpx
import pytest

from skillhub_llm import gateway, injection
from skillhub_llm.app import app
from skillhub_llm.logs import JsonFormatter

AUTH = {"Authorization": "Bearer test-service-token"}

SERVER_SCRIPT = r"""
import logging, uvicorn
uvicorn.Config("skillhub_llm.app:app").load()
logging.getLogger("uvicorn.error").info("started")
logging.getLogger("uvicorn.access").info(
    '%s - "%s %s HTTP/%s" %d', "c:1", "GET", "/healthz", "1.1", 200
)
logging.getLogger("skillhub_llm.enrich").warning("line one\nline two \u4e2d\u6587")
"""


@pytest.fixture
def lines():
    stream = io.StringIO()
    handler = logging.StreamHandler(stream)
    handler.setFormatter(JsonFormatter())
    logging.getLogger().addHandler(handler)
    yield lambda: [
        entry
        for entry in map(json.loads, stream.getvalue().splitlines())
        if entry["logger"].startswith(("skillhub_llm", "uvicorn"))
    ]
    logging.getLogger().removeHandler(handler)


def injection_body(run_id: str, output: str = "done") -> dict:
    return {
        "run_id": run_id,
        "evaluation_id": "eval_01",
        "final_output": output,
        "trace_digest": {"entries": [], "complete": True},
    }


def client() -> httpx.AsyncClient:
    return httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://llm", headers=AUTH
    )


def gateway_answering(handler):
    return patch.object(injection, "TRANSPORT", httpx.MockTransport(handler))


def summary(entries: list[dict]) -> list[tuple]:
    return [(e["msg"], e.get("run_id")) for e in entries]


def test_run_id_is_logged_for_its_request_and_for_no_later_one(lines):
    async def scenario() -> None:
        async with client() as http:
            await http.post("/v1/check-injection", json=injection_body("run-1"))
            logging.getLogger("uvicorn.error").error("between requests")
            await http.post("/embed", json={"texts": ["a"]})

    gateway_client = AsyncMock()
    gateway_client.embeddings.with_raw_response.create.side_effect = RuntimeError
    with (
        gateway_answering(lambda _: httpx.Response(500)),
        patch("skillhub_llm.app._client", return_value=gateway_client),
    ):
        asyncio.run(scenario())

    assert summary(lines()) == [
        ("check-injection: gateway answered 500", "run-1"),
        ("between requests", None),
        ("embedding call failed (RuntimeError)", None),
    ]


def test_concurrent_requests_keep_their_own_run_id(lines):
    async def scenario() -> None:
        both_in_flight = asyncio.Barrier(2)

        async def answer(request: httpx.Request) -> httpx.Response:
            await asyncio.wait_for(both_in_flight.wait(), 5)
            return httpx.Response(501 if b"first" in request.content else 504)

        with gateway_answering(answer):
            async with client() as http:
                await asyncio.gather(
                    http.post("/v1/check-injection", json=injection_body("run-a", "first")),
                    http.post("/v1/check-injection", json=injection_body("run-b", "second")),
                )

    asyncio.run(scenario())

    assert sorted(summary(lines())) == [
        ("check-injection: gateway answered 501", "run-a"),
        ("check-injection: gateway answered 504", "run-b"),
    ]


def test_refusal_before_the_handler_names_the_run(lines, monkeypatch):
    async def refused(base_url: str, key: str, transport=None) -> bool:
        return False

    monkeypatch.setattr(gateway, "key_has_finite_budget", refused)

    async def scenario() -> None:
        async with client() as http:
            await http.post("/v1/check-injection", json=injection_body("run-9"))

    asyncio.run(scenario())

    assert [(e["level"], e["run_id"]) for e in lines()] == [("ERROR", "run-9")]


def test_unhandled_exception_is_one_line_with_traceback_and_run_id(lines):
    async def scenario() -> None:
        async with client() as http:
            try:
                await http.post("/v1/check-injection", json=injection_body("run-x"))
            except RuntimeError:
                logging.getLogger("uvicorn.error").exception("Exception in ASGI application\n")

    with patch.object(injection, "material", side_effect=RuntimeError("boom")):
        asyncio.run(scenario())

    [entry] = lines()
    assert entry["run_id"] == "run-x"
    assert entry["msg"] == "Exception in ASGI application\n"
    assert entry["exception"].startswith("Traceback (most recent call last):\n")
    assert entry["exception"].endswith("RuntimeError: boom")


def test_server_and_service_loggers_write_one_json_object_per_line():
    done = subprocess.run(
        [sys.executable, "-c", SERVER_SCRIPT],
        capture_output=True,
        text=True,
        check=True,
        timeout=60,
    )

    out = [json.loads(line) for line in done.stdout.splitlines()]
    err = [json.loads(line) for line in done.stderr.splitlines()]
    assert [(e["level"], e["logger"], e["msg"]) for e in out] == [
        ("INFO", "uvicorn.access", 'c:1 - "GET /healthz HTTP/1.1" 200')
    ]
    assert [(e["level"], e["logger"], e["msg"]) for e in err] == [
        ("INFO", "uvicorn.error", "started"),
        ("WARN", "skillhub_llm.enrich", "line one\nline two \u4e2d\u6587"),
    ]
    assert all("run_id" not in e and e["time"].endswith("+00:00") for e in out + err)
