/**
 * Smoke tests for `@john/axiom-ingest`. Each test injects a fake AxiomClient
 * via the `_client` escape hatch so the methods run end-to-end without
 * touching the network.
 *
 * @module
 */

import { assert, assertEquals } from "jsr:@std/assert@1";
import { createModelTestContext } from "jsr:@systeminit/swamp-testing";
import { model } from "./axiom-ingest.ts";

// deno-lint-ignore no-explicit-any
type AnyCtx = any;
// deno-lint-ignore no-explicit-any
type AnyArgs = any;

const OK_RESPONSE = {
  ingested: 1,
  failed: 0,
  processedBytes: 42,
  blocksCreated: 0,
  walLength: 1,
};

Deno.test("ingest-events posts JSON array with application/json", async () => {
  Deno.env.set("AXIOM_TOKEN", "test");
  const { context, getWrittenResources } = createModelTestContext({
    globalArgs: { apiUrl: "https://api.axiom.co", dataset: "test-ds" },
  });
  // deno-lint-ignore no-explicit-any
  let captured: any;
  const fakeClient = {
    // deno-lint-ignore no-explicit-any
    request: (opts: any) => {
      captured = opts;
      return Promise.resolve(OK_RESPONSE);
    },
    // deno-lint-ignore no-explicit-any
    requestRaw: (_opts: any) => Promise.reject(new Error("unused")),
  };
  await model.methods["ingest-events"].execute(
    {
      events: [{ foo: "bar" }, { foo: "baz" }],
      _client: fakeClient,
    } as AnyArgs,
    context as AnyCtx,
  );
  assertEquals(captured.method, "POST");
  assertEquals(captured.path, "/v1/datasets/test-ds/ingest");
  assertEquals(captured.contentType, "application/json");
  assertEquals(captured.body, [{ foo: "bar" }, { foo: "baz" }]);
  assertEquals(captured.rawBody, undefined);
  const written = getWrittenResources();
  assertEquals(written.length, 1);
  assertEquals(written[0].specName, "ingest");
  // deno-lint-ignore no-explicit-any
  const payload = written[0].data as any;
  assertEquals(payload.dataset, "test-ds");
  assertEquals(payload.eventCount, 2);
  assertEquals(payload.ingested, 1);
  assert(typeof payload.ingestedAt === "string");
});

Deno.test("ingest-ndjson posts rawBody with application/x-ndjson", async () => {
  Deno.env.set("AXIOM_TOKEN", "test");
  const { context, getWrittenResources } = createModelTestContext({
    globalArgs: { apiUrl: "https://api.axiom.co", dataset: "ndjson-ds" },
  });
  // deno-lint-ignore no-explicit-any
  let captured: any;
  const fakeClient = {
    // deno-lint-ignore no-explicit-any
    request: (opts: any) => {
      captured = opts;
      return Promise.resolve({ ...OK_RESPONSE, ingested: 3 });
    },
    // deno-lint-ignore no-explicit-any
    requestRaw: (_opts: any) => Promise.reject(new Error("unused")),
  };
  const ndjson = '{"a":1}\n{"a":2}\n{"a":3}\n';
  await model.methods["ingest-ndjson"].execute(
    { ndjson, _client: fakeClient } as AnyArgs,
    context as AnyCtx,
  );
  assertEquals(captured.method, "POST");
  assertEquals(captured.path, "/v1/datasets/ndjson-ds/ingest");
  assertEquals(captured.contentType, "application/x-ndjson");
  assertEquals(captured.rawBody, ndjson);
  assertEquals(captured.body, undefined);
  const written = getWrittenResources();
  assertEquals(written.length, 1);
  // deno-lint-ignore no-explicit-any
  const payload = written[0].data as any;
  assertEquals(payload.dataset, "ndjson-ds");
  assertEquals(payload.eventCount, 3);
  assertEquals(payload.ingested, 3);
});

Deno.test("ingest-csv posts rawBody with text/csv", async () => {
  Deno.env.set("AXIOM_TOKEN", "test");
  const { context, getWrittenResources } = createModelTestContext({
    globalArgs: { apiUrl: "https://api.axiom.co", dataset: "csv-ds" },
  });
  // deno-lint-ignore no-explicit-any
  let captured: any;
  const fakeClient = {
    // deno-lint-ignore no-explicit-any
    request: (opts: any) => {
      captured = opts;
      return Promise.resolve({ ...OK_RESPONSE, ingested: 2 });
    },
    // deno-lint-ignore no-explicit-any
    requestRaw: (_opts: any) => Promise.reject(new Error("unused")),
  };
  const csv = "ts,msg\n2026-05-26T00:00:00Z,hello\n2026-05-26T00:00:01Z,world\n";
  await model.methods["ingest-csv"].execute(
    { csv, _client: fakeClient } as AnyArgs,
    context as AnyCtx,
  );
  assertEquals(captured.method, "POST");
  assertEquals(captured.path, "/v1/datasets/csv-ds/ingest");
  assertEquals(captured.contentType, "text/csv");
  assertEquals(captured.rawBody, csv);
  assertEquals(captured.body, undefined);
  const written = getWrittenResources();
  assertEquals(written.length, 1);
  // deno-lint-ignore no-explicit-any
  const payload = written[0].data as any;
  assertEquals(payload.dataset, "csv-ds");
  // 3 non-empty lines minus header row = 2 data rows
  assertEquals(payload.eventCount, 2);
  assertEquals(payload.ingested, 2);
});
