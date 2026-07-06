/**
 * Smoke tests for `@john/axiom-mapfield`. One happy-path test per method,
 * exercised against an injected fake AxiomClient — no real HTTP traffic.
 *
 * @module
 */

import { assertEquals } from "jsr:@std/assert@1";
import { createModelTestContext } from "jsr:@systeminit/swamp-testing";
import { model } from "./axiom-mapfield.ts";

// deno-lint-ignore no-explicit-any
type AnyCtx = any;

Deno.test("list writes one resource per map field", async () => {
  Deno.env.set("AXIOM_TOKEN", "test");
  const { context, getWrittenResources } = createModelTestContext({
    globalArgs: { apiUrl: "https://api.axiom.co", dataset: "test-ds" },
  });
  const fakeClient = {
    request: () => Promise.resolve(["attrs", "labels"]),
    requestRaw: () => Promise.reject(new Error("unused")),
  };
  await model.methods.list.execute({ _client: fakeClient }, context as AnyCtx);
  const written = getWrittenResources();
  assertEquals(written.length, 2);
  assertEquals(written[0].specName, "mapfield");
  assertEquals(written[0].name, "mapfield-test-ds-attrs");
  assertEquals(written[1].name, "mapfield-test-ds-labels");
});

Deno.test("create POSTs the map field and writes the result", async () => {
  Deno.env.set("AXIOM_TOKEN", "test");
  const { context, getWrittenResources } = createModelTestContext({
    globalArgs: { apiUrl: "https://api.axiom.co", dataset: "test-ds" },
  });
  const calls: Array<{ method: string; path: string; body?: unknown }> = [];
  const fakeClient = {
    request: (opts: { method: string; path: string; body?: unknown }) => {
      calls.push(opts);
      return Promise.resolve({ name: "attrs" });
    },
    requestRaw: () => Promise.reject(new Error("unused")),
  };
  await model.methods.create.execute(
    { name: "attrs", _client: fakeClient },
    context as AnyCtx,
  );
  assertEquals(calls.length, 1);
  assertEquals(calls[0].method, "POST");
  assertEquals(calls[0].path, "/v2/datasets/test-ds/mapfields");
  assertEquals(calls[0].body, { name: "attrs" });
  const written = getWrittenResources();
  assertEquals(written.length, 1);
  assertEquals(written[0].name, "mapfield-test-ds-attrs");
});

Deno.test("update-all PUTs full list and fans out one resource per result", async () => {
  Deno.env.set("AXIOM_TOKEN", "test");
  const { context, getWrittenResources } = createModelTestContext({
    globalArgs: { apiUrl: "https://api.axiom.co", dataset: "test-ds" },
  });
  const calls: Array<{ method: string; path: string; body?: unknown }> = [];
  const fakeClient = {
    request: (opts: { method: string; path: string; body?: unknown }) => {
      calls.push(opts);
      return Promise.resolve(["attrs", "labels", "tags"]);
    },
    requestRaw: () => Promise.reject(new Error("unused")),
  };
  await model.methods["update-all"].execute(
    { names: ["attrs", "labels", "tags"], _client: fakeClient },
    context as AnyCtx,
  );
  assertEquals(calls[0].method, "PUT");
  assertEquals(calls[0].path, "/v2/datasets/test-ds/mapfields");
  assertEquals(calls[0].body, ["attrs", "labels", "tags"]);
  const written = getWrittenResources();
  assertEquals(written.length, 3);
  assertEquals(written[2].name, "mapfield-test-ds-tags");
});

Deno.test("delete sends DELETE and writes no resource", async () => {
  Deno.env.set("AXIOM_TOKEN", "test");
  const { context, getWrittenResources } = createModelTestContext({
    globalArgs: { apiUrl: "https://api.axiom.co", dataset: "test-ds" },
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
    { name: "attrs", _client: fakeClient },
    context as AnyCtx,
  );
  assertEquals(calls.length, 1);
  assertEquals(calls[0].method, "DELETE");
  assertEquals(calls[0].path, "/v2/datasets/test-ds/mapfields/attrs");
  assertEquals(getWrittenResources().length, 0);
});
