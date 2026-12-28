#!/usr/bin/env python3
"""Import the seed skill list into a local dev Skill Hub.

Drives the public HTTP API only: dev login, then one package upload per
skill, re-packed so each skill's SKILL.md sits at the archive root.

Usage:
    python import_seed.py                      # import all skills
    python import_seed.py --only excel-insert  # substring filter on skill id
    python import_seed.py --probe-url          # allow-list probes
    python import_seed.py --selftest           # offline check of the repacker
    python import_seed.py --pack-only <dir>    # repack all 45 to disk, no API
"""

from __future__ import annotations

import argparse
import hashlib
import http.cookiejar
import io
import json
import os
import pathlib
import sys
import tempfile
import urllib.error
import urllib.request
import zipfile

SEED = pathlib.Path(__file__).with_name("seed-skills.json")
DEFAULT_API = os.environ.get("SKILLHUB_API", "http://localhost:8080")



def make_opener() -> urllib.request.OpenerDirector:
    """Opener with a cookie jar so the dev session cookie is carried along."""
    return urllib.request.build_opener(
        urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar())
    )


def request(opener, url: str, *, data=None, ctype=None, timeout=120):
    """Return (status, body_bytes). HTTP error responses come back, not raise."""
    req = urllib.request.Request(url, data=data, method="POST" if data is not None else "GET")
    if ctype:
        req.add_header("Content-Type", ctype)
    try:
        with opener.open(req, timeout=timeout) as resp:
            return resp.status, resp.read()
    except urllib.error.HTTPError as e:
        return e.code, e.read()
    except urllib.error.URLError as e:
        return 0, str(e.reason).encode()


def dev_login(opener, api: str, user: str = "seed-importer") -> None:
    status, body = request(
        opener, f"{api}/auth/dev/login", data=json.dumps({"user": user}).encode(), ctype="application/json"
    )
    if status != http.HTTPStatus.NO_CONTENT:
        raise SystemExit(f"dev login failed ({status}): {body[:200]!r} — is DEV_LOGIN=1 set?")



def download_repo_zip(source: dict, cache: pathlib.Path) -> pathlib.Path:
    """Fetch the repo archive at the pinned commit (seed schema: sources.<id>.commit)."""
    owner, repo = source["url"].rstrip("/").split("/")[-2:]
    commit = source["commit"]
    dest = cache / f"{owner}--{repo}--{commit}.zip"
    if dest.exists():
        return dest
    url = f"https://codeload.github.com/{owner}/{repo}/zip/{commit}"
    cache.mkdir(parents=True, exist_ok=True)
    with urllib.request.urlopen(url, timeout=180) as resp:
        dest.write_bytes(resp.read())
    return dest


# Matched case-insensitively; must stay in sync with the platform's own
# license-file scanner, or a package could carry a repo license in on top of
# one it already declares.
LICENSE_NAMES = {
    "license", "license.txt", "license.md", "licence", "licence.txt", "licence.md",
    "copying", "copying.txt",
}
CARRIED_LICENSE = "LICENSE.repo"
CARRIED_PROVENANCE = "LICENSE.repo.provenance.json"


def repack_skill(repo_zip: pathlib.Path, skill_md_path: str, source: dict | None = None) -> bytes:
    """Re-root one skill directory of a repo archive into its own package zip.

    When the skill directory states no license of its own, the repo-root
    LICENSE is carried in verbatim as ``LICENSE.repo``. Entry timestamps are
    pinned to a constant so the same commit always produces the same bytes.
    """
    fixed_time = (1980, 1, 1, 0, 0, 0)
    with zipfile.ZipFile(repo_zip) as src:
        names = src.namelist()
        top = names[0].split("/", 1)[0] + "/"
        skill_dir = skill_md_path.rsplit("/", 1)[0] + "/" if "/" in skill_md_path else ""
        prefix = top + skill_dir
        members = [n for n in names if n.startswith(prefix) and not n.endswith("/")]
        if not members:
            raise FileNotFoundError(f"{skill_dir!r} not found in {repo_zip.name}")

        carried = None
        if not any(n[len(prefix) :].lower() in LICENSE_NAMES for n in members):
            carried = next(
                (
                    n
                    for n in sorted(names)
                    if n.startswith(top) and n[len(top) :].lower() in LICENSE_NAMES
                ),
                None,
            )

        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as out:

            def write(name: str, data: bytes) -> None:
                info = zipfile.ZipInfo(name, date_time=fixed_time)
                info.compress_type = zipfile.ZIP_DEFLATED
                out.writestr(info, data)

            for name in sorted(members):
                write(name[len(prefix) :], src.read(name))
            if carried:
                write(CARRIED_LICENSE, src.read(carried))
                write(
                    CARRIED_PROVENANCE,
                    json.dumps(
                        {
                            "carried_from": carried[len(top) :],
                            "repo_url": (source or {}).get("url"),
                            "commit": (source or {}).get("commit"),
                            "skill_path": skill_md_path,
                            "note": (
                                "Repository-level license carried in because this skill "
                                "directory states none of its own. It covers the repository, "
                                "not necessarily this directory's content."
                            ),
                        },
                        ensure_ascii=False,
                        indent=1,
                        sort_keys=True,
                    ).encode(),
                )
    return buf.getvalue()



def only_skill(payload) -> dict:
    """An import reply names every skill the source held; a repacked seed holds one."""
    skills = payload.get("skills") if isinstance(payload, dict) else None
    return skills[0] if isinstance(skills, list) and len(skills) == 1 else {}


def classify(status: int, payload) -> str:
    """Map an import response to a report bucket."""
    if status == http.HTTPStatus.CREATED:
        return "duplicate" if only_skill(payload).get("duplicate") else "imported"
    if status == http.HTTPStatus.UNPROCESSABLE_ENTITY:
        return "rejected_validation"
    return f"error_http_{status}"


def import_one(opener, api: str, zip_bytes: bytes) -> tuple[str, dict]:
    status, body = request(
        opener, f"{api}/skills/import/upload", data=zip_bytes, ctype="application/zip"
    )
    try:
        payload = json.loads(body)
    except (json.JSONDecodeError, UnicodeDecodeError):
        payload = {"raw": body[:400].decode("utf-8", "replace")}
    return classify(status, payload), payload


def findings_of(payload: dict) -> dict:
    """On 201 the findings sit under the imported skill; on 422 under each refused one."""
    imported = only_skill(payload)
    if imported:
        f = imported.get("findings") or {}
    else:
        refused = payload.get("refused") if isinstance(payload, dict) else None
        f = (refused[0].get("findings") or {}) if isinstance(refused, list) and refused else payload
    return {k: (f.get(k) if isinstance(f, dict) else None) or [] for k in ("errors", "warnings", "infos")}


def origin_of(skill: dict, source: dict, package: bytes, skill_id: str | None) -> dict:
    directory = skill["skill_md_path"].rpartition("/")[0]
    address = f"{source['url'].rstrip('/')}/tree/HEAD"
    return {
        "skill": skill["id"],
        "skill_id": skill_id or "",
        "content_hash": hashlib.sha256(package).hexdigest(),
        "source_url": f"{address}/{directory}" if directory else address,
        "source_ref": source["commit"],
    }


def run(args) -> int:
    seed = json.loads(SEED.read_text(encoding="utf-8"))
    sources, skills = seed["sources"], seed["skills"]
    if args.only:
        skills = [s for s in skills if args.only in s["id"]]

    cache = pathlib.Path(args.cache)
    opener = make_opener()
    dev_login(opener, args.api)

    results, origins = [], []
    for i, skill in enumerate(skills, 1):
        row = {k: skill[k] for k in ("id", "name", "category", "tier", "source_id")}
        zip_bytes = b""
        try:
            repo_zip = download_repo_zip(sources[skill["source_id"]], cache)
            zip_bytes = repack_skill(repo_zip, skill["skill_md_path"], sources[skill["source_id"]])
            row["package_bytes"] = len(zip_bytes)
            row["status"], payload = import_one(opener, args.api, zip_bytes)
            row["findings"] = findings_of(payload)
            row["skill_id"] = only_skill(payload).get("skill_id")
        except Exception as e:
            row["status"] = "error_fetch"
            row["findings"] = {"errors": [{"code": "fetch", "message": str(e)[:300]}]}
        print(f"[{i:>2}/{len(skills)}] {row['id']:<40} {row['status']}", flush=True)
        results.append(row)
        origins.append(origin_of(skill, sources[skill["source_id"]], zip_bytes, row.get("skill_id")))

    pathlib.Path(args.out).write_text(
        json.dumps({"api": args.api, "results": results}, ensure_ascii=False, indent=1),
        encoding="utf-8",
    )
    pathlib.Path(args.origins).write_text(json.dumps(origins, indent=1), encoding="utf-8")
    print(f"\nwrote {args.out}")
    print(f"wrote {args.origins}; feed it to `maintenance record-origins` on stdin")
    for bucket in sorted({r["status"] for r in results}):
        print(f"  {bucket}: {sum(1 for r in results if r['status'] == bucket)}")
    return 0


def probe_url(args) -> int:
    """Reality check against the URL-import allow list."""
    seed = json.loads(SEED.read_text(encoding="utf-8"))
    src = seed["sources"]["yuyy-excel"]
    owner, repo = src["url"].rstrip("/").split("/")[-2:]
    probes = [
        ("raw.githubusercontent.com (host allow-list)",
         f"https://raw.githubusercontent.com/{owner}/{repo}/{src['commit']}/claude/skills/excel-insert/SKILL.md"),
        ("github.com repo root (pin ignored, SKILL.md not at root)", src["url"]),
        ("codeload pinned-commit archive", f"https://codeload.github.com/{owner}/{repo}/zip/{src['commit']}"),
    ]
    opener = make_opener()
    dev_login(opener, args.api)
    for label, url in probes:
        status, body = request(
            opener, f"{args.api}/skills/import/url",
            data=json.dumps({"url": url}).encode(), ctype="application/json",
        )
        print(f"{label}\n  {url}\n  -> {status} {body[:300].decode('utf-8', 'replace')}\n")
    return 0


def selftest() -> int:
    """Offline check: the repacker must put SKILL.md at the package root."""
    _selftest_repack(pathlib.Path(tempfile.mkdtemp()) / "repo.zip")
    _selftest_import_results()
    print("selftest ok")
    return 0


def _selftest_repack(tmp: pathlib.Path) -> None:
    with zipfile.ZipFile(tmp, "w") as z:
        z.writestr("repo-abc123/claude/skills/demo/SKILL.md", "---\nname: demo\n---\nbody")
        z.writestr("repo-abc123/claude/skills/demo/ref/guide.md", "guide")
        z.writestr("repo-abc123/claude/skills/other/SKILL.md", "other")
        z.writestr("repo-abc123/README.md", "readme")
    names = set(zipfile.ZipFile(io.BytesIO(
        repack_skill(tmp, "claude/skills/demo/SKILL.md")
    )).namelist())
    assert names == {"SKILL.md", "ref/guide.md"}, names

    with zipfile.ZipFile(tmp, "w") as z:
        z.writestr("repo-abc123/SKILL.md", "root")
    assert set(zipfile.ZipFile(io.BytesIO(
        repack_skill(tmp, "SKILL.md")
    )).namelist()) == {"SKILL.md"}

    try:
        repack_skill(tmp, "nope/SKILL.md")
    except FileNotFoundError:
        pass
    else:
        raise AssertionError("missing skill directory must raise")

    with zipfile.ZipFile(tmp, "w") as z:
        z.writestr("repo-abc123/skills/demo/SKILL.md", "---\nname: demo\n---\nbody")
    stamps = {
        i.date_time
        for i in zipfile.ZipFile(io.BytesIO(repack_skill(tmp, "skills/demo/SKILL.md"))).infolist()
    }
    assert stamps == {(1980, 1, 1, 0, 0, 0)}, stamps

    with zipfile.ZipFile(tmp, "w") as z:
        z.writestr("repo-abc123/skills/demo/SKILL.md", "---\nname: demo\n---\nbody")
        z.writestr("repo-abc123/LICENSE", "MIT License")
    packed = zipfile.ZipFile(io.BytesIO(
        repack_skill(tmp, "skills/demo/SKILL.md", {"url": "https://x/y", "commit": "abc123"})
    ))
    assert set(packed.namelist()) == {
        "SKILL.md", CARRIED_LICENSE, CARRIED_PROVENANCE
    }, packed.namelist()
    assert packed.read(CARRIED_LICENSE) == b"MIT License"
    prov = json.loads(packed.read(CARRIED_PROVENANCE))
    assert prov["carried_from"] == "LICENSE" and prov["commit"] == "abc123", prov

    with zipfile.ZipFile(tmp, "w") as z:
        z.writestr("repo-abc123/skills/demo/SKILL.md", "---\nname: demo\n---\nbody")
        z.writestr("repo-abc123/license", "MIT License")
    assert CARRIED_LICENSE in zipfile.ZipFile(io.BytesIO(
        repack_skill(tmp, "skills/demo/SKILL.md")
    )).namelist()

    with zipfile.ZipFile(tmp, "w") as z:
        z.writestr("repo-abc123/skills/demo/SKILL.md", "---\nname: demo\n---\nbody")
        z.writestr("repo-abc123/skills/demo/LICENSE.txt", "Apache License")
        z.writestr("repo-abc123/LICENSE", "MIT License")
    assert set(zipfile.ZipFile(io.BytesIO(
        repack_skill(tmp, "skills/demo/SKILL.md")
    )).namelist()) == {"SKILL.md", "LICENSE.txt"}

    with zipfile.ZipFile(tmp, "w") as z:
        z.writestr("repo-abc123/skills/demo/SKILL.md", "---\nname: demo\n---\nbody")
        z.writestr("repo-abc123/README.md", "readme")
    assert set(zipfile.ZipFile(io.BytesIO(
        repack_skill(tmp, "skills/demo/SKILL.md")
    )).namelist()) == {"SKILL.md"}

    with zipfile.ZipFile(tmp, "w") as z:
        z.writestr("repo-abc123/skills/demo/SKILL.md", "---\nname: demo\n---\nbody")
        z.writestr("repo-abc123/LICENSE", "MIT License")
    assert repack_skill(tmp, "skills/demo/SKILL.md") == repack_skill(tmp, "skills/demo/SKILL.md")


def _selftest_import_results() -> None:
    one = {"skill_id": "s", "duplicate": True, "findings": {"warnings": [{"code": "w"}]}}
    assert classify(201, {"skills": [one], "refused": []}) == "duplicate"
    assert classify(201, {"skills": [dict(one, duplicate=False)], "refused": []}) == "imported"
    assert classify(422, {"skills": [], "refused": []}) == "rejected_validation"
    assert findings_of({"skills": [one], "refused": []})["warnings"] == [{"code": "w"}]
    refusal = {"path": "skills/bad", "findings": {"errors": [{"code": "e"}]}}
    assert findings_of({"skills": [], "refused": [refusal]})["errors"] == [{"code": "e"}]
    assert only_skill({"skills": [one, one]}) == {}, "two skills is not a seed package"


def every_skill(sources: dict, cache: pathlib.Path) -> list[dict]:
    """Every SKILL.md in every pinned source repo, not only the curated selection.

    Walks the same pinned archives for every skill they hold, which is the
    closest un-curated sample available without downloading anything new.
    """
    found: list[dict] = []
    for sid, src in sources.items():
        try:
            repo_zip = download_repo_zip(src, cache)
        except Exception as e:
            print(f"[skip] {sid}: {str(e)[:120]}")
            continue
        with zipfile.ZipFile(repo_zip) as z:
            for n in z.namelist():
                if not n.endswith("/SKILL.md"):
                    continue
                inner = n.split("/", 1)[1]
                found.append({
                    "id": f"{sid}/{inner}",
                    "name": f"{sid}__" + (inner.rsplit("/", 2)[-2] if "/" in inner else "root"),
                    "source_id": sid,
                    "skill_md_path": inner,
                })
    return found


MANIFEST = pathlib.Path(__file__).with_name("seed-packages.sha256")


def load_manifest() -> dict[str, str]:
    if not MANIFEST.exists():
        return {}
    out = {}
    for raw_line in MANIFEST.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#"):
            continue
        digest, _, name = line.partition("  ")
        out[name] = digest
    return out


def write_manifest(digests: dict[str, str]) -> None:
    lines = [
        "# sha256 of each seed package as tools/content/import_seed.py --pack-only writes it.",
        "# Regenerate with --pack-only --write-manifest; verified automatically on every",
        "# --pack-only run. A mismatch means the bytes upstream serves have changed, which",
        "# is a fact somebody has to look at, not something to re-baseline reflexively.",
        "#",
        "# The packages are deliberately not committed: 4 of the 45 are not redistributable.",
    ]
    lines += [f"{digests[n]}  {n}" for n in sorted(digests)]
    MANIFEST.write_text("\n".join(lines) + "\n", encoding="utf-8")


def pack_only(args) -> int:
    """Repack every seed skill to `<dir>/<name>.zip` without touching the API.

    The same bytes `run()` would upload, kept API-free so this measures the
    packages themselves rather than requiring a running Skill Hub deployment.
    """
    seed = json.loads(SEED.read_text(encoding="utf-8"))
    sources, skills = seed["sources"], seed["skills"]
    out = pathlib.Path(args.pack_only)
    out.mkdir(parents=True, exist_ok=True)
    cache = pathlib.Path(args.cache)
    if args.all_skills:
        skills = every_skill(sources, cache)
    expected = {} if args.all_skills else load_manifest()
    digests: dict[str, str] = {}
    mismatched: list[str] = []
    failed = 0
    for i, skill in enumerate(skills, 1):
        src = sources[skill["source_id"]]
        try:
            repo_zip = download_repo_zip(src, cache)
            data = repack_skill(repo_zip, skill["skill_md_path"], src)
        except Exception as e:
            print(f"[{i:>2}/{len(skills)}] {skill['id']:<40} FAILED {str(e)[:120]}")
            failed += 1
            continue
        (out / f"{skill['name']}.zip").write_bytes(data)
        digest = hashlib.sha256(data).hexdigest()
        digests[skill["name"]] = digest
        mark = ""
        if not args.write_manifest and skill["name"] in expected:
            if expected[skill["name"]] == digest:
                mark = "  ok"
            else:
                mark = "  MISMATCH"
                mismatched.append(skill["name"])
        print(f"[{i:>2}/{len(skills)}] {skill['id']:<40} {len(data):>8} bytes{mark}")
    print(f"\nwrote {len(skills) - failed} package(s) to {out}")
    if args.write_manifest and not args.all_skills:
        write_manifest(digests)
        print(f"wrote {len(digests)} hashes to {MANIFEST}")
    elif expected:
        missing = sorted(set(expected) - set(digests))
        extra = sorted(set(digests) - set(expected))
        if mismatched or missing or extra:
            print(
                f"\nMANIFEST MISMATCH: {len(mismatched)} changed, {len(missing)} missing, "
                f"{len(extra)} unexpected",
                file=sys.stderr,
            )
            for n in mismatched + missing + extra:
                print(f"  {n}", file=sys.stderr)
            return 2
        print(f"all {len(digests)} package hashes match {MANIFEST.name}")
    return 1 if failed else 0


def main() -> int:
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--api", default=DEFAULT_API)
    p.add_argument("--only", help="substring filter on skill id")
    p.add_argument("--cache", default=os.path.join(tempfile.gettempdir(), "skillhub-seed-cache"))
    p.add_argument("--out", default=os.path.join(tempfile.gettempdir(), "import-results.json"))
    p.add_argument("--origins", default=os.path.join(tempfile.gettempdir(), "seed-origins.json"))
    p.add_argument("--probe-url", action="store_true", help="probe the INGEST-001 URL importer")
    p.add_argument("--selftest", action="store_true", help="offline repacker check")
    p.add_argument("--pack-only", metavar="DIR", help="repack every seed skill to DIR; no API calls")
    p.add_argument("--write-manifest", action="store_true",
                   help="with --pack-only: rewrite seed-packages.sha256 from what was produced")
    p.add_argument("--all-skills", action="store_true",
                   help="with --pack-only: every SKILL.md in the pinned repos, not only the 45 selected")
    args = p.parse_args()
    if args.selftest:
        return selftest()
    if args.pack_only:
        return pack_only(args)
    if args.probe_url:
        return probe_url(args)
    return run(args)


if __name__ == "__main__":
    sys.exit(main())
