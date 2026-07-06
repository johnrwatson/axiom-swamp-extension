/**
 * Happy-path unit tests for the `@john/axiom-rbac-group` model — one test per
 * method, exercising the request/response wiring with a stubbed AxiomClient
 * injected via `_client`.
 *
 * @module
 */

import { assertEquals } from "jsr:@std/assert@1";
import { createModelTestContext } from "jsr:@systeminit/swamp-testing@0.20260525.18";
import { model } from "./axiom-rbac-group.ts";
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

const baseGroup = {
  id: "grp-1",
  name: "Engineers",
  description: "Eng team",
  members: ["u-1"],
  roles: ["role-1"],
};

Deno.test("axiom-rbac-group list writes one resource per group", async () => {
  const { client, calls } = makeClient([
    baseGroup,
    { ...baseGroup, id: "grp-2", name: "Ops" },
  ]);
  const { context, getWrittenResources } = createModelTestContext({
    globalArgs: { apiUrl: "https://api.axiom.co" },
  });
  await model.methods.list.execute({ _client: client }, context as AnyCtx);
  assertEquals(calls[0].path, "/v2/rbac/groups");
  assertEquals(getWrittenResources().length, 2);
});

Deno.test("axiom-rbac-group create POSTs the body", async () => {
  const { client, calls } = makeClient({ ...baseGroup, id: "grp-new", name: "Fresh" });
  const { context, getWrittenResources } = createModelTestContext({
    globalArgs: { apiUrl: "https://api.axiom.co" },
  });
  await model.methods.create.execute(
    {
      name: "Fresh",
      description: "test",
      members: ["u-1"],
      roles: ["role-1"],
      _client: client,
    },
    context as AnyCtx,
  );
  assertEquals(calls[0].method, "POST");
  assertEquals(calls[0].path, "/v2/rbac/groups");
  assertEquals((calls[0].body as { name: string }).name, "Fresh");
  assertEquals(getWrittenResources()[0].name, "group-grp-new");
});

Deno.test("axiom-rbac-group get fetches one group by id", async () => {
  const { client, calls } = makeClient({ ...baseGroup, id: "grp-9" });
  const { context, getWrittenResources } = createModelTestContext({
    globalArgs: { apiUrl: "https://api.axiom.co" },
  });
  await model.methods.get.execute(
    { id: "grp-9", _client: client },
    context as AnyCtx,
  );
  assertEquals(calls[0].path, "/v2/rbac/groups/grp-9");
  assertEquals(getWrittenResources()[0].name, "group-grp-9");
});

Deno.test("axiom-rbac-group update PUTs the body", async () => {
  const { client, calls } = makeClient({ ...baseGroup, id: "grp-5", name: "Renamed" });
  const { context, getWrittenResources } = createModelTestContext({
    globalArgs: { apiUrl: "https://api.axiom.co" },
  });
  await model.methods.update.execute(
    { id: "grp-5", name: "Renamed", _client: client },
    context as AnyCtx,
  );
  assertEquals(calls[0].method, "PUT");
  assertEquals(calls[0].path, "/v2/rbac/groups/grp-5");
  assertEquals((calls[0].body as { name: string }).name, "Renamed");
  assertEquals(getWrittenResources()[0].name, "group-grp-5");
});

Deno.test("axiom-rbac-group delete issues DELETE", async () => {
  const { client, calls } = makeClient(undefined);
  const { context, getWrittenResources } = createModelTestContext({
    globalArgs: { apiUrl: "https://api.axiom.co" },
  });
  await model.methods.delete.execute(
    { id: "grp-gone", _client: client },
    context as AnyCtx,
  );
  assertEquals(calls[0].method, "DELETE");
  assertEquals(calls[0].path, "/v2/rbac/groups/grp-gone");
  assertEquals(getWrittenResources().length, 0);
});
