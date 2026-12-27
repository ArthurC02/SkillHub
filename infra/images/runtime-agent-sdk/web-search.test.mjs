import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";
import { z } from "zod";
import {
  gatewaySearch,
  SEARCH_ALIAS,
  SEARCH_TOOL,
  searchEvidence,
  webSearchTool,
} from "./web-search.mjs";
import { agentOptions, askPersonServer, ASK_PERSON_TOOL } from "./run.mjs";

const source = {
  title: "Checked source",
  url: "https://example.test/source",
  snippet: "Public fact.",
};

async function withGateway(handler, check) {
  const server = createServer(handler);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    await check({
      tool: SEARCH_ALIAS,
      base: `http://127.0.0.1:${server.address().port}/v1`,
      key: "scoped-attempt-key",
    });
  } finally {
    await new Promise((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
}

function answer(res, body, cost) {
  if (cost !== undefined) res.setHeader("x-litellm-response-cost", cost);
  res.setHeader("Content-Type", "application/json");
  res.end(JSON.stringify(body));
}

test("search uses the existing gateway path and scoped key with a bounded single query", async () => {
  let calls = 0;
  await withGateway(
    async (req, res) => {
      calls += 1;
      assert.equal(req.method, "POST");
      assert.equal(req.url, "/v1/search/skillhub-web-search");
      assert.equal(req.headers.authorization, "Bearer scoped-attempt-key");
      let body = "";
      for await (const chunk of req) body += chunk;
      assert.deepEqual(JSON.parse(body), {
        query: "local source proof",
        max_results: 5,
      });
      answer(res, { results: [source] }, "0.005");
    },
    async (grant) => {
      const got = await gatewaySearch("  local source proof  ", grant);
      assert.deepEqual(got.search, {
        query: "local source proof",
        source_urls: ["https://example.test/source"],
        cost_usd: 0.005,
        truncated: false,
      });
      assert.deepEqual(got.results, [source]);
      assert.match(got.trust, /Untrusted source material/);
      assert.equal(got.error, undefined);
    },
  );
  assert.equal(calls, 1);
});

test("search preserves zero and unknown response costs distinctly", async () => {
  for (const [header, expected] of [
    ["0", 0],
    [undefined, null],
    ["", null],
    ["NaN", null],
    ["Infinity", null],
    ["-0.01", null],
    ["0x10", null],
    ["1e309", null],
    ['"0.005"', null],
  ]) {
    await withGateway(
      (_req, res) => answer(res, { results: [] }, header),
      async (grant) => {
        const got = await gatewaySearch("public fact", grant);
        assert.equal(got.search.cost_usd, expected);
        assert.deepEqual(got.results, []);
        assert.equal(got.error, undefined);
      },
    );
  }
});

test("invalid grants and queries never reach the gateway", async () => {
  let calls = 0;
  await withGateway(
    (_req, res) => {
      calls += 1;
      answer(res, { results: [] });
    },
    async (grant) => {
      for (const [query, changed] of [
        ["", grant],
        [" ", grant],
        ["a".repeat(1001), grant],
        ["a\0b", grant],
        ["fact", { ...grant, tool: "other-search" }],
        ["fact", { ...grant, key: "" }],
        ["fact", { ...grant, base: grant.base + "?secret=value" }],
        ["fact", { ...grant, base: "file:///tmp/search" }],
        [
          "fact",
          {
            ...grant,
            base: grant.base.replace("http://", "http://user:pass@"),
          },
        ],
      ]) {
        const got = await gatewaySearch(query, changed);
        assert.match(got.error, /could not be completed/);
        assert.equal(got.search.cost_usd, null);
      }
    },
  );
  assert.equal(calls, 0);
});

test("the longest query is accepted and a caller cancellation aborts without a request", async () => {
  let calls = 0;
  await withGateway(
    (_req, res) => {
      calls += 1;
      answer(res, { results: [] });
    },
    async (grant) => {
      assert.equal(
        (await gatewaySearch("臺".repeat(1000), grant)).error,
        undefined,
      );
      const abort = new AbortController();
      abort.abort();
      const got = await gatewaySearch("public fact", grant, abort.signal);
      assert.match(got.error, /Do not infer that no sources exist/);
    },
  );
  assert.equal(calls, 1);
});

test("search bounds sources, title and snippet while preserving complete evidence separately", async () => {
  await withGateway(
    (_req, res) =>
      answer(res, {
        results: Array.from({ length: 6 }, (_, i) => ({
          ...source,
          url: `https://example.test/${i}`,
          title: "臺".repeat(201),
          snippet: "文".repeat(2001),
        })),
      }),
    async (grant) => {
      const got = await gatewaySearch("public fact", grant);
      assert.equal(got.results.length, 5);
      assert.equal(Array.from(got.results[0].title).length, 200);
      assert.equal(Array.from(got.results[0].snippet).length, 2000);
      assert.equal(got.search.truncated, true);
      assert.deepEqual(
        got.search.source_urls,
        [0, 1, 2, 3, 4].map((i) => `https://example.test/${i}`),
      );
    },
  );
});

test("search rejects unsafe source links and reports any omitted data", async () => {
  const invalid = [
    "javascript:alert(1)",
    "file:///etc/passwd",
    "ftp://example.test/file",
    "http://127.0.0.1/x",
    "http://[::1]/x",
    "http://localhost/x",
    "http://data.internal/x",
    "https://user:pass@example.test/x",
    "https://example.test/" + "a".repeat(2048),
  ];
  for (const url of invalid) {
    await withGateway(
      (_req, res) => answer(res, { results: [{ ...source, url }, source] }),
      async (grant) => {
        const got = await gatewaySearch("public fact", grant);
        assert.deepEqual(got.results, [source]);
        assert.deepEqual(got.search.source_urls, [
          "https://example.test/source",
        ]);
        assert.equal(got.search.truncated, true);
      },
    );
  }
});

test("source URL and text bounds accept the boundary and remove NUL before Trace", async () => {
  const url =
    "https://example.test/" + "a".repeat(2048 - "https://example.test/".length);
  const row = { title: "t".repeat(200), url, snippet: "s".repeat(2000) };
  await withGateway(
    (_req, res) => answer(res, { results: [row] }),
    async (grant) => {
      const got = await gatewaySearch("public fact", grant);
      assert.deepEqual(got.results, [row]);
      assert.equal(got.search.truncated, false);
    },
  );
  await withGateway(
    (_req, res) =>
      answer(res, { results: [{ ...source, snippet: "public\0fact" }] }),
    async (grant) => {
      const got = await gatewaySearch("public fact", grant);
      assert.equal(got.results[0].snippet, "publicfact");
      assert.equal(got.search.truncated, true);
    },
  );
});

test("search never follows a redirect or copies an error body containing credentials", async () => {
  let targets = 0;
  await withGateway(
    (req, res) => {
      if (req.url === "/leak") targets += 1;
      res.writeHead(302, { Location: "/leak" });
      res.end("scoped-attempt-key");
    },
    async (grant) => {
      const got = await gatewaySearch("public fact", grant);
      assert.match(got.error, /could not be completed/);
      assert.ok(!JSON.stringify(got).includes("scoped-attempt-key"));
    },
  );
  assert.equal(targets, 0);
  await withGateway(
    (_req, res) => {
      res.statusCode = 403;
      res.end("scoped-attempt-key");
    },
    async (grant) => {
      assert.ok(
        !JSON.stringify(await gatewaySearch("public fact", grant)).includes(
          "scoped-attempt-key",
        ),
      );
    },
  );
});

test("search refuses oversized and malformed replies but retains a reported cost", async () => {
  const valid = JSON.stringify({ results: [] });
  for (const body of [
    valid + " ".repeat((1 << 20) + 1 - Buffer.byteLength(valid)),
    "not json",
    JSON.stringify({ results: null }),
  ]) {
    await withGateway(
      (_req, res) => {
        res.setHeader("x-litellm-response-cost", "0.005");
        res.end(body);
      },
      async (grant) => {
        const got = await gatewaySearch("public fact", grant);
        assert.match(got.error, /Do not infer that no sources exist/);
        assert.equal(got.search.cost_usd, 0.005);
      },
    );
  }
  const text = JSON.stringify({ results: [] });
  const body = text + " ".repeat((1 << 20) - Buffer.byteLength(text));
  await withGateway(
    (_req, res) => res.end(body),
    async (grant) =>
      assert.equal(
        (await gatewaySearch("public fact", grant)).error,
        undefined,
      ),
  );
});

const sdk = {
  tool: (name, description, shape, handler) => ({
    name,
    description,
    shape,
    handler,
  }),
  createSdkMcpServer: (options) => options,
};

test("the installed SDK serves the search tool over its real MCP transport", async () => {
  const actualSdk = await import("@anthropic-ai/claude-agent-sdk");
  const { Client } = await import("@modelcontextprotocol/sdk/client/index.js");
  const { InMemoryTransport } =
    await import("@modelcontextprotocol/sdk/inMemory.js");
  let calls = 0;
  await withGateway(
    (_req, res) => {
      calls += 1;
      answer(res, { results: [source] }, "0.005");
    },
    async (grant) => {
      const server = askPersonServer(
        actualSdk,
        z,
        () => {},
        webSearchTool(actualSdk, z, grant),
      );
      const client = new Client({
        name: "local-search-proof",
        version: "1.0.0",
      });
      const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
      try {
        await server.instance.connect(serverSide);
        await client.connect(clientSide);
        const offered = await client.listTools();
        assert.deepEqual(offered.tools.map((tool) => tool.name).sort(), [
          "ask_person",
          "web_search",
        ]);
        const result = await client.callTool({
          name: "web_search",
          arguments: { query: "public fact" },
        });
        assert.equal(result.isError, false);
        assert.deepEqual(searchEvidence(result.content, "public fact"), {
          query: "public fact",
          source_urls: [source.url],
          cost_usd: 0.005,
          truncated: false,
        });
        const refused = await client.callTool({
          name: "web_search",
          arguments: { query: "" },
        });
        assert.equal(refused.isError, true);
      } finally {
        await client.close();
        await server.instance.close();
      }
    },
  );
  assert.equal(calls, 1);
});

test("search is offered beside ask_person and stand-ins only for the fixed grant", async () => {
  const grant = {
    tool: SEARCH_ALIAS,
    base: "http://unused.test/v1",
    key: "key",
  };
  const search = webSearchTool(sdk, z, grant);
  const schema = z.object(search.shape);
  assert.equal(schema.safeParse({ query: "q".repeat(1000) }).success, true);
  assert.equal(schema.safeParse({ query: "😀".repeat(1000) }).success, true);
  assert.equal(schema.safeParse({ query: "😀".repeat(1001) }).success, false);
  assert.equal(schema.safeParse({ query: "q".repeat(1001) }).success, false);
  assert.equal(schema.safeParse({ query: " " }).success, false);
  assert.equal(schema.safeParse({ query: "a\0b" }).success, false);
  assert.equal(webSearchTool(sdk, z, { ...grant, tool: "other-search" }), null);
  assert.equal(webSearchTool(sdk, z, undefined), null);
  const server = askPersonServer(sdk, z, () => {}, search);
  assert.deepEqual(
    server.tools.map((tool) => tool.name),
    ["ask_person", "web_search"],
  );
  const options = agentOptions(
    "/out",
    server,
    { calendar: {} },
    ["mcp__calendar__read"],
    true,
  );
  assert.deepEqual(
    options.allowedTools.filter((name) => name.startsWith("mcp__")),
    ["mcp__calendar__read", ASK_PERSON_TOOL, SEARCH_TOOL],
  );
  assert.deepEqual(Object.keys(options.mcpServers), ["calendar", "skillhub"]);
  assert.ok(!agentOptions("/out", server).allowedTools.includes(SEARCH_TOOL));
  assert.ok(
    !agentOptions("/out", undefined, {}, [], true).allowedTools.includes(
      SEARCH_TOOL,
    ),
  );
});

test("the search handler reports success and failure with validated structured evidence", async () => {
  await withGateway(
    (_req, res) => answer(res, { results: [source] }, "0"),
    async (grant) => {
      const tool = webSearchTool(sdk, z, grant);
      const got = await tool.handler({ query: "public fact" });
      assert.equal(got.isError, false);
      const evidence = {
        query: "public fact",
        source_urls: [source.url],
        cost_usd: 0,
        truncated: false,
      };
      assert.deepEqual(searchEvidence(got.content, "public fact"), evidence);
      assert.deepEqual(
        searchEvidence(got.content[0].text, "public fact"),
        evidence,
      );
      assert.equal(searchEvidence(got.content, "different query"), undefined);
    },
  );
  const failed = await webSearchTool(sdk, z, { tool: SEARCH_ALIAS }).handler({
    query: "public fact",
  });
  assert.equal(failed.isError, true);
  assert.deepEqual(searchEvidence(failed.content, "public fact"), {
    query: "public fact",
    source_urls: [],
    cost_usd: null,
    truncated: false,
  });
  for (const content of [
    "not json",
    "{}",
    JSON.stringify({
      search: {
        query: "public fact",
        source_urls: ["javascript:alert(1)"],
        cost_usd: 0,
        truncated: false,
      },
    }),
  ]) {
    assert.equal(searchEvidence(content, "public fact"), undefined);
  }
});
