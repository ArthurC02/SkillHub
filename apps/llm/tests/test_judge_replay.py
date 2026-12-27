import copy
import importlib.util
import json
import sys
from pathlib import Path
from unittest.mock import patch

import pytest

TOOLS = Path(__file__).resolve().parents[3] / "tools/eval-regression"
SPEC = importlib.util.spec_from_file_location("replay_judge", TOOLS / "replay_judge.py")
replay = importlib.util.module_from_spec(SPEC)
with patch.object(sys, "path", [str(TOOLS), *sys.path]):
    SPEC.loader.exec_module(replay)


@pytest.fixture
def capture():
    return {
        "request": {
            "RunID": "permanent-run",
            "EvaluationID": "evaluation-1",
            "Skill": {"Name": "sample", "Summary": "summarise rows"},
            "UserPrompt": "PRIVATE-PROMPT-SENTINEL",
            "Criteria": [
                {
                    "ID": "c1",
                    "Text": "counts rows",
                    "Instructions": "use CSV",
                    "EvidenceExcerpt": "example,2",
                }
            ],
            "Rubric": {
                "Items": [
                    {"ID": "c1", "Text": "quote count", "Weight": 2.5, "EvidenceRequired": True}
                ]
            },
            "FinalOutput": "example count is 2",
            "Artifacts": [
                {
                    "Path": "result.csv",
                    "SizeBytes": 10,
                    "ContentType": "text/csv",
                    "TextExcerpt": "example,2\n",
                }
            ],
            "TraceDigest": {
                "Complete": False,
                "Entries": [
                    {
                        "TraceEventID": "event-1",
                        "OccurredAt": "2026-01-01T00:00:00Z",
                        "Type": "tool_call",
                        "Excerpt": " exact excerpt [not rebuilt JSON] \n",
                    }
                ],
            },
            "Truncation": ["final_output", "trace_digest.entries[].excerpt"],
            "ModelRole": "skillhub-judge-panel-2",
            "Within": 1_500_000_000,
        },
        "judgement": {"Criteria": [{"CriterionID": "c1", "Result": "passed"}]},
    }


def test_captured_request_preserves_all_evidence_and_does_not_mutate_capture(capture):
    original = copy.deepcopy(capture)
    assert replay.captured_request(capture) == {
        "run_id": "permanent-run",
        "evaluation_id": "evaluation-1",
        "skill": {"name": "sample", "summary": "summarise rows"},
        "user_prompt": "PRIVATE-PROMPT-SENTINEL",
        "criteria": [
            {
                "id": "c1",
                "text": "counts rows",
                "instructions": "use CSV",
                "evidence_excerpt": "example,2",
            }
        ],
        "rubric": {
            "items": [{"id": "c1", "text": "quote count", "weight": 2.5, "evidence_required": True}]
        },
        "final_output": "example count is 2",
        "artifacts": [
            {
                "path": "result.csv",
                "size_bytes": 10,
                "content_type": "text/csv",
                "text_excerpt": "example,2\n",
            }
        ],
        "trace_digest": {
            "complete": False,
            "entries": [
                {
                    "trace_event_id": "event-1",
                    "occurred_at": "2026-01-01T00:00:00Z",
                    "type": "tool_call",
                    "excerpt": " exact excerpt [not rebuilt JSON] \n",
                }
            ],
        },
        "truncation": ["final_output", "trace_digest.entries[].excerpt"],
        "model_role": "skillhub-judge-panel-2",
        "timeout_seconds": 1.5,
    }
    assert capture == original


def test_empty_optional_fields_follow_the_go_wire_shape(capture):
    request = capture["request"]
    request.update(Skill=None, Rubric=None, ModelRole="", Within=0, Artifacts=None)
    request["Criteria"][0].update(Instructions="", EvidenceExcerpt="")
    request["TraceDigest"]["Entries"] = None
    converted = replay.captured_request(capture)
    assert not {"skill", "rubric", "model_role", "timeout_seconds"} & converted.keys()
    assert converted["criteria"] == [{"id": "c1", "text": "counts rows"}]
    assert converted["artifacts"] == []
    assert converted["trace_digest"] == {"complete": False, "entries": []}


def test_legacy_capture_without_model_role_keeps_the_role_unspecified(capture):
    del capture["request"]["ModelRole"]
    converted = replay.captured_request(capture)
    assert "model_role" not in converted
    assert converted["run_id"] == "permanent-run"
    assert converted["trace_digest"]["complete"] is False
    assert converted["timeout_seconds"] == 1.5


@pytest.mark.parametrize("weight", [None, 0, 2.5])
def test_only_absent_rubric_weights_are_omitted(capture, weight):
    capture["request"]["Rubric"]["Items"][0]["Weight"] = weight
    item = replay.captured_request(capture)["rubric"]["items"][0]
    assert ("weight" in item) == (weight is not None)
    if weight is not None:
        assert item["weight"] == weight
    assert item["evidence_required"] is True


def test_default_cli_validates_without_calls_writes_or_private_output(
    tmp_path, monkeypatch, capsys, capture
):
    source = tmp_path / "judge-run.json"
    raw = json.dumps(capture).encode()
    source.write_bytes(raw)
    monkeypatch.setattr(sys, "argv", ["replay_judge.py", str(source)])
    with patch.object(replay, "judge") as judge:
        replay.main()
        judge.assert_not_called()
    assert source.read_bytes() == raw and list(tmp_path.iterdir()) == [source]
    output = capsys.readouterr().out
    assert "validation only" in output and "PRIVATE-PROMPT-SENTINEL" not in output


@pytest.mark.parametrize(
    "kind", ["missing", "unknown", "invalid", "empty criteria", "unsupported timeout"]
)
def test_invalid_capture_is_refused_before_network_calls(
    tmp_path, monkeypatch, capsys, capture, kind
):
    request = capture["request"]
    if kind == "missing":
        del request["TraceDigest"]
    elif kind == "unknown":
        request["UnknownField"] = "PRIVATE-PROMPT-SENTINEL"
    elif kind == "invalid":
        request["UserPrompt"] = "PRIVATE-PROMPT-SENTINEL" * 2000
    elif kind == "empty criteria":
        request["Criteria"] = []
    else:
        request["Within"] = "PRIVATE-PROMPT-SENTINEL"
    source = tmp_path / "judge-run.json"
    source.write_text(json.dumps(capture), encoding="utf-8")
    monkeypatch.setattr(
        sys,
        "argv",
        ["replay_judge.py", str(source), "--execute", "--out", str(tmp_path / "out.jsonl")],
    )
    with patch.object(replay, "judge") as judge, pytest.raises(SystemExit) as error:
        replay.main()
    assert error.value.code == 2
    judge.assert_not_called()
    assert not (tmp_path / "out.jsonl").exists()
    assert "PRIVATE-PROMPT-SENTINEL" not in capsys.readouterr().err


def test_execution_appends_response_identity_and_reports_missing_or_duplicate_criteria(
    tmp_path, monkeypatch, capture
):
    source, output = tmp_path / "judge-run.json", tmp_path / "out.jsonl"
    raw = json.dumps(capture).encode()
    source.write_bytes(raw)
    output.write_text('{"previous":"keep"}\n', encoding="utf-8")
    response = {
        "model": "actual-judge",
        "prompt_version": "actual-prompt",
        "verdict": {"criterion_results": [], "overall": "undetermined", "summary": "none"},
        "usage": {"prompt_tokens": 10, "completion_tokens": 2, "cost_usd": None},
    }
    monkeypatch.setattr(
        sys, "argv", ["replay_judge.py", str(source), "--execute", "--out", str(output)]
    )
    with patch.object(replay, "judge", return_value=response) as judge:
        replay.main()
    assert judge.call_args.args == (
        replay.captured_request(capture),
        "http://127.0.0.1:8010/judge-run",
    )
    lines = [json.loads(line) for line in output.read_text(encoding="utf-8").splitlines()]
    assert lines[0] == {"previous": "keep"} and len(lines) == 2
    assert lines[1]["response"] == response
    assert lines[1]["criterion_changes"] == {"c1": {"before": "passed", "after": None}}
    assert lines[1]["criterion_coverage"] == {"missing": ["c1"], "unexpected": [], "duplicate": []}
    assert source.read_bytes() == raw
    assert replay.criterion_coverage(
        {"criteria": [{"id": "c1"}]},
        {"verdict": {"criterion_results": [{"criterion_id": "other"}, {"criterion_id": "other"}]}},
    ) == {"missing": ["c1"], "unexpected": ["other"], "duplicate": ["other"]}


@pytest.mark.parametrize(
    "mode",
    ["execute without output", "output without execute", "overwrite capture", "overwrite hardlink"],
)
def test_invalid_output_mode_never_sends_or_overwrites(tmp_path, monkeypatch, capture, mode):
    source = tmp_path / "judge-run.json"
    raw = json.dumps(capture).encode()
    source.write_bytes(raw)
    linked = tmp_path / "linked.jsonl"
    if mode == "overwrite hardlink":
        linked.hardlink_to(source)
    options = {
        "execute without output": ["--execute"],
        "output without execute": ["--out", str(tmp_path / "out")],
        "overwrite capture": ["--execute", "--out", str(source)],
        "overwrite hardlink": ["--execute", "--out", str(linked)],
    }[mode]
    monkeypatch.setattr(sys, "argv", ["replay_judge.py", str(source), *options])
    with patch.object(replay, "judge") as judge, pytest.raises(SystemExit) as error:
        replay.main()
    assert error.value.code == 2 and source.read_bytes() == raw
    judge.assert_not_called()


def test_unwritable_output_is_refused_before_a_paid_call(tmp_path, monkeypatch, capture):
    source = tmp_path / "judge-run.json"
    source.write_text(json.dumps(capture), encoding="utf-8")
    monkeypatch.setattr(
        sys, "argv", ["replay_judge.py", str(source), "--execute", "--out", str(tmp_path)]
    )
    with patch.object(replay, "judge") as judge, pytest.raises(OSError):
        replay.main()
    judge.assert_not_called()


def test_invalid_response_does_not_append_or_print_private_values(
    tmp_path, monkeypatch, capsys, capture
):
    source, output = tmp_path / "judge-run.json", tmp_path / "out.jsonl"
    source.write_text(json.dumps(capture), encoding="utf-8")
    output.write_text('{"previous":"keep"}\n', encoding="utf-8")
    monkeypatch.setattr(
        sys, "argv", ["replay_judge.py", str(source), "--execute", "--out", str(output)]
    )
    with (
        patch.object(replay, "judge", return_value={"model": "PRIVATE-PROMPT-SENTINEL"}),
        pytest.raises(SystemExit) as error,
    ):
        replay.main()
    assert error.value.code == 2
    assert output.read_text(encoding="utf-8") == '{"previous":"keep"}\n'
    assert "PRIVATE-PROMPT-SENTINEL" not in capsys.readouterr().err
