/**
 * Smoke tests for `@john/axiom-starred-query`. Each method is exercised with a
 * fake AxiomClient injected through the private `_client` argument.
 *
 * @module
 */

import { assertEquals } from "jsr:@std/assert@1";
import { createModelTestContext } from "jsr:@systeminit/swamp-testing@0.20260525.18";
import { model } from "./axiom-starred-query.ts";
import type { AxiomClient, RequestOptions } from "./_lib/client.ts";

// deno-lint-ignore no-explicit-any
type AnyCtx = any;

interface Call {
  method: string;
  path: string;
  body?: unknown;
}

function fakeClient(responses: unknown[]): { client: AxiomClient; calls: Call[] } {
  const calls: Call[] = [];
  let i = 0;
  const client: AxiomClient = {
    request<T>(o: RequestOptions): Promise<T> {
      calls.push({ method: o.method, path: o.path, body: o.body });
      return Promise.resolve(responses[i++] as T);
    },
    requestRaw(_o: RequestOptions): Promise<Response> {
      throw new Error("not used");
    },
  };
  return { client, calls };
}

const SAMPLE = {
  id: "sq_123",
  kind: "apl" as const,
  name: "errors",
  who: "u_42",
  dataset: "logs",
  metadata: { team: "core" },
  query: { apl: "['logs'] | limit 10" },
};

Deno.test("list writes one resource per starred query", async () => {
  const { client, calls } = fakeClient([[SAMPLE, { ...SAMPLE, id: "sq_456" }]]);
  const { context, getWrittenResources } = createModelTestContext({
    globalArgs: { apiUrl: "https://api.axiom.co" },
    methodName: "list",
  });
  await model.methods.list.execute({ _client: client }, context as AnyCtx);
  assertEquals(calls[0].method, "GET");
  assertEquals(calls[0].path, "/v2/apl-starred-queries");
  assertEquals(getWrittenResources().length, 2);
});

Deno.test("get fetches one starred query", async () => {
  const { client, calls } = fakeClient([SAMPLE]);
  const { context, getWrittenResources } = createModelTestContext({
    globalArgs: { apiUrl: "https://api.axiom.co" },
    methodName: "get",
  });
  await model.methods.get.execute(
    { id: "sq_123", _client: client },
    context as AnyCtx,
  );
  assertEquals(calls[0].method, "GET");
  assertEquals(calls[0].path, "/v2/apl-starred-queries/sq_123");
  assertEquals(getWrittenResources().length, 1);
});

Deno.test("create POSTs and stores the response", async () => {
  const { client, calls } = fakeClient([SAMPLE]);
  const { context, getWrittenResources } = createModelTestContext({
    globalArgs: { apiUrl: "https://api.axiom.co" },
    methodName: "create",
  });
  await model.methods.create.execute(
    {
      name: "errors",
      who: "u_42",
      query: { apl: "['logs'] | limit 10" },
      _client: client,
    },
    context as AnyCtx,
  );
  assertEquals(calls[0].method, "POST");
  assertEquals(calls[0].path, "/v2/apl-starred-queries");
  assertEquals(getWrittenResources().length, 1);
});

Deno.test("update PUTs and stores the response", async () => {
  const { client, calls } = fakeClient([SAMPLE]);
  const { context, getWrittenResources } = createModelTestContext({
    globalArgs: { apiUrl: "https://api.axiom.co" },
    methodName: "update",
  });
  await model.methods.update.execute(
    { id: "sq_123", name: "errors-v2", _client: client },
    context as AnyCtx,
  );
  assertEquals(calls[0].method, "PUT");
  assertEquals(calls[0].path, "/v2/apl-starred-queries/sq_123");
  assertEquals(getWrittenResources().length, 1);
});

Deno.test("delete DELETEs and writes no resources", async () => {
  const { client, calls } = fakeClient([undefined]);
  const { context, getWrittenResources } = createModelTestContext({
    globalArgs: { apiUrl: "https://api.axiom.co" },
    methodName: "delete",
  });
  await model.methods.delete.execute(
    { id: "sq_123", _client: client },
    context as AnyCtx,
  );
  assertEquals(calls[0].method, "DELETE");
  assertEquals(calls[0].path, "/v2/apl-starred-queries/sq_123");
  assertEquals(getWrittenResources().length, 0);
});
