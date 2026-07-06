/**
 * Happy-path unit tests for the `@john/axiom-rbac-role` model — one test per
 * method, exercising the request/response wiring with a stubbed AxiomClient
 * injected via `_client`.
 *
 * @module
 */

import { assertEquals } from "jsr:@std/assert@1";
import { createModelTestContext } from "jsr:@systeminit/swamp-testing@0.20260525.18";
import { model } from "./axiom-rbac-role.ts";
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

const baseRole = {
  id: "role-1",
  name: "Reader",
  description: "Read-only",
  members: [],
};

Deno.test("axiom-rbac-role list writes one resource per role", async () => {
  const { client, calls } = makeClient([
    baseRole,
    { ...baseRole, id: "role-2", name: "Writer" },
  ]);
  const { context, getWrittenResources } = createModelTestContext({
    globalArgs: { apiUrl: "https://api.axiom.co" },
  });
  await model.methods.list.execute({ _client: client }, context as AnyCtx);
  assertEquals(calls[0].path, "/v2/rbac/roles");
  assertEquals(getWrittenResources().length, 2);
});

Deno.test("axiom-rbac-role create POSTs the body", async () => {
  const { client, calls } = makeClient({ ...baseRole, id: "role-new", name: "Fresh" });
  const { context, getWrittenResources } = createModelTestContext({
    globalArgs: { apiUrl: "https://api.axiom.co" },
  });
  await model.methods.create.execute(
    {
      name: "Fresh",
      description: "test",
      members: ["u-1"],
      orgCapabilities: { datasets: ["read"] },
      _client: client,
    },
    context as AnyCtx,
  );
  assertEquals(calls[0].method, "POST");
  assertEquals(calls[0].path, "/v2/rbac/roles");
  assertEquals((calls[0].body as { name: string }).name, "Fresh");
  assertEquals(getWrittenResources()[0].name, "role-role-new");
});

Deno.test("axiom-rbac-role get fetches one role by id", async () => {
  const { client, calls } = makeClient({ ...baseRole, id: "role-9" });
  const { context, getWrittenResources } = createModelTestContext({
    globalArgs: { apiUrl: "https://api.axiom.co" },
  });
  await model.methods.get.execute(
    { id: "role-9", _client: client },
    context as AnyCtx,
  );
  assertEquals(calls[0].path, "/v2/rbac/roles/role-9");
  assertEquals(getWrittenResources()[0].name, "role-role-9");
});

Deno.test("axiom-rbac-role update PUTs the body", async () => {
  const { client, calls } = makeClient({ ...baseRole, id: "role-5", name: "Renamed" });
  const { context, getWrittenResources } = createModelTestContext({
    globalArgs: { apiUrl: "https://api.axiom.co" },
  });
  await model.methods.update.execute(
    { id: "role-5", name: "Renamed", _client: client },
    context as AnyCtx,
  );
  assertEquals(calls[0].method, "PUT");
  assertEquals(calls[0].path, "/v2/rbac/roles/role-5");
  assertEquals((calls[0].body as { name: string }).name, "Renamed");
  assertEquals(getWrittenResources()[0].name, "role-role-5");
});

Deno.test("axiom-rbac-role delete issues DELETE", async () => {
  const { client, calls } = makeClient(undefined);
  const { context, getWrittenResources } = createModelTestContext({
    globalArgs: { apiUrl: "https://api.axiom.co" },
  });
  await model.methods.delete.execute(
    { id: "role-gone", _client: client },
    context as AnyCtx,
  );
  assertEquals(calls[0].method, "DELETE");
  assertEquals(calls[0].path, "/v2/rbac/roles/role-gone");
  assertEquals(getWrittenResources().length, 0);
});
