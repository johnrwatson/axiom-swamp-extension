/**
 * Happy-path unit tests for the `@john/axiom-user` model — one test per
 * method, exercising the request/response wiring with a stubbed AxiomClient
 * injected via `_client`.
 *
 * @module
 */

import { assertEquals } from "jsr:@std/assert@1";
import { createModelTestContext } from "jsr:@systeminit/swamp-testing@0.20260525.18";
import { model } from "./axiom-user.ts";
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

const baseRole = { id: "role-1", name: "Member" };

Deno.test("axiom-user list writes one resource per user", async () => {
  const { client, calls } = makeClient([
    { id: "u-1", name: "Alice", email: "a@x.io", role: baseRole },
    { id: "u-2", name: "Bob", email: "b@x.io", role: baseRole },
  ]);
  const { context, getWrittenResources } = createModelTestContext({
    globalArgs: { apiUrl: "https://api.axiom.co" },
  });
  await model.methods.list.execute({ _client: client }, context as AnyCtx);
  assertEquals(calls[0].path, "/v2/users");
  assertEquals(getWrittenResources().length, 2);
});

Deno.test("axiom-user create posts name/email/role", async () => {
  const { client, calls } = makeClient({
    id: "u-new",
    name: "Cara",
    email: "c@x.io",
    role: baseRole,
  });
  const { context, getWrittenResources } = createModelTestContext({
    globalArgs: { apiUrl: "https://api.axiom.co" },
  });
  await model.methods.create.execute(
    { name: "Cara", email: "c@x.io", role: "member", _client: client },
    context as AnyCtx,
  );
  assertEquals(calls[0].method, "POST");
  assertEquals(calls[0].path, "/v2/users");
  assertEquals((calls[0].body as { email: string }).email, "c@x.io");
  assertEquals(getWrittenResources()[0].name, "user-u-new");
});

Deno.test("axiom-user get fetches a user by id", async () => {
  const { client, calls } = makeClient({
    id: "u-9",
    name: "Dee",
    email: "d@x.io",
    role: baseRole,
  });
  const { context, getWrittenResources } = createModelTestContext({
    globalArgs: { apiUrl: "https://api.axiom.co" },
  });
  await model.methods.get.execute(
    { id: "u-9", _client: client },
    context as AnyCtx,
  );
  assertEquals(calls[0].path, "/v2/users/u-9");
  assertEquals(getWrittenResources()[0].name, "user-u-9");
});

Deno.test("axiom-user remove-from-org issues DELETE", async () => {
  const { client, calls } = makeClient(undefined);
  const { context, getWrittenResources } = createModelTestContext({
    globalArgs: { apiUrl: "https://api.axiom.co" },
  });
  await model.methods["remove-from-org"].execute(
    { id: "u-gone", _client: client },
    context as AnyCtx,
  );
  assertEquals(calls[0].method, "DELETE");
  assertEquals(calls[0].path, "/v2/users/u-gone");
  assertEquals(getWrittenResources().length, 0);
});

Deno.test("axiom-user update-role PUTs the role", async () => {
  const { client, calls } = makeClient({
    id: "u-3",
    name: "Eve",
    email: "e@x.io",
    role: { id: "role-admin", name: "Admin" },
  });
  const { context, getWrittenResources } = createModelTestContext({
    globalArgs: { apiUrl: "https://api.axiom.co" },
  });
  await model.methods["update-role"].execute(
    { id: "u-3", role: "admin", _client: client },
    context as AnyCtx,
  );
  assertEquals(calls[0].method, "PUT");
  assertEquals(calls[0].path, "/v2/users/u-3/role");
  assertEquals((calls[0].body as { role: string }).role, "admin");
  assertEquals(getWrittenResources()[0].name, "user-u-3");
});

Deno.test("axiom-user whoami writes user-current singleton", async () => {
  const { client, calls } = makeClient({
    id: "me",
    name: "Me",
    email: "me@x.io",
    role: baseRole,
  });
  const { context, getWrittenResources } = createModelTestContext({
    globalArgs: { apiUrl: "https://api.axiom.co" },
  });
  await model.methods.whoami.execute({ _client: client }, context as AnyCtx);
  assertEquals(calls[0].method, "GET");
  assertEquals(calls[0].path, "/v2/user");
  assertEquals(getWrittenResources()[0].name, "user-current");
});

Deno.test("axiom-user update-current PUTs new name", async () => {
  const { client, calls } = makeClient({
    id: "me",
    name: "Renamed",
    email: "me@x.io",
    role: baseRole,
  });
  const { context, getWrittenResources } = createModelTestContext({
    globalArgs: { apiUrl: "https://api.axiom.co" },
  });
  await model.methods["update-current"].execute(
    { name: "Renamed", _client: client },
    context as AnyCtx,
  );
  assertEquals(calls[0].method, "PUT");
  assertEquals(calls[0].path, "/v2/user");
  assertEquals((calls[0].body as { name: string }).name, "Renamed");
  assertEquals(getWrittenResources()[0].name, "user-current");
});
