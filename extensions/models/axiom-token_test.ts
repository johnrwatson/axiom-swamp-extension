/**
 * Happy-path unit tests for the `@john/axiom-token` model — one test per
 * method, exercising the request/response wiring with a stubbed AxiomClient
 * injected via `_client`.
 *
 * @module
 */

import { assertEquals } from "jsr:@std/assert@1";
import { createModelTestContext } from "jsr:@systeminit/swamp-testing@0.20260525.18";
import { model } from "./axiom-token.ts";
import type { AxiomClient, RequestOptions } from "./_lib/client.ts";

// deno-lint-ignore no-explicit-any
type AnyCtx = any;

interface RecordedRequest {
  method: string;
  path: string;
  body?: unknown;
}

function makeClient<T>(response: T): {
  client: AxiomClient;
  calls: RecordedRequest[];
} {
  const calls: RecordedRequest[] = [];
  const client: AxiomClient = {
    request: ((opts: RequestOptions) => {
      calls.push({ method: opts.method, path: opts.path, body: opts.body });
      return Promise.resolve(response as unknown);
      // deno-lint-ignore no-explicit-any
    }) as any,
    requestRaw: () => Promise.resolve(new Response()),
  };
  return { client, calls };
}

Deno.test("axiom-token list writes one resource per token", async () => {
  const { client, calls } = makeClient([
    { id: "tok-1", name: "alpha", orgCapabilities: {}, datasetCapabilities: {} },
    { id: "tok-2", name: "beta", orgCapabilities: {}, datasetCapabilities: {} },
  ]);
  const { context, getWrittenResources } = createModelTestContext({
    globalArgs: { apiUrl: "https://api.axiom.co" },
  });
  await model.methods.list.execute({ _client: client }, context as AnyCtx);
  assertEquals(calls[0].method, "GET");
  assertEquals(calls[0].path, "/v2/tokens");
  assertEquals(getWrittenResources().length, 2);
  assertEquals(getWrittenResources()[0].name, "token-tok-1");
});

Deno.test("axiom-token get fetches one token by id", async () => {
  const { client, calls } = makeClient({
    id: "tok-9",
    name: "lookup",
    orgCapabilities: {},
    datasetCapabilities: {},
  });
  const { context, getWrittenResources } = createModelTestContext({
    globalArgs: { apiUrl: "https://api.axiom.co" },
  });
  await model.methods.get.execute(
    { id: "tok-9", _client: client },
    context as AnyCtx,
  );
  assertEquals(calls[0].method, "GET");
  assertEquals(calls[0].path, "/v2/tokens/tok-9");
  assertEquals(getWrittenResources()[0].name, "token-tok-9");
});

Deno.test("axiom-token create posts body and writes tokenWithSecret", async () => {
  const { client, calls } = makeClient({
    id: "tok-new",
    name: "fresh",
    token: "xaat-supersecret",
    orgCapabilities: {},
    datasetCapabilities: {},
  });
  const { context, getWrittenResources } = createModelTestContext({
    globalArgs: { apiUrl: "https://api.axiom.co" },
  });
  await model.methods.create.execute(
    { name: "fresh", description: "test", _client: client },
    context as AnyCtx,
  );
  assertEquals(calls[0].method, "POST");
  assertEquals(calls[0].path, "/v2/tokens");
  assertEquals((calls[0].body as { name: string }).name, "fresh");
  assertEquals(getWrittenResources()[0].specName, "tokenWithSecret");
});

Deno.test("axiom-token delete issues DELETE", async () => {
  const { client, calls } = makeClient(undefined);
  const { context, getWrittenResources } = createModelTestContext({
    globalArgs: { apiUrl: "https://api.axiom.co" },
  });
  await model.methods.delete.execute(
    { id: "tok-gone", _client: client },
    context as AnyCtx,
  );
  assertEquals(calls[0].method, "DELETE");
  assertEquals(calls[0].path, "/v2/tokens/tok-gone");
  assertEquals(getWrittenResources().length, 0);
});

Deno.test("axiom-token regenerate posts grace window and writes secret", async () => {
  const { client, calls } = makeClient({
    id: "tok-7",
    name: "rotate",
    token: "xaat-newvalue",
    orgCapabilities: {},
    datasetCapabilities: {},
  });
  const { context, getWrittenResources } = createModelTestContext({
    globalArgs: { apiUrl: "https://api.axiom.co" },
  });
  await model.methods.regenerate.execute(
    {
      id: "tok-7",
      existingTokenExpiresAt: "2026-06-01T00:00:00Z",
      _client: client,
    },
    context as AnyCtx,
  );
  assertEquals(calls[0].method, "POST");
  assertEquals(calls[0].path, "/v2/tokens/tok-7/regenerate");
  assertEquals(
    (calls[0].body as { existingTokenExpiresAt: string })
      .existingTokenExpiresAt,
    "2026-06-01T00:00:00Z",
  );
  assertEquals(getWrittenResources()[0].specName, "tokenWithSecret");
});
