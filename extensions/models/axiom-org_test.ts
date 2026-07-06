/**
 * Happy-path unit tests for the `@john/axiom-org` model — one test per
 * method, exercising the request/response wiring with a stubbed AxiomClient
 * injected via `_client`.
 *
 * @module
 */

import { assertEquals } from "jsr:@std/assert@1";
import { createModelTestContext } from "jsr:@systeminit/swamp-testing@0.20260525.18";
import { model } from "./axiom-org.ts";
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

const baseOrg = {
  id: "org-1",
  name: "Acme",
  plan: "personal",
  planCreated: "2026-01-01T00:00:00Z",
  lastUsageSync: "2026-05-01T00:00:00Z",
  paymentStatus: "na",
  license: {},
  primaryEmail: "owner@acme.io",
};

Deno.test("axiom-org list writes one resource per org", async () => {
  const { client, calls } = makeClient([
    baseOrg,
    { ...baseOrg, id: "org-2", name: "Beta" },
  ]);
  const { context, getWrittenResources } = createModelTestContext({
    globalArgs: { apiUrl: "https://api.axiom.co" },
  });
  await model.methods.list.execute({ _client: client }, context as AnyCtx);
  assertEquals(calls[0].path, "/v2/orgs");
  assertEquals(getWrittenResources().length, 2);
});

Deno.test("axiom-org create POSTs name", async () => {
  const { client, calls } = makeClient({ ...baseOrg, id: "org-new", name: "Fresh" });
  const { context, getWrittenResources } = createModelTestContext({
    globalArgs: { apiUrl: "https://api.axiom.co" },
  });
  await model.methods.create.execute(
    { name: "Fresh", _client: client },
    context as AnyCtx,
  );
  assertEquals(calls[0].method, "POST");
  assertEquals(calls[0].path, "/v2/orgs");
  assertEquals((calls[0].body as { name: string }).name, "Fresh");
  assertEquals(getWrittenResources()[0].name, "org-org-new");
});

Deno.test("axiom-org get fetches one org by id", async () => {
  const { client, calls } = makeClient({ ...baseOrg, id: "org-9" });
  const { context, getWrittenResources } = createModelTestContext({
    globalArgs: { apiUrl: "https://api.axiom.co" },
  });
  await model.methods.get.execute(
    { id: "org-9", _client: client },
    context as AnyCtx,
  );
  assertEquals(calls[0].path, "/v2/orgs/org-9");
  assertEquals(getWrittenResources()[0].name, "org-org-9");
});

Deno.test("axiom-org update PUTs name", async () => {
  const { client, calls } = makeClient({ ...baseOrg, id: "org-5", name: "Renamed" });
  const { context, getWrittenResources } = createModelTestContext({
    globalArgs: { apiUrl: "https://api.axiom.co" },
  });
  await model.methods.update.execute(
    { id: "org-5", name: "Renamed", _client: client },
    context as AnyCtx,
  );
  assertEquals(calls[0].method, "PUT");
  assertEquals(calls[0].path, "/v2/orgs/org-5");
  assertEquals((calls[0].body as { name: string }).name, "Renamed");
  assertEquals(getWrittenResources()[0].name, "org-org-5");
});
