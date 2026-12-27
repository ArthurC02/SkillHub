from __future__ import annotations

import argparse
from collections import Counter
import datetime
import hashlib
import json
import re
import sys
from pathlib import Path

from judge_regression import judge

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "packages/api-stub-py/src"))

from skillhub_api_stub.generated.models import JudgeRunRequest, JudgeRunResponse  # noqa: E402


def snake_keys(value):
    if isinstance(value, list):
        return [snake_keys(item) for item in value]
    if not isinstance(value, dict):
        return value
    return {
        re.sub(
            r"([a-z0-9])([A-Z])", r"\1_\2", re.sub(r"(.)([A-Z][a-z]+)", r"\1_\2", key)
        ).lower(): snake_keys(item)
        for key, item in value.items()
    }


def captured_request(record: dict) -> dict:
    if set(record["request"]) | {"ModelRole"} != {
        "RunID",
        "EvaluationID",
        "Skill",
        "UserPrompt",
        "Criteria",
        "Rubric",
        "FinalOutput",
        "Artifacts",
        "TraceDigest",
        "Truncation",
        "ModelRole",
        "Within",
    }:
        raise ValueError("unsupported capture fields")
    request = snake_keys(record["request"])
    within = request.pop("within")
    if type(within) is not int:
        raise ValueError("Within must be nanoseconds")
    if within:
        request["timeout_seconds"] = within / 1_000_000_000
    for key in ("skill", "rubric", "model_role"):
        if not request.get(key):
            request.pop(key, None)
    request["criteria"] = wire_items(request["criteria"], ("instructions", "evidence_excerpt"))
    request["artifacts"] = wire_items(request["artifacts"], ("content_type", "text_excerpt"))
    request["trace_digest"]["entries"] = request["trace_digest"]["entries"] or []
    if "rubric" in request:
        request["rubric"]["items"] = wire_items(request["rubric"]["items"], ("weight",))
    JudgeRunRequest.model_validate(request)
    return request


def wire_items(items, optional):
    return [
        {
            key: value
            for key, value in item.items()
            if key not in optional or value not in (None, "")
        }
        for item in items or []
    ]


def verdict_changes(record: dict, response: dict) -> dict:
    before = {
        item["CriterionID"]: item["Result"]
        for item in ((record.get("judgement") or {}).get("Criteria") or [])
    }
    after = {
        item["criterion_id"]: item["result"] for item in response["verdict"]["criterion_results"]
    }
    return {
        key: {"before": before.get(key), "after": after.get(key)}
        for key in before.keys() | after.keys()
        if before.get(key) != after.get(key)
    }


def criterion_coverage(request: dict, response: dict) -> dict:
    expected = {item["id"] for item in request["criteria"]}
    returned = Counter(item["criterion_id"] for item in response["verdict"]["criterion_results"])
    return {
        "missing": sorted(expected - returned.keys()),
        "unexpected": sorted(returned.keys() - expected),
        "duplicate": sorted(key for key, count in returned.items() if count > 1),
    }


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Replay a captured judge-<run_id>.json without rebuilding or truncating its evidence. Default: validate only; --execute calls the Judge and can spend money."
    )
    parser.add_argument("capture", type=Path)
    parser.add_argument("--execute", action="store_true")
    parser.add_argument(
        "--out", type=Path, help="append-only replay JSONL; required with --execute"
    )
    parser.add_argument("--judge-url", default="http://127.0.0.1:8010/judge-run")
    args = parser.parse_args()
    if args.execute != (args.out is not None):
        parser.error("--execute and --out must be supplied together")
    if args.out and (
        args.out.resolve() == args.capture.resolve()
        or (args.out.exists() and args.out.samefile(args.capture))
    ):
        parser.error("--out must differ from the capture")
    raw = args.capture.read_bytes()
    try:
        record = json.loads(raw)
        request = captured_request(record)
    except (ValueError, KeyError, TypeError, AttributeError):
        parser.error("invalid or unsupported captured Judge request; no request sent")
    fingerprint = hashlib.sha256(
        json.dumps(request, ensure_ascii=False, sort_keys=True).encode()
    ).hexdigest()
    print(
        f"validated request sha256={fingerprint}; criteria={len(request['criteria'])}; trace_entries={len(request['trace_digest']['entries'])}"
    )
    if not args.execute:
        print("validation only; no network, database, model calls or output writes")
        return
    with args.out.open("a", encoding="utf-8", newline="\n") as output:
        response = judge(request, args.judge_url)
        try:
            JudgeRunResponse.model_validate(response)
        except ValueError:
            parser.error("invalid Judge response; no replay appended")
        changes = verdict_changes(record, response)
        coverage = criterion_coverage(request, response)
        row = {
            "replayed_at": datetime.datetime.now(datetime.UTC).isoformat(),
            "capture_sha256": hashlib.sha256(raw).hexdigest(),
            "request_sha256": fingerprint,
            "response": response,
            "criterion_changes": changes,
            "criterion_coverage": coverage,
            "comparison": "model verdicts only; no ground truth or platform evidence revalidation",
        }
        output.write(json.dumps(row, ensure_ascii=False) + "\n")
    print(
        f"appended one replay; changed criteria={len(changes)}; missing={len(coverage['missing'])}; duplicate={len(coverage['duplicate'])}; accuracy unmeasured"
    )


if __name__ == "__main__":
    main()
