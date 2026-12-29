#!/usr/bin/env bash
# Starts the platform/web/llm images this build produced as real containers
# and asserts they answer, then drives a real browser against them.
# Usage: PLATFORM_IMAGE=... WEB_IMAGE=... LLM_IMAGE=... SEAWEEDFS_IMAGE=... bash tools/ci/stack-smoke.sh
set -euo pipefail

: "${PLATFORM_IMAGE:?PLATFORM_IMAGE must name the built platform image}"
: "${WEB_IMAGE:?WEB_IMAGE must name the built web image}"
: "${LLM_IMAGE:?LLM_IMAGE must name the built llm image}"

PG_IMAGE="docker.io/pgvector/pgvector:pg18-trixie@sha256:63e9cea029fb69c2afb405eadc3e39e40d0619028d7745d203c04fd3352d3f2d"
S3_IMAGE="${SEAWEEDFS_IMAGE:?SEAWEEDFS_IMAGE must name the built object-store image}"
# Runs every check from inside the docker network rather than through a
# published host port, which also exercises the DNS name nginx.conf dials.
CURL_IMAGE="docker.io/curlimages/curl@sha256:c1fe1679c34d9784c1b0d1e5f62ac0a79fca01fb6377cdd33e90473c6f9f9a69"
PLAYWRIGHT_IMAGE="mcr.microsoft.com/playwright:v1.66.1-noble"

NET="skillhub-smoke"
PW_VOLUME="skillhub-smoke-playwright"

REPO_ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
# Git Bash hands Docker an MSYS path it cannot mount, and rewrites arguments
# that start with `/`. Both are no-ops on Linux.
export MSYS_NO_PATHCONV=1
if command -v cygpath >/dev/null 2>&1; then
	HOST_ROOT="$(cygpath -m "$REPO_ROOT")"
else
	HOST_ROOT="$REPO_ROOT"
fi

names=(smoke-web smoke-llm smoke-llm-2 smoke-worker smoke-worker-2 smoke-api smoke-api-2 smoke-s3 smoke-pg)

# The browser scripts buffer their results and print them in one go, which the
# container logs then bury; keep a copy so cleanup can quote the failed ones.
nodelog="$(mktemp)"
pwlog="$(mktemp)"

dump() {
	for c in "${names[@]}"; do
		if docker inspect "$c" >/dev/null 2>&1; then
			echo "::group::docker logs $c"
			docker logs --tail 80 "$c" 2>&1 || true
			echo "::endgroup::"
		fi
	done
}

phases=()
phase_name=""
phase_started=$SECONDS
phase() {
	if [ -n "$phase_name" ]; then
		phases+=("$phase_name=$((SECONDS - phase_started))s")
	fi
	phase_name="$1"
	phase_started=$SECONDS
	echo "--- $1"
}

report_phases() {
	phase "end"
	echo "stack-smoke phases: ${phases[*]} total=${SECONDS}s"
	echo "::notice title=stack-smoke phases::${phases[*]} total=${SECONDS}s"
}

cleanup() {
	rc=$?
	report_phases
	if [ "$rc" -ne 0 ]; then
		dump
		if grep -q '^FAIL' "$nodelog" 2>/dev/null; then
			echo "stack-smoke: failed browser checks:" >&2
			grep '^FAIL' "$nodelog" >&2
		fi
		if [ -n "${failures:-}" ]; then
			echo "stack-smoke: failed assertions:" >&2
			printf '  FAIL %s\n' "${failures[@]}" >&2
		fi
	fi
	rm -f "$nodelog" "$pwlog"
	if [ "${SMOKE_KEEP:-}" = "1" ]; then
		echo "stack-smoke: SMOKE_KEEP=1, leaving ${names[*]} and network $NET up" >&2
		return "$rc"
	fi
	docker rm -f "${names[@]}" >/dev/null 2>&1 || true
	docker network rm "$NET" >/dev/null 2>&1 || true
	docker volume rm "$PW_VOLUME" >/dev/null 2>&1 || true
	return "$rc"
}
trap cleanup EXIT

hget() { # curl from inside the network; stdout comes back to this shell
	docker run --rm --network "$NET" "$CURL_IMAGE" "$@"
}

wait_for() { # wait_for <label> <attempts> <command...>
	label="$1"
	limit="$2"
	shift 2
	started=$SECONDS
	for _ in $(seq "$limit"); do
		if "$@" >/dev/null 2>&1; then return 0; fi
		sleep 1
	done
	echo "stack-smoke: $label never became ready in $limit attempts over $((SECONDS - started))s; last probe:" >&2
	"$@" >&2 2>&1 || true
	return 1
}

docker rm -f "${names[@]}" >/dev/null 2>&1 || true
docker network rm "$NET" >/dev/null 2>&1 || true
docker volume rm "$PW_VOLUME" >/dev/null 2>&1 || true
docker network create "$NET" >/dev/null
for image in "$S3_IMAGE" "$CURL_IMAGE"; do
	docker pull -q "$image" >/dev/null 2>&1 &
done
# The Playwright image supplies the browsers; only the JS package is fetched,
# once, into a volume both browser passes mount.
{
	docker pull -q "$PLAYWRIGHT_IMAGE" >/dev/null 2>&1 || true
	docker run --rm -v "$PW_VOLUME:/pw" -w /pw "$PLAYWRIGHT_IMAGE" \
		npm i --no-save --silent --no-audit --no-fund playwright@1.66.1
} >"$pwlog" 2>&1 &
pw_pid=$!

phase "Postgres"
docker run -d --name smoke-pg --network "$NET" \
	-e POSTGRES_USER=skillhub -e POSTGRES_PASSWORD=skillhub -e POSTGRES_DB=skillhub \
	"$PG_IMAGE" >/dev/null
# Over TCP: the image's init server answers on the socket before POSTGRES_DB exists.
wait_for "Postgres" 60 docker exec -e PGPASSWORD=skillhub smoke-pg psql -h 127.0.0.1 -U skillhub -d skillhub -tAc "select 1"

phase "Schema (db/migrations, in order)"
bash "$REPO_ROOT/tools/ci/apply-sql.sh" "$REPO_ROOT"/db/migrations/*.sql -- docker exec -i smoke-pg psql -U skillhub -d skillhub

phase "Object store"
docker run -d --name smoke-s3 --network "$NET" \
	-v "$HOST_ROOT/infra/compose/seaweedfs-s3.json:/etc/seaweedfs/s3.json:ro" \
	"$S3_IMAGE" server -s3 -s3.config=/etc/seaweedfs/s3.json -dir=/data >/dev/null
wait_for "SeaweedFS" 90 docker exec smoke-s3 wget -q -O /dev/null http://127.0.0.1:8333/status

# `platform-api` is a network alias, not just a container name: nginx.conf
# resolves that exact hostname, so it is part of what this test checks.
api_env=(
	-e "DATABASE_URL=postgresql://skillhub:skillhub@smoke-pg:5432/skillhub"
	-e OBJSTORE_ENDPOINT=smoke-s3:8333
	-e OBJSTORE_ACCESS_KEY=skillhubdev
	-e OBJSTORE_SECRET_KEY=skillhubdevsecret
	-e OBJSTORE_BUCKET=skillhub
	-e OBJSTORE_SSL=0
	# Enables the offline login provider for the browser pass; the API requires
	# COOKIE_INSECURE=1 alongside it.
	-e COOKIE_INSECURE=1
	-e DEV_LOGIN=1
	# Required (no code default) so the packaging route is exercised rather
	# than short-circuited by a 503; set to the shortest value the API accepts.
	-e DOWNLOAD_ARTIFACT_RETENTION=24h
)

# Two of each process, as production may run them: both API containers answer
# to the `platform-api` alias, so nginx spreads the browser passes across them.
start_apis() { # start_apis [extra docker run args...]
	for api in smoke-api smoke-api-2; do
		docker run -d --name "$api" --network "$NET" --network-alias platform-api \
			"${api_env[@]}" "$@" "$PLATFORM_IMAGE" api >/dev/null
	done
}

phase "platform-api x2"
start_apis
wait_for "platform-api" 90 hget -fs -o /dev/null http://smoke-api:8080/healthz
wait_for "platform-api-2" 90 hget -fs -o /dev/null http://smoke-api-2:8080/healthz

phase "platform-worker x2"
for worker in smoke-worker smoke-worker-2; do
	docker run -d --name "$worker" --network "$NET" "${api_env[@]}" "$PLATFORM_IMAGE" worker >/dev/null
done

phase "web"
# nginx.conf routes on the Accept header: without text/html a request is
# treated as a fetch() and falls through to the API instead of the SPA shell.
docker run -d --name smoke-web --network "$NET" "$WEB_IMAGE" >/dev/null
wait_for "web" 60 hget -fs -o /dev/null -H "Accept: text/html" http://smoke-web/

# Started with no gateway on purpose: a missing LiteLLM must be a request-time
# error, never a startup failure.
phase "llm x2"
for llm in smoke-llm smoke-llm-2; do
	docker run -d --name "$llm" --network "$NET" --network-alias llm "$LLM_IMAGE" >/dev/null
	wait_for "$llm" 60 docker exec "$llm" python -c \
		"import urllib.request;urllib.request.urlopen('http://127.0.0.1:8000/healthz').read()"
done

fail=0
failures=()
check() { # check <description> <condition-exit-code>
	if [ "$2" -eq 0 ]; then
		echo "ok   $1"
	else
		echo "FAIL $1" >&2
		failures+=("$1")
		fail=1
	fi
}

phase "assertions"

# 1. The SPA, from the image that ships it.
body="$(hget -fsS -H "Accept: text/html" http://smoke-web/)"
case "$body" in *'id="root"'*) check "web serves the SPA shell" 0 ;; *) check "web serves the SPA shell" 1 ;; esac

# 2. `-I` would take nginx.conf's `= /healthz` branch, so this asks for the
#    actual document a browser gets instead.
headers="$(hget -fsS -D - -o /dev/null -H "Accept: text/html" http://smoke-web/)"
case "$headers" in
*[Cc]ontent-[Ss]ecurity-[Pp]olicy*) check "web sends Content-Security-Policy" 0 ;;
*) check "web sends Content-Security-Policy" 1 ;;
esac

# 3. Both hops: browser -> nginx -> platform-api -> Postgres. The catalogue is
#    unauthenticated and does no embedding, so nothing here needs a model.
catalog="$(hget -fsS http://smoke-web/api/skills/catalog)" || catalog=""
node -e '
const raw = process.argv[1];
if (!raw) { console.error("empty body from /api/skills/catalog"); process.exit(1); }
const j = JSON.parse(raw);
// contracts/openapi/public.yaml CatalogResponse: results is required and typed
// array. Go writes a nil slice as null, and an empty catalogue is a nil slice.
if (!Array.isArray(j.results)) {
  console.error("results is " + JSON.stringify(j.results) + ", not an array");
  process.exit(1);
}
if (typeof j.total !== "number" || typeof j.truncated !== "boolean") {
  console.error("total/truncated missing or wrong type: " + raw.slice(0, 200));
  process.exit(1);
}
' "$catalog" && rc=0 || rc=1
check "catalogue answers through nginx with a contract-shaped body" "$rc"

# 4. One rate-limit bucket across both API copies: 40 catalogue requests from
#    one address, alternating instances, overdraw a shared burst of 30 but would
#    fit two separate ones.
statuses="$(docker run --rm --network "$NET" --entrypoint sh "$CURL_IMAGE" -c '
	for i in $(seq 20); do
		for api in smoke-api smoke-api-2; do
			curl -s -o /dev/null -w "%{http_code}\n" "http://$api:8080/api/skills/catalog"
		done
	done')" || statuses=""
refused="$(printf '%s\n' "$statuses" | grep -c '^429$' || true)"
answered="$(printf '%s\n' "$statuses" | grep -c '^200$' || true)"
echo "rate limit across instances: $answered answered, $refused refused"
[ "$refused" -gt 0 ] && [ "$answered" -ge 30 ] && rc=0 || rc=1
check "both API copies draw on one rate-limit bucket" "$rc"

# 5. A session made on one API copy is honoured by the other.
me="$(docker run --rm --network "$NET" --entrypoint sh "$CURL_IMAGE" -c '
	session="$(curl -s -D - -o /dev/null -X POST -H "content-type: application/json" \
		-d "{\"user\":\"smoke-two-instances\"}" http://smoke-api:8080/auth/dev/login |
		sed -n "s/^[Ss]et-[Cc]ookie: \(sh_session=[^;]*\).*/\1/p")" &&
	[ -n "$session" ] &&
	curl -s -H "Cookie: $session" -o /dev/null -w "%{http_code}" http://smoke-api-2:8080/me')" || me=""
[ "$me" = 200 ] && rc=0 || rc=1
check "a session from one API copy is accepted by the other (got ${me:-nothing})" "$rc"

phase "playwright package, pulled and installed in the background"
if ! wait "$pw_pid"; then
	echo "stack-smoke: installing the playwright package failed:" >&2
	cat "$pwlog" >&2
	exit 1
fi
wait

phase "browser"
docker run --rm --network "$NET" \
	-v "$HOST_ROOT:/work:ro" -v "$PW_VOLUME:/pw" -w /pw \
	-e BASE_URL=http://smoke-web \
	"$PLAYWRIGHT_IMAGE" \
	sh -c 'cp /work/tools/ci/stack-browser.mjs /work/tools/ci/stack-seed.mjs /pw/ && node /pw/stack-browser.mjs' 2>&1 | tee -a "$nodelog" && rc=0 || rc=1
check "public routes render in a browser against the real API" "$rc"

# A short run of the load test through nginx, spread over both API copies:
# no 5xx and no slow reads. The catalogue's rate limit refuses most of this
# one address's requests, which the report counts apart from errors.
phase "load"
docker run --rm --network "$NET" -v "$HOST_ROOT:/work:ro" "$PLAYWRIGHT_IMAGE" \
	node /work/tools/ci/load.mjs --base http://smoke-web --rps 40 --seconds 15 2>&1 | tee -a "$nodelog" && rc=0 || rc=1
check "a short load run through both API copies has no server errors or slow reads" "$rc"

for worker in smoke-worker smoke-worker-2; do
	running="$(docker inspect -f '{{.State.Running}}' "$worker")"
	[ "$running" = "true" ] && rc=0 || rc=1
	check "$worker is still running after the browser and load passes" "$rc"
done

# 7. Credit on the real images: refused at 0, an operator grant, then allowed.
#    Operator ids and the creation entry are read at startup, so the API restarts
#    with them; nginx restarts too so it dials the new container.
phase "credit"
login="$(hget -sS -o /dev/null -w '%{http_code}' -X POST -H 'content-type: application/json' \
	-d '{"user":"smoke-operator"}' http://platform-api:8080/auth/dev/login)" || login=""
fork_source_login="$(hget -sS -o /dev/null -w '%{http_code}' -X POST -H 'content-type: application/json' \
	-d '{"user":"smoke-fork-source"}' http://platform-api:8080/auth/dev/login)" || fork_source_login=""
operator="$(docker exec -e PGPASSWORD=skillhub smoke-pg psql -h 127.0.0.1 -U skillhub -d skillhub -tAc \
	"select id from users where email = 'smoke-operator@dev.local'")" || operator=""
catalogued="$(docker exec -e PGPASSWORD=skillhub smoke-pg psql -h 127.0.0.1 -U skillhub -d skillhub -tAc \
	"update workspaces set is_catalog = true where owner_user_id = (select id from users where email = 'smoke-fork-source@dev.local')")" || catalogued=""
limits="$(grep '^CREATION_LIMITS_JSON=' "$REPO_ROOT/.env.example" | cut -d= -f2-)"
if [ "$login" = 204 ] && [ "$fork_source_login" = 204 ] && [ "$catalogued" = UPDATE\ 1 ] && [ -n "$operator" ] && [ -n "$limits" ]; then
	docker rm -f smoke-api smoke-api-2 >/dev/null
	start_apis \
		-e "OPERATOR_USER_IDS=$operator" -e CREATION_EXPOSED=on -e GENERATE_SKILL_EXPOSED=on \
		-e "CREATION_LIMITS_JSON=$limits" -e CREATION_WORKER_INTERNAL_ADDR=:8091 \
		-e CREATION_WORKER_INTERNAL_URL=http://smoke-worker:8091 -e CREATION_WORKER_INTERNAL_TOKEN=smoke-only
	docker restart smoke-web >/dev/null
	if wait_for "platform-api (credit)" 90 hget -fs -o /dev/null http://smoke-api:8080/healthz &&
		wait_for "platform-api-2 (credit)" 90 hget -fs -o /dev/null http://smoke-api-2:8080/healthz &&
		wait_for "web (credit)" 60 hget -fs -o /dev/null -H "Accept: text/html" http://smoke-web/ &&
		docker run --rm --network "$NET" -v "$HOST_ROOT:/work:ro" -v "$PW_VOLUME:/pw" -w /pw -e BASE_URL=http://smoke-web \
			"$PLAYWRIGHT_IMAGE" \
			sh -c 'cp /work/tools/ci/stack-credit.mjs /work/tools/ci/stack-seed.mjs /pw/ && node /pw/stack-credit.mjs' 2>&1 | tee -a "$nodelog"; then
		rc=0
	else
		rc=1
	fi
else
	echo "credit setup: login=$login fork_source_login=$fork_source_login catalogued=${catalogued:-none} operator=${operator:-none} limits=${limits:+set}" >&2
	rc=1
fi
check "credit refuses at 0 and an operator grant unblocks it, on the real images" "$rc"

if [ "$fail" -ne 0 ]; then
	echo "stack-smoke: at least one assertion failed" >&2
	exit 1
fi
echo "stack-smoke: all assertions passed"
