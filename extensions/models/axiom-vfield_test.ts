/**
 * Smoke tests for `@john/axiom-vfield`. One happy-path test per method,
 * exercised against an injected fake AxiomClient — no real HTTP traffic.
 *
 * @module
 */

import { assertEquals } from "jsr:@std/assert@1";
import { createModelTestContext } from "jsr:@systeminit/swamp-testing";
import { model } from "./axiom-vfield.ts";

// deno-lint-ignore no-explicit-any
type AnyCtx = any;

Deno.test("list writes one resource per virtual field", async () => {
  Deno.env.set("AXIOM_TOKEN", "test");
  const { context, getWrittenResources } = createModelTestContext({
    globalArgs: { apiUrl: "https://api.axiom.co", dataset: "test-ds" },
  });
  const calls: Array<{ method: string; path: string }> = [];
  const fakeClient = {
    request: (opts: { method: string; path: string }) => {
      calls.push(opts);
      return Promise.resolve([
        { id: "vf-1", dataset: "test-ds", name: "double", expression: "x*2" },
        { id: "vf-2", dataset: "test-ds", name: "triple", expression: "x*3" },
      ]);
    },
    requestRaw: () => Promise.reject(new Error("unused")),
  };
  await model.methods.list.execute({ _client: fakeClient }, context as AnyCtx);
  assertEquals(calls[0].method, "GET");
  assertEquals(calls[0].path, "/v2/vfields?dataset=test-ds");
  const written = getWrittenResources();
  assertEquals(written.length, 2);
  assertEquals(written[0].specName, "vfield");
  assertEquals(written[0].name, "vfield-vf-1");
  assertEquals(written[1].name, "vfield-vf-2");
});

Deno.test("create POSTs the body and writes the result", async () => {
  Deno.env.set("AXIOM_TOKEN", "test");
  const { context, getWrittenResources } = createModelTestContext({
    globalArgs: { apiUrl: "https://api.axiom.co", dataset: "test-ds" },
  });
  const calls: Array<{ method: string; path: string; body?: unknown }> = [];
  const fakeClient = {
    request: (opts: { method: string; path: string; body?: unknown }) => {
      calls.push(opts);
      return Promise.resolve({
        id: "vf-new",
        dataset: "test-ds",
        name: "double",
        expression: "x*2",
      });
    },
    requestRaw: () => Promise.reject(new Error("unused")),
  };
  await model.methods.create.execute(
    { name: "double", expression: "x*2", _client: fakeClient },
    context as AnyCtx,
  );
  assertEquals(calls[0].method, "POST");
  assertEquals(calls[0].path, "/v2/vfields");
  assertEquals(calls[0].body, {
    dataset: "test-ds",
    name: "double",
    expression: "x*2",
  });
  const written = getWrittenResources();
  assertEquals(written.length, 1);
  assertEquals(written[0].name, "vfield-vf-new");
});

Deno.test("get writes a single vfield resource", async () => {
  Deno.env.set("AXIOM_TOKEN", "test");
  const { context, getWrittenResources } = createModelTestContext({
    globalArgs: { apiUrl: "https://api.axiom.co" },
  });
  const calls: Array<{ method: string; path: string }> = [];
  const fakeClient = {
    request: (opts: { method: string; path: string }) => {
      calls.push(opts);
      return Promise.resolve({
        id: "vf-1",
        dataset: "test-ds",
        name: "double",
        expression: "x*2",
      });
    },
    requestRaw: () => Promise.reject(new Error("unused")),
  };
  await model.methods.get.execute(
    { id: "vf-1", _client: fakeClient },
    context as AnyCtx,
  );
  assertEquals(calls[0].method, "GET");
  assertEquals(calls[0].path, "/v2/vfields/vf-1");
  const written = getWrittenResources();
  assertEquals(written.length, 1);
  assertEquals(written[0].name, "vfield-vf-1");
});

Deno.test("update PUTs the body and writes the result", async () => {
  Deno.env.set("AXIOM_TOKEN", "test");
  const { context, getWrittenResources } = createModelTestContext({
    globalArgs: { apiUrl: "https://api.axiom.co" },
  });
  const calls: Array<{ method: string; path: string; body?: unknown }> = [];
  const fakeClient = {
    request: (opts: { method: string; path: string; body?: unknown }) => {
      calls.push(opts);
      return Promise.resolve({
        id: "vf-1",
        dataset: "test-ds",
        name: "double",
        expression: "x*4",
      });
    },
    requestRaw: () => Promise.reject(new Error("unused")),
  };
  await model.methods.update.execute(
    {
      id: "vf-1",
      dataset: "test-ds",
      name: "double",
      expression: "x*4",
      _client: fakeClient,
    },
    context as AnyCtx,
  );
  assertEquals(calls[0].method, "PUT");
  assertEquals(calls[0].path, "/v2/vfields/vf-1");
  const written = getWrittenResources();
  assertEquals(written.length, 1);
  assertEquals(written[0].data.expression, "x*4");
});

Deno.test("delete sends DELETE and writes no resource", async () => {
  Deno.env.set("AXIOM_TOKEN", "test");
  const { context, getWrittenResources } = createModelTestContext({
    globalArgs: { apiUrl: "https://api.axiom.co" },
  });
  const calls: Array<{ method: string; path: string }> = [];
  const fakeClient = {
    request: (opts: { method: string; path: string }) => {
      calls.push(opts);
      return Promise.resolve(undefined);
    },
    requestRaw: () => Promise.reject(new Error("unused")),
  };
  await model.methods.delete.execute(
    { id: "vf-1", _client: fakeClient },
    context as AnyCtx,
  );
  assertEquals(calls[0].method, "DELETE");
  assertEquals(calls[0].path, "/v2/vfields/vf-1");
  assertEquals(getWrittenResources().length, 0);
});
