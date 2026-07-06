/**
 * Smoke tests for `@john/axiom-field`. One happy-path test per method,
 * exercised against an injected fake AxiomClient — no real HTTP traffic.
 *
 * @module
 */

import { assertEquals } from "jsr:@std/assert@1";
import { createModelTestContext } from "jsr:@systeminit/swamp-testing";
import { model } from "./axiom-field.ts";

// deno-lint-ignore no-explicit-any
type AnyCtx = any;

Deno.test("list writes one resource per field", async () => {
  Deno.env.set("AXIOM_TOKEN", "test");
  const { context, getWrittenResources } = createModelTestContext({
    globalArgs: { apiUrl: "https://api.axiom.co", dataset: "test-ds" },
  });
  const fakeClient = {
    request: () =>
      Promise.resolve([
        { name: "_time", type: "datetime" },
        { name: "level", type: "string", description: "log level" },
      ]),
    requestRaw: () => Promise.reject(new Error("unused")),
  };
  await model.methods.list.execute(
    { _client: fakeClient },
    context as AnyCtx,
  );
  const written = getWrittenResources();
  assertEquals(written.length, 2);
  assertEquals(written[0].specName, "field");
  assertEquals(written[0].name, "field-test-ds-time");
  assertEquals(written[1].name, "field-test-ds-level");
});

Deno.test("get writes a single field resource", async () => {
  Deno.env.set("AXIOM_TOKEN", "test");
  const { context, getWrittenResources } = createModelTestContext({
    globalArgs: { apiUrl: "https://api.axiom.co", dataset: "test-ds" },
  });
  const fakeClient = {
    request: () =>
      Promise.resolve({ name: "severity", type: "string", description: "msg severity" }),
    requestRaw: () => Promise.reject(new Error("unused")),
  };
  await model.methods.get.execute(
    { fieldId: "severity", _client: fakeClient },
    context as AnyCtx,
  );
  const written = getWrittenResources();
  assertEquals(written.length, 1);
  assertEquals(written[0].name, "field-test-ds-severity");
});

Deno.test("update PUTs the field and writes the result", async () => {
  Deno.env.set("AXIOM_TOKEN", "test");
  const { context, getWrittenResources } = createModelTestContext({
    globalArgs: { apiUrl: "https://api.axiom.co", dataset: "test-ds" },
  });
  const calls: Array<{ method: string; path: string; body?: unknown }> = [];
  const fakeClient = {
    request: (opts: { method: string; path: string; body?: unknown }) => {
      calls.push(opts);
      return Promise.resolve({
        name: "severity",
        type: "string",
        description: "updated",
        unit: "level",
      });
    },
    requestRaw: () => Promise.reject(new Error("unused")),
  };
  await model.methods.update.execute(
    {
      fieldId: "severity",
      name: "severity",
      type: "string",
      description: "updated",
      unit: "level",
      _client: fakeClient,
    },
    context as AnyCtx,
  );
  assertEquals(calls.length, 1);
  assertEquals(calls[0].method, "PUT");
  assertEquals(
    calls[0].path,
    "/v2/datasets/test-ds/fields/severity",
  );
  const written = getWrittenResources();
  assertEquals(written.length, 1);
  assertEquals(written[0].name, "field-test-ds-severity");
  assertEquals(written[0].data.description, "updated");
});
