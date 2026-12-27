import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import {
  childOverlay,
  configuredModelServices,
  parseDotEnv,
  readDotEnv,
  releasePath,
  resolve,
  serviceChildEnv,
} from "./env.mjs";

test("model cost disclosure follows the effective runtime connections and reveals only setting names", () => {
  assert.deepEqual(configuredModelServices({}, {}), []);
  assert.deepEqual(
    configuredModelServices(
      { LLM_SERVICE_URL: "http://llm.test/?token=private" },
      {},
    ),
    ["LLM_SERVICE_URL"],
  );
  assert.deepEqual(
    configuredModelServices(
      {},
      { SKILLHUB_MODEL_GATEWAY_URL: "http://gateway.test" },
    ),
    ["SKILLHUB_MODEL_GATEWAY_URL"],
  );
  assert.deepEqual(
    configuredModelServices(
      { LLM_SERVICE_URL: "http://llm.test" },
      { SKILLHUB_MODEL_GATEWAY_URL: "http://gateway.test" },
    ),
    ["LLM_SERVICE_URL", "SKILLHUB_MODEL_GATEWAY_URL"],
  );
  assert.deepEqual(
    configuredModelServices(
      { LLM_SERVICE_URL: "http://llm.test" },
      { LLM_SERVICE_URL: "" },
    ),
    ["LLM_SERVICE_URL"],
  );
  assert.deepEqual(
    configuredModelServices(
      { SKILLHUB_MODEL_GATEWAY_ADMIN_URL: "http://admin.test" },
      {},
    ),
    [],
  );
});

test("service children withhold the provider key without changing the parent or other settings", () => {
  const parent = {
    OPENAI_API_KEY: "sk-fake-provider",
    PATH: "/usr/bin",
    LLM_SERVICE_TOKEN: "service-token",
    DATABASE_URL: "core-connection",
    OBJSTORE_SECRET_KEY: "core-storage-secret",
  };
  assert.deepEqual(serviceChildEnv(parent), {
    PATH: "/usr/bin",
    LLM_SERVICE_TOKEN: "service-token",
    DATABASE_URL: "core-connection",
    OBJSTORE_SECRET_KEY: "core-storage-secret",
  });
  assert.deepEqual(parent, {
    OPENAI_API_KEY: "sk-fake-provider",
    PATH: "/usr/bin",
    LLM_SERVICE_TOKEN: "service-token",
    DATABASE_URL: "core-connection",
    OBJSTORE_SECRET_KEY: "core-storage-secret",
  });
  assert.deepEqual(serviceChildEnv({ PATH: "/usr/bin" }), { PATH: "/usr/bin" });
});

test("parses the shapes .env.example actually writes", () => {
  const env = parseDotEnv(
    [
      "# a comment",
      "",
      "DEV_LOGIN=1",
      "  APP_URL=http://localhost:5173  ",
      "EMPTY=",
      "DATABASE_URL=postgres://u:p@localhost:5432/db?sslmode=disable",
      'QUOTED="a value"',
      "export EXPORTED=yes",
      "not a variable line",
      "=novalue",
      "1FOO=bar",
    ].join("\n"),
  );
  assert.deepEqual(env, {
    DEV_LOGIN: "1",
    APP_URL: "http://localhost:5173",
    EMPTY: "",
    DATABASE_URL: "postgres://u:p@localhost:5432/db?sslmode=disable",
    QUOTED: "a value",
    EXPORTED: "yes",
  });
});

test("the shell wins over the file, and the file over nothing", () => {
  const dotEnv = { A: "from-file", B: "from-file" };
  const shell = { A: "from-shell" };
  assert.equal(resolve(dotEnv, shell, "A"), "from-shell");
  assert.equal(resolve(dotEnv, shell, "B"), "from-file");
  assert.equal(resolve(dotEnv, shell, "C"), "");
});

test("the overlay carries only what the shell has not set", () => {
  const overlay = childOverlay({ A: "file", B: "file" }, { A: "shell" });
  assert.deepEqual(overlay, { B: "file" });
});

test("a blank line in .env cannot shadow a value the launcher mints", () => {
  const overlay = childOverlay({ SKILLHUB_TRACE_INGEST_SECRET: "" }, {});
  assert.deepEqual(overlay, {});

  const minted = { SKILLHUB_TRACE_INGEST_SECRET: "a-real-secret" };
  const childEnv = { ...minted, ...overlay };
  assert.equal(childEnv.SKILLHUB_TRACE_INGEST_SECRET, "a-real-secret");
});

test("a value supplied in .env counts as supplied", () => {
  assert.equal(
    resolve(
      { SKILLHUB_TRACE_INGEST_SECRET: "mine" },
      {},
      "SKILLHUB_TRACE_INGEST_SECRET",
    ),
    "mine",
  );
  assert.equal(
    resolve(
      { SKILLHUB_TRACE_INGEST_SECRET: "" },
      {},
      "SKILLHUB_TRACE_INGEST_SECRET",
    ),
    "",
  );
});

test("a checkout with no .env still resolves, to nothing", () => {
  assert.deepEqual(childOverlay({}, { PATH: "/usr/bin" }), {});
  assert.equal(resolve({}, {}, "ANYTHING"), "");
});

test("a trailing comment is not part of the value", () => {
  assert.equal(
    parseDotEnv("GENERATE_SKILL_EXPOSED=on # 只在 demo 開")
      .GENERATE_SKILL_EXPOSED,
    "on",
  );
  assert.equal(
    parseDotEnv("SKILLHUB_RUN_MODEL=gpt-5.4-mini # mini 層").SKILLHUB_RUN_MODEL,
    "gpt-5.4-mini",
  );
  assert.equal(parseDotEnv("A=p#ss").A, "p#ss");
  assert.equal(parseDotEnv('A="on # 真的要這個字串"').A, "on # 真的要這個字串");
});

test("an exported-but-empty shell variable is not an instruction", () => {
  const dotEnv = { OPERATOR_USER_IDS: "abc" };
  assert.equal(
    resolve(dotEnv, { OPERATOR_USER_IDS: "" }, "OPERATOR_USER_IDS"),
    "abc",
  );
  assert.deepEqual(childOverlay(dotEnv, { OPERATOR_USER_IDS: "" }), {
    OPERATOR_USER_IDS: "abc",
  });
  assert.equal(
    resolve(dotEnv, { OPERATOR_USER_IDS: "xyz" }, "OPERATOR_USER_IDS"),
    "xyz",
  );
  assert.deepEqual(childOverlay(dotEnv, { OPERATOR_USER_IDS: "xyz" }), {});
});

test("readDotEnv reads an existing file and returns {} when the file is missing", () => {
  const dir = mkdtempSync(join(tmpdir(), "cleanmode-env-"));
  const file = join(dir, ".env");
  try {
    writeFileSync(file, "A=1\nB=two\n");
    assert.deepEqual(readDotEnv(file), { A: "1", B: "two" });
    assert.deepEqual(readDotEnv(join(dir, "missing.env")), {});
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the release list the launcher announces is the one the API will read", () => {
  const fallback = "/tmp/launcher-owned.txt";
  assert.equal(releasePath({}, {}, fallback), fallback);
  assert.equal(
    releasePath({ SKILLHUB_CLEAN_MODE_RELEASES: "D:/demo.txt" }, {}, fallback),
    "D:/demo.txt",
  );
  assert.equal(
    releasePath(
      { SKILLHUB_CLEAN_MODE_RELEASES: "D:/demo.txt" },
      { SKILLHUB_CLEAN_MODE_RELEASES: "E:/x.txt" },
      fallback,
    ),
    "E:/x.txt",
  );
});
