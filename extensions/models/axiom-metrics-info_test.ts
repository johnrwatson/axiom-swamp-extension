/**
 * Happy-path unit tests for `@john/axiom-metrics-info`. Every method is
 * exercised with a fake `AxiomClient` injected via the `_client` argument so
 * tests stay offline and deterministic.
 *
 * @module
 */

import { assertEquals } from "jsr:@std/assert@1";
import { createModelTestContext } from "jsr:@systeminit/swamp-testing@0.20260525.18";
import { model } from "./axiom-metrics-info.ts";
import type { AxiomClient, RequestOptions } from "./_lib/client.ts";

// deno-lint-ignore no-explicit-any
type AnyCtx = any;

/** A single recorded request from the fake client. */
interface RecordedRequest {
  method: string;
  path: string;
  body?: unknown;
}

/** Build a fake `AxiomClient` that records requests and replies with `response`. */
function fakeClient(response: unknown): {
  client: AxiomClient;
  requests: RecordedRequest[];
} {
  const requests: RecordedRequest[] = [];
  const client: AxiomClient = {
    request<T>(opts: RequestOptions): Promise<T> {
      requests.push({ method: opts.method, path: opts.path, body: opts.body });
      return Promise.resolve(response as T);
    },
    requestRaw(_opts: RequestOptions): Promise<Response> {
      return Promise.resolve(new Response(null));
    },
  };
  return { client, requests };
}

const DATASET = "mydataset";
const GLOBAL_ARGS = { apiUrl: "https://api.axiom.co" };

Deno.test("list-metrics writes one metric resource per entry", async () => {
  const { client, requests } = fakeClient({
    cpu_usage: { type: "Gauge", temporality: "Cumulative", unit: "percent" },
    request_count: { type: "Counter", temporality: "Delta", unit: "1" },
    latency_ms: { type: "Histogram", temporality: "Cumulative", unit: "ms" },
  });
  const { context, getWrittenResources } = createModelTestContext({
    globalArgs: GLOBAL_ARGS,
    methodName: "list-metrics",
  });

  await model.methods["list-metrics"].execute(
    { dataset: DATASET, _client: client, lookback: "1h" },
    context as AnyCtx,
  );

  const resources = getWrittenResources();
  assertEquals(resources.length, 3);
  assertEquals(resources[0].specName, "metric");
  assertEquals(resources[0].data.name, "cpu_usage");
  assertEquals(resources[0].data.dataset, DATASET);
  assertEquals(resources[0].data.type, "Gauge");
  assertEquals(resources[0].name, "metric-mydataset-cpu-usage");
  assertEquals(requests.length, 1);
  assertEquals(requests[0].method, "GET");
  assertEquals(
    requests[0].path.startsWith(
      `/v1/query/metrics/info/datasets/${DATASET}/metrics?`,
    ),
    true,
  );
});

Deno.test("find-metrics writes one metric resource per hit", async () => {
  const { client, requests } = fakeClient(["http_requests", "http_errors"]);
  const { context, getWrittenResources } = createModelTestContext({
    globalArgs: GLOBAL_ARGS,
    methodName: "find-metrics",
  });

  await model.methods["find-metrics"].execute(
    {
      dataset: DATASET,
      value: "production",
      _client: client,
      lookback: "24h",
    },
    context as AnyCtx,
  );

  const resources = getWrittenResources();
  assertEquals(resources.length, 2);
  assertEquals(resources[0].specName, "metric");
  assertEquals(resources[0].data.name, "http_requests");
  assertEquals(resources[1].name, "metric-mydataset-http-errors");
  assertEquals(requests.length, 1);
  assertEquals(requests[0].method, "POST");
  assertEquals((requests[0].body as { value: string }).value, "production");
});

Deno.test("list-metric-tags writes one tag resource per entry", async () => {
  const { client, requests } = fakeClient(["region", "host", "service"]);
  const { context, getWrittenResources } = createModelTestContext({
    globalArgs: GLOBAL_ARGS,
    methodName: "list-metric-tags",
  });

  await model.methods["list-metric-tags"].execute(
    {
      dataset: DATASET,
      metric: "cpu_usage",
      _client: client,
      lookback: "1h",
    },
    context as AnyCtx,
  );

  const resources = getWrittenResources();
  assertEquals(resources.length, 3);
  assertEquals(resources[0].specName, "tag");
  assertEquals(resources[0].data.name, "region");
  assertEquals(resources[0].data.metric, "cpu_usage");
  assertEquals(resources[0].name, "tag-mydataset-cpu-usage-region");
  assertEquals(requests[0].method, "GET");
  assertEquals(
    requests[0].path.startsWith(
      `/v1/query/metrics/info/datasets/${DATASET}/metrics/cpu_usage/tags?`,
    ),
    true,
  );
});

Deno.test("list-metric-tag-values writes one tagValue resource per entry", async () => {
  const { client, requests } = fakeClient(["us-east-1", "us-west-2", "eu-west-1"]);
  const { context, getWrittenResources } = createModelTestContext({
    globalArgs: GLOBAL_ARGS,
    methodName: "list-metric-tag-values",
  });

  await model.methods["list-metric-tag-values"].execute(
    {
      dataset: DATASET,
      metric: "cpu_usage",
      tag: "region",
      _client: client,
      lookback: "1h",
    },
    context as AnyCtx,
  );

  const resources = getWrittenResources();
  assertEquals(resources.length, 3);
  assertEquals(resources[0].specName, "tagValue");
  assertEquals(resources[0].data.value, "us-east-1");
  assertEquals(resources[0].data.tag, "region");
  assertEquals(resources[0].data.metric, "cpu_usage");
  assertEquals(
    resources[0].name,
    "tagvalue-mydataset-cpu-usage-region-us-east-1",
  );
  assertEquals(
    requests[0].path.startsWith(
      `/v1/query/metrics/info/datasets/${DATASET}/metrics/cpu_usage/tags/region/values?`,
    ),
    true,
  );
});

Deno.test("list-dataset-tags writes one tag resource per entry with metric=null", async () => {
  const { client, requests } = fakeClient(["env", "team"]);
  const { context, getWrittenResources } = createModelTestContext({
    globalArgs: GLOBAL_ARGS,
    methodName: "list-dataset-tags",
  });

  await model.methods["list-dataset-tags"].execute(
    { dataset: DATASET, _client: client, lookback: "1h" },
    context as AnyCtx,
  );

  const resources = getWrittenResources();
  assertEquals(resources.length, 2);
  assertEquals(resources[0].specName, "tag");
  assertEquals(resources[0].data.name, "env");
  assertEquals(resources[0].data.metric, null);
  assertEquals(resources[0].name, "tag-mydataset-env");
  assertEquals(
    requests[0].path.startsWith(
      `/v1/query/metrics/info/datasets/${DATASET}/tags?`,
    ),
    true,
  );
});

Deno.test("list-dataset-tag-values writes one tagValue resource per entry with metric=null", async () => {
  const { client, requests } = fakeClient(["prod", "staging", "dev"]);
  const { context, getWrittenResources } = createModelTestContext({
    globalArgs: GLOBAL_ARGS,
    methodName: "list-dataset-tag-values",
  });

  await model.methods["list-dataset-tag-values"].execute(
    {
      dataset: DATASET,
      tag: "env",
      _client: client,
      lookback: "1h",
    },
    context as AnyCtx,
  );

  const resources = getWrittenResources();
  assertEquals(resources.length, 3);
  assertEquals(resources[0].specName, "tagValue");
  assertEquals(resources[0].data.value, "prod");
  assertEquals(resources[0].data.tag, "env");
  assertEquals(resources[0].data.metric, null);
  assertEquals(resources[0].name, "tagvalue-mydataset-env-prod");
  assertEquals(
    requests[0].path.startsWith(
      `/v1/query/metrics/info/datasets/${DATASET}/tags/env/values?`,
    ),
    true,
  );
});
