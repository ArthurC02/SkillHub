import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import time
import uuid

root = Path(__file__).resolve().parents[2]
suffix = uuid.uuid4().hex[:8]
folder = root / ".devctl/scratchpad" / ("gateway-search-proof-" + suffix)
folder.mkdir(parents=True)
network = "skillhub-search-proof-" + suffix
containers = []
created_network = False


def run(label, args, *, allow_failure=False, **kwargs):
    result = subprocess.run(args, cwd=root, capture_output=True, check=False, **kwargs)
    output = (result.stdout + result.stderr).decode("utf-8", errors="replace")
    output = re.sub(r"sk-[A-Za-z0-9_-]+", "[MASKED]", output)
    (folder / (label + ".log")).write_text(output, encoding="utf-8")
    if result.returncode and not allow_failure:
        raise AssertionError(f"{label}: exit {result.returncode}: {output[-1000:]}")
    return result


def start(alias, args):
    result = run(
        alias + "-start",
        [
            "docker",
            "run",
            "-d",
            "--network",
            network,
            "--network-alias",
            alias,
            "--name",
            "skillhub-search-proof-" + alias + "-" + suffix,
        ]
        + args,
    )
    container = result.stdout.decode().strip()
    assert re.fullmatch("[0-9a-f]{64}", container)
    containers.append((alias, container))
    return container


def image_ref(path, repository):
    for line in (root / path).read_text(encoding="utf-8").splitlines():
        value = line.strip().removeprefix("image: ")
        if value.startswith(repository + ":") and "@sha256:" in value:
            return value
    raise ValueError("no pinned " + repository + " image in " + path)


gateway = image_ref("infra/compose/gateway.yml", "ghcr.io/berriai/litellm")
postgres = image_ref("infra/compose/docker-compose.yml", "pgvector/pgvector")
shutil.copyfile(root / "infra/compose/litellm-config.yaml", folder / "production-config.yaml")
shutil.copyfile(
    root / "tools/ci/fixtures/gateway_search_provider.py", folder / "mock_search_provider.py"
)
build_env = os.environ.copy()
build_env.update(GOOS="linux", GOARCH="amd64", CGO_ENABLED="0")
run(
    "gateway-proof-build",
    [
        "go",
        "-C",
        "apps/platform",
        "test",
        "-c",
        "-o",
        str(folder / "gateway-search-proof.test"),
        "./internal/trial/execution",
    ],
    env=build_env,
)
try:
    run("network-create", ["docker", "network", "create", "--internal", network])
    created_network = True
    pg = start(
        "postgres",
        [
            "-e",
            "POSTGRES_USER=proof",
            "-e",
            "POSTGRES_PASSWORD=proof",
            "-e",
            "POSTGRES_DB=litellm",
            postgres,
        ],
    )
    for _ in range(60):
        result = run(
            "postgres-ready",
            ["docker", "exec", pg, "pg_isready", "-U", "proof", "-d", "litellm"],
            allow_failure=True,
        )
        if result.returncode == 0:
            break
        time.sleep(1)
    assert result.returncode == 0
    mount = "type=bind,src=" + folder.as_posix() + ",dst=/proof"
    mock = start(
        "mock",
        ["--mount", mount, "--entrypoint", "python", gateway, "/proof/mock_search_provider.py"],
    )
    for _ in range(60):
        result = run(
            "mock-ready",
            [
                "docker",
                "exec",
                mock,
                "python",
                "-c",
                'import urllib.request; urllib.request.urlopen("http://127.0.0.1:8000/stats",timeout=1)',
            ],
            allow_failure=True,
        )
        if result.returncode == 0:
            break
        time.sleep(1)
    assert result.returncode == 0
    container = start(
        "gateway",
        [
            "--mount",
            mount,
            "-e",
            "LITELLM_MASTER_KEY=sk-local-search-proof-master",
            "-e",
            "DATABASE_URL=postgresql://proof:proof@postgres:5432/litellm",
            "-e",
            "STORE_MODEL_IN_DB=False",
            "-e",
            "LITELLM_LOCAL_MODEL_COST_MAP=True",
            "-e",
            "DO_NOT_TRACK=True",
            "-e",
            "NO_PROXY=mock,postgres,localhost,127.0.0.1",
            gateway,
            "--config",
            "/proof/gateway-config.yaml",
            "--port",
            "4000",
        ],
    )
    for _ in range(180):
        result = run(
            "gateway-ready",
            [
                "docker",
                "exec",
                mock,
                "python",
                "-c",
                'import urllib.request; urllib.request.urlopen("http://gateway:4000/health/liveliness",timeout=1)',
            ],
            allow_failure=True,
        )
        if result.returncode == 0:
            break
        time.sleep(1)
    else:
        raise AssertionError("local gateway never became live")
    print("isolated gateway ready; running real Go issuer proof", flush=True)
    run(
        "gateway-proof-install",
        [
            "docker",
            "exec",
            container,
            "sh",
            "-c",
            "cp /proof/gateway-search-proof.test /tmp/gateway-search-proof.test && chmod +x /tmp/gateway-search-proof.test",
        ],
    )
    result = run(
        "gateway-real-proof",
        [
            "docker",
            "exec",
            "-e",
            "SKILLHUB_TEST_SEARCH_GATEWAY_URL=http://127.0.0.1:4000",
            "-e",
            "SKILLHUB_REQUIRE_SEARCH_GATEWAY=1",
            container,
            "/tmp/gateway-search-proof.test",
            "-test.v",
            "-test.timeout=90s",
            "-test.run=TestRealGatewaySearchUsesScopedKeysAndReportsGatewaySpend",
        ],
        allow_failure=True,
    )
    print((result.stdout + result.stderr).decode("utf-8", errors="replace")[-3000:], flush=True)
    stats = run(
        "backend-stats",
        [
            "docker",
            "exec",
            mock,
            "python",
            "-c",
            'import urllib.request; print(urllib.request.urlopen("http://127.0.0.1:8000/stats").read().decode())',
        ],
    )
    observed = json.loads(stats.stdout)
    calls = observed["calls"]
    model_calls = observed["model_calls"]
    native_forwarded = sum(
        call["web_search_options"] is not None
        or any(tool.get("type", "").startswith("web_search") for tool in call["tools"] or [])
        for call in model_calls
    )
    coverage = json.loads((folder / "native-search-coverage.json").read_text(encoding="utf-8"))
    summary = {
        "test_exit": result.returncode,
        "backend_calls": len(calls),
        "model_calls": len(model_calls),
        "native_parameters_forwarded": native_forwarded,
        "native_configuration_coverage": coverage,
        "gateway": gateway,
        "postgres": postgres,
        "config_sha256": hashlib.sha256(
            (folder / "production-config.yaml").read_bytes()
        ).hexdigest(),
        "test_binary_sha256": hashlib.sha256(
            (folder / "gateway-search-proof.test").read_bytes()
        ).hexdigest(),
        "production_search_deny_by_default": "search_tool_deny_by_default: true"
        in (folder / "production-config.yaml").read_text(),
    }
    (folder / "gateway-real-proof-results.json").write_text(
        json.dumps(summary, indent=2), encoding="utf-8"
    )
    print("evidence: " + str(folder), flush=True)
    assert result.returncode == 0 and calls == [
        {"query": "local source proof", "path": "/search"}
    ], summary
    assert native_forwarded == 0 and model_calls and not any(coverage.values()), summary
finally:
    for alias, container in reversed(containers):
        run(alias + "-tail", ["docker", "logs", "--tail", "80", container], allow_failure=True)
        run(alias + "-cleanup", ["docker", "rm", "-f", "-v", container])
    if created_network:
        run("network-cleanup", ["docker", "network", "rm", network])
