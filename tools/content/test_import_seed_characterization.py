#!/usr/bin/env python3
import argparse
import contextlib
import io
import json
import pathlib
import sys
import tempfile

import import_seed

PACKAGE_SHA256 = "bc4a71180870f7945155fbb02f4b0a2e3faa2a62d6d31b7039013055ed19869a"
EMPTY_SHA256 = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"


def test_the_offline_selftest_passes_and_says_so_once():
    out = io.StringIO()
    with contextlib.redirect_stdout(out):
        code = import_seed.selftest()
    assert code == 0
    assert out.getvalue() == "selftest ok\n", out.getvalue()


def test_an_origin_names_the_directory_on_the_default_branch_and_the_pinned_commit():
    source = {"url": "https://github.com/o/r/", "commit": "c" * 40}
    nested = import_seed.origin_of(
        {"id": "s/demo", "skill_md_path": "skills/demo/SKILL.md"}, source, b"package", "uuid-1"
    )
    assert nested == {
        "skill": "s/demo",
        "skill_id": "uuid-1",
        "content_hash": PACKAGE_SHA256,
        "source_url": "https://github.com/o/r/tree/HEAD/skills/demo",
        "source_ref": "c" * 40,
    }, nested
    whole = import_seed.origin_of({"id": "s/root", "skill_md_path": "SKILL.md"}, source, b"package", None)
    assert whole["source_url"] == "https://github.com/o/r/tree/HEAD", whole
    assert whole["skill_id"] == "", whole


def test_an_import_run_writes_one_origin_per_skill_including_the_ones_that_failed():
    seed = {
        "sources": {"s": {"url": "https://github.com/o/r", "commit": "c" * 40}},
        "skills": [
            {"id": f"s/{n}", "name": n, "category": "data", "tier": "indexed", "source_id": "s",
             "skill_md_path": f"skills/{n}/SKILL.md"}
            for n in ("demo", "broken")
        ],
    }

    def repack(_zip, path, _source):
        if "broken" in path:
            raise FileNotFoundError(path)
        return b"package"

    imported = ("imported", {"skills": [{"skill_id": "uuid-1"}]})
    fakes = {
        "dev_login": lambda *_: None,
        "download_repo_zip": lambda *_: None,
        "repack_skill": repack,
        "import_one": lambda *_: imported,
    }
    real = {name: getattr(import_seed, name) for name in (*fakes, "SEED")}
    with tempfile.TemporaryDirectory() as tmp:
        work = pathlib.Path(tmp)
        (work / "seed.json").write_text(json.dumps(seed), encoding="utf-8")
        args = argparse.Namespace(
            api="http://unused", only=None, cache=tmp,
            out=str(work / "results.json"), origins=str(work / "origins.json"),
        )
        try:
            for name, fake in fakes.items():
                setattr(import_seed, name, fake)
            import_seed.SEED = work / "seed.json"
            with contextlib.redirect_stdout(io.StringIO()):
                assert import_seed.run(args) == 0
        finally:
            for name, value in real.items():
                setattr(import_seed, name, value)
        written = json.loads((work / "origins.json").read_text(encoding="utf-8"))
    assert [(o["skill"], o["skill_id"], o["content_hash"]) for o in written] == [
        ("s/demo", "uuid-1", PACKAGE_SHA256),
        ("s/broken", "", EMPTY_SHA256),
    ], written


if __name__ == "__main__":
    failed = 0
    for name, fn in sorted(globals().items()):
        if name.startswith("test_") and callable(fn):
            try:
                fn()
                print(f"ok   {name}")
            except AssertionError as exc:
                failed += 1
                print(f"FAIL {name}: {exc}")
    sys.exit(1 if failed else 0)
