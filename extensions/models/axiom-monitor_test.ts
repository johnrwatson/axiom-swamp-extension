/**
 * Unit tests for `@john/axiom-monitor`. Each method is exercised via
 * `createModelTestContext` with an injected fake AxiomClient so no real HTTP
 * traffic is required.
 *
 * @module
 */

import { assertEquals } from "jsr:@std/assert@1";
import { createModelTestContext } from "jsr:@systeminit/swamp-testing@0.20260525.18";
import { model } from "./axiom-monitor.ts";

// deno-lint-ignore no-explicit-any
type AnyCtx = any;

interface CapturedRequest {
  method: string;
  path: string;
  body?: unknown;
}

/** Build a fake AxiomClient that returns canned responses and records requests. */
function fakeClient(responder: (r: CapturedRequest) => unknown) {
  const captured: CapturedRequest[] = [];
  return {
    captured,
    client: {
      request<T>(opts: CapturedRequest): Promise<T> {
        captured.push({
          method: opts.method,
          path: opts.path,
          body: opts.body,
        });
        return Promise.resolve(responder(opts) as T);
      },
      requestRaw(_opts: CapturedRequest): Promise<Response> {
        throw new Error("not used in these tests");
      },
    },
  };
}

const MONITOR_FIXTURE = {
  id: "mon_abc123",
  name: "Prod CPU",
  type: "Threshold",
  description: "CPU > 90%",
  intervalMinutes: 5,
};

Deno.test("axiom-monitor: list writes one resource per monitor", async () => {
  const { client, captured } = fakeClient(() => [MONITOR_FIXTURE]);
  const { context, getWrittenResources } = createModelTestContext({
    globalArgs: { apiUrl: "https://api.axiom.co" },
    methodName: "list",
  });

  await model.methods.list.execute(
    { _client: client },
    context as AnyCtx,
  );

  const resources = getWrittenResources();
  assertEquals(resources.length, 1);
  assertEquals(resources[0].specName, "monitor");
  assertEquals(resources[0].name, "monitor-mon-abc123");
  assertEquals(resources[0].data.id, "mon_abc123");
  assertEquals(captured[0].method, "GET");
  assertEquals(captured[0].path, "/v2/monitors");
});

Deno.test("axiom-monitor: get fetches and writes one monitor", async () => {
  const { client, captured } = fakeClient(() => MONITOR_FIXTURE);
  const { context, getWrittenResources } = createModelTestContext({
    globalArgs: { apiUrl: "https://api.axiom.co" },
    methodName: "get",
  });

  await model.methods.get.execute(
    { id: "mon_abc123", _client: client },
    context as AnyCtx,
  );

  const resources = getWrittenResources();
  assertEquals(resources.length, 1);
  assertEquals(resources[0].name, "monitor-mon-abc123");
  assertEquals(captured[0].method, "GET");
  assertEquals(captured[0].path, "/v2/monitors/mon_abc123");
});

Deno.test("axiom-monitor: create POSTs body and writes a resource", async () => {
  const { client, captured } = fakeClient(() => MONITOR_FIXTURE);
  const { context, getWrittenResources } = createModelTestContext({
    globalArgs: { apiUrl: "https://api.axiom.co" },
    methodName: "create",
  });

  await model.methods.create.execute(
    {
      name: "Prod CPU",
      type: "Threshold",
      description: "CPU > 90%",
      intervalMinutes: 5,
      threshold: 90,
      operator: "Above",
      _client: client,
    },
    context as AnyCtx,
  );

  assertEquals(captured[0].method, "POST");
  assertEquals(captured[0].path, "/v2/monitors");
  const body = captured[0].body as Record<string, unknown>;
  assertEquals(body.name, "Prod CPU");
  assertEquals(body.type, "Threshold");
  assertEquals(body.threshold, 90);
  assertEquals(body.operator, "Above");
  const resources = getWrittenResources();
  assertEquals(resources.length, 1);
  assertEquals(resources[0].name, "monitor-mon-abc123");
});

Deno.test("axiom-monitor: update PUTs body and writes a resource", async () => {
  const { client, captured } = fakeClient(() => MONITOR_FIXTURE);
  const { context, getWrittenResources } = createModelTestContext({
    globalArgs: { apiUrl: "https://api.axiom.co" },
    methodName: "update",
  });

  await model.methods.update.execute(
    {
      id: "mon_abc123",
      name: "Prod CPU",
      type: "Threshold",
      threshold: 95,
      _client: client,
    },
    context as AnyCtx,
  );

  assertEquals(captured[0].method, "PUT");
  assertEquals(captured[0].path, "/v2/monitors/mon_abc123");
  const body = captured[0].body as Record<string, unknown>;
  assertEquals(body.name, "Prod CPU");
  assertEquals(body.threshold, 95);
  const resources = getWrittenResources();
  assertEquals(resources.length, 1);
});

Deno.test("axiom-monitor: delete calls DELETE and writes no resources", async () => {
  const { client, captured } = fakeClient(() => undefined);
  const { context, getWrittenResources } = createModelTestContext({
    globalArgs: { apiUrl: "https://api.axiom.co" },
    methodName: "delete",
  });

  await model.methods.delete.execute(
    { id: "mon_abc123", _client: client },
    context as AnyCtx,
  );

  assertEquals(captured[0].method, "DELETE");
  assertEquals(captured[0].path, "/v2/monitors/mon_abc123");
  assertEquals(getWrittenResources().length, 0);
});

Deno.test("axiom-monitor: history GETs with time window and writes monitor-history", async () => {
  const entries = [
    { name: "alert", checkId: "chk_1", timestamp: "2024-01-01T00:00:00Z", state: "open" },
  ];
  const { client, captured } = fakeClient(() => entries);
  const { context, getWrittenResources } = createModelTestContext({
    globalArgs: { apiUrl: "https://api.axiom.co" },
    methodName: "history",
  });

  await model.methods.history.execute(
    {
      id: "mon_abc123",
      startTime: "2024-01-01T00:00:00Z",
      endTime: "2024-01-02T00:00:00Z",
      _client: client,
    },
    context as AnyCtx,
  );

  assertEquals(captured[0].method, "GET");
  assertEquals(
    captured[0].path,
    "/v2/monitors/mon_abc123/history?startTime=2024-01-01T00%3A00%3A00Z&endTime=2024-01-02T00%3A00%3A00Z",
  );
  const resources = getWrittenResources();
  assertEquals(resources.length, 1);
  assertEquals(resources[0].specName, "monitor-history");
  assertEquals(resources[0].name, "monitor-history-mon-abc123");
  assertEquals(resources[0].data.monitorId, "mon_abc123");
  assertEquals((resources[0].data.entries as unknown[]).length, 1);
});
