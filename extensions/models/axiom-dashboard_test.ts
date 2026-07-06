/**
 * Smoke tests for `@john/axiom-dashboard`. Each method is exercised with a
 * fake AxiomClient injected through the private `_client` argument.
 *
 * @module
 */

import { assertEquals } from "jsr:@std/assert@1";
import { createModelTestContext } from "jsr:@systeminit/swamp-testing@0.20260525.18";
import { model } from "./axiom-dashboard.ts";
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

const DOC = {
  name: "ops",
  owner: "u_1",
  charts: [],
  layout: [],
  refreshTime: 60 as const,
  schemaVersion: 2 as const,
  timeWindowStart: "qr-now-1h",
  timeWindowEnd: "qr-now",
};

const RESOURCE = {
  uid: "dash_abc",
  id: "id_1",
  version: 1,
  dashboard: DOC,
  createdAt: "2024-01-01T00:00:00Z",
  updatedAt: "2024-01-01T00:00:00Z",
  createdBy: "u_1",
  updatedBy: "u_1",
};

const WRITE_RESP = {
  status: "created" as const,
  overwritten: false,
  dashboard: RESOURCE,
};

Deno.test("list writes one resource per dashboard", async () => {
  const { client, calls } = fakeClient([[RESOURCE, { ...RESOURCE, uid: "dash_def" }]]);
  const { context, getWrittenResources } = createModelTestContext({
    globalArgs: { apiUrl: "https://api.axiom.co" },
    methodName: "list",
  });
  await model.methods.list.execute({ _client: client }, context as AnyCtx);
  assertEquals(calls[0].method, "GET");
  assertEquals(calls[0].path, "/v2/dashboards");
  assertEquals(getWrittenResources().length, 2);
});

Deno.test("get fetches one dashboard by UID", async () => {
  const { client, calls } = fakeClient([RESOURCE]);
  const { context, getWrittenResources } = createModelTestContext({
    globalArgs: { apiUrl: "https://api.axiom.co" },
    methodName: "get",
  });
  await model.methods.get.execute(
    { uid: "dash_abc", _client: client },
    context as AnyCtx,
  );
  assertEquals(calls[0].method, "GET");
  assertEquals(calls[0].path, "/v2/dashboards/uid/dash_abc");
  assertEquals(getWrittenResources().length, 1);
});

Deno.test("create POSTs and stores the response", async () => {
  const { client, calls } = fakeClient([WRITE_RESP]);
  const { context, getWrittenResources } = createModelTestContext({
    globalArgs: { apiUrl: "https://api.axiom.co" },
    methodName: "create",
  });
  await model.methods.create.execute(
    { dashboard: DOC, _client: client },
    context as AnyCtx,
  );
  assertEquals(calls[0].method, "POST");
  assertEquals(calls[0].path, "/v2/dashboards");
  assertEquals(getWrittenResources().length, 1);
});

Deno.test("update PUTs and stores the response", async () => {
  const { client, calls } = fakeClient([WRITE_RESP]);
  const { context, getWrittenResources } = createModelTestContext({
    globalArgs: { apiUrl: "https://api.axiom.co" },
    methodName: "update",
  });
  await model.methods.update.execute(
    { uid: "dash_abc", dashboard: DOC, version: 1, _client: client },
    context as AnyCtx,
  );
  assertEquals(calls[0].method, "PUT");
  assertEquals(calls[0].path, "/v2/dashboards/uid/dash_abc");
  assertEquals(getWrittenResources().length, 1);
});

Deno.test("delete DELETEs and writes no resources", async () => {
  const { client, calls } = fakeClient([undefined]);
  const { context, getWrittenResources } = createModelTestContext({
    globalArgs: { apiUrl: "https://api.axiom.co" },
    methodName: "delete",
  });
  await model.methods.delete.execute(
    { uid: "dash_abc", _client: client },
    context as AnyCtx,
  );
  assertEquals(calls[0].method, "DELETE");
  assertEquals(calls[0].path, "/v2/dashboards/uid/dash_abc");
  assertEquals(getWrittenResources().length, 0);
});

Deno.test("patch-chart PATCHes the chart endpoint", async () => {
  const { client, calls } = fakeClient([WRITE_RESP]);
  const { context, getWrittenResources } = createModelTestContext({
    globalArgs: { apiUrl: "https://api.axiom.co" },
    methodName: "patch-chart",
  });
  await model.methods["patch-chart"].execute(
    {
      uid: "dash_abc",
      chartId: "chart_1",
      chart: { title: "renamed" },
      version: 1,
      _client: client,
    },
    context as AnyCtx,
  );
  assertEquals(calls[0].method, "PATCH");
  assertEquals(calls[0].path, "/v2/dashboards/uid/dash_abc/charts/chart_1");
  assertEquals(getWrittenResources().length, 1);
});
