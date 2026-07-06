/**
 * Unit tests for `@john/axiom-notifier`. Each method is exercised via
 * `createModelTestContext` with an injected fake AxiomClient so no real HTTP
 * traffic is required.
 *
 * @module
 */

import { assertEquals } from "jsr:@std/assert@1";
import { createModelTestContext } from "jsr:@systeminit/swamp-testing@0.20260525.18";
import { model } from "./axiom-notifier.ts";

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

const NOTIFIER_FIXTURE = {
  id: "notify_slack_prod",
  name: "Prod Slack",
  properties: { slack: { url: "https://hooks.slack.com/xyz" } },
};

Deno.test("axiom-notifier: list writes one resource per notifier", async () => {
  const { client, captured } = fakeClient(() => [NOTIFIER_FIXTURE]);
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
  assertEquals(resources[0].specName, "notifier");
  assertEquals(resources[0].name, "notifier-notify-slack-prod");
  assertEquals(captured[0].method, "GET");
  assertEquals(captured[0].path, "/v2/notifiers");
});

Deno.test("axiom-notifier: get fetches and writes one notifier", async () => {
  const { client, captured } = fakeClient(() => NOTIFIER_FIXTURE);
  const { context, getWrittenResources } = createModelTestContext({
    globalArgs: { apiUrl: "https://api.axiom.co" },
    methodName: "get",
  });

  await model.methods.get.execute(
    { id: "notify_slack_prod", _client: client },
    context as AnyCtx,
  );

  const resources = getWrittenResources();
  assertEquals(resources.length, 1);
  assertEquals(resources[0].name, "notifier-notify-slack-prod");
  assertEquals(captured[0].method, "GET");
  assertEquals(captured[0].path, "/v2/notifiers/notify_slack_prod");
});

Deno.test("axiom-notifier: create POSTs nested properties body", async () => {
  const { client, captured } = fakeClient(() => NOTIFIER_FIXTURE);
  const { context, getWrittenResources } = createModelTestContext({
    globalArgs: { apiUrl: "https://api.axiom.co" },
    methodName: "create",
  });

  await model.methods.create.execute(
    {
      name: "Prod Slack",
      type: "slack",
      config: { url: "https://hooks.slack.com/xyz" },
      _client: client,
    },
    context as AnyCtx,
  );

  assertEquals(captured[0].method, "POST");
  assertEquals(captured[0].path, "/v2/notifiers");
  const body = captured[0].body as Record<string, unknown>;
  assertEquals(body.name, "Prod Slack");
  const props = body.properties as Record<string, unknown>;
  assertEquals(props.slack, { url: "https://hooks.slack.com/xyz" });
  assertEquals(getWrittenResources().length, 1);
});

Deno.test("axiom-notifier: update PUTs nested properties body", async () => {
  const { client, captured } = fakeClient(() => NOTIFIER_FIXTURE);
  const { context, getWrittenResources } = createModelTestContext({
    globalArgs: { apiUrl: "https://api.axiom.co" },
    methodName: "update",
  });

  await model.methods.update.execute(
    {
      id: "notify_slack_prod",
      name: "Prod Slack",
      type: "slack",
      config: { url: "https://hooks.slack.com/new" },
      _client: client,
    },
    context as AnyCtx,
  );

  assertEquals(captured[0].method, "PUT");
  assertEquals(captured[0].path, "/v2/notifiers/notify_slack_prod");
  const body = captured[0].body as Record<string, unknown>;
  const props = body.properties as Record<string, unknown>;
  assertEquals(props.slack, { url: "https://hooks.slack.com/new" });
  assertEquals(getWrittenResources().length, 1);
});

Deno.test("axiom-notifier: delete calls DELETE and writes no resources", async () => {
  const { client, captured } = fakeClient(() => undefined);
  const { context, getWrittenResources } = createModelTestContext({
    globalArgs: { apiUrl: "https://api.axiom.co" },
    methodName: "delete",
  });

  await model.methods.delete.execute(
    { id: "notify_slack_prod", _client: client },
    context as AnyCtx,
  );

  assertEquals(captured[0].method, "DELETE");
  assertEquals(captured[0].path, "/v2/notifiers/notify_slack_prod");
  assertEquals(getWrittenResources().length, 0);
});
