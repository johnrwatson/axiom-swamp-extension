/**
 * `@john/axiom-metrics-info` — discover the metrics and tags available in an
 * Axiom metrics dataset. Wraps the `/v1/query/metrics/info/*` introspection
 * endpoints, complementing the MPL query method on `@john/axiom-query`.
 *
 * Every `list-*` method is a factory: one Axiom item (metric, tag, value)
 * becomes one swamp resource, so downstream workflows can chain off each
 * individual record via CEL expressions.
 *
 * @module
 */

import { z } from "npm:zod@4";
import type { ModelDefinition } from "jsr:@systeminit/swamp-testing@0.20260525.18";
import { type AxiomClient } from "./_lib/client.ts";
import {
  axiomTokenCheck,
  clientFor,
  resolveDataset,
  resolveTimeRange,
  slug,
} from "./_lib/util.ts";

const GlobalArgsSchema = z.object({
  apiUrl: z.string().url().default("https://api.axiom.co").describe(
    "Axiom API base URL. Override for self-hosted or staging endpoints.",
  ),
  dataset: z.string().min(1).optional().describe(
    "Default dataset for every introspection method. Falls back to AXIOM_DATASET env var.",
  ),
  orgId: z.string().min(1).optional(),
});

/** Zod schema for an Axiom metric descriptor. */
const MetricSchema = z.object({
  name: z.string().describe("Metric name as emitted by the dataset."),
  dataset: z.string().describe("Dataset the metric was discovered in."),
  type: z.string().nullable().optional().describe(
    'Metric type (e.g. "Counter", "Gauge", "Histogram", "Mixed").',
  ),
  temporality: z.string().nullable().optional().describe(
    'Aggregation temporality reported by Axiom (e.g. "Cumulative", "Delta", "Mixed").',
  ),
  unit: z.string().nullable().optional().describe(
    "Unit of measurement. Null/empty when not declared upstream.",
  ),
  startTime: z.string().describe("Lower bound of the discovery window."),
  endTime: z.string().describe("Upper bound of the discovery window."),
  fetchedAt: z.string().describe(
    "Wall-clock timestamp the record was written.",
  ),
}).passthrough();

/** Zod schema for a tag belonging to either a metric or a whole dataset. */
const TagSchema = z.object({
  name: z.string().describe("Tag name."),
  dataset: z.string().describe("Dataset the tag was discovered in."),
  metric: z.string().nullable().optional().describe(
    "Owning metric name when this tag was scoped to a single metric, otherwise null.",
  ),
  startTime: z.string().describe("Lower bound of the discovery window."),
  endTime: z.string().describe("Upper bound of the discovery window."),
  fetchedAt: z.string().describe(
    "Wall-clock timestamp the record was written.",
  ),
}).passthrough();

/** Zod schema for one observed value of a tag. */
const TagValueSchema = z.object({
  value: z.string().describe("The tag value as returned by Axiom."),
  dataset: z.string().describe("Dataset the value was discovered in."),
  tag: z.string().describe("Tag the value belongs to."),
  metric: z.string().nullable().optional().describe(
    "Owning metric name when the lookup was metric-scoped, otherwise null.",
  ),
  startTime: z.string().describe("Lower bound of the discovery window."),
  endTime: z.string().describe("Upper bound of the discovery window."),
  fetchedAt: z.string().describe(
    "Wall-clock timestamp the record was written.",
  ),
}).passthrough();

/**
 * Shared time-window arguments. All endpoints in this model require
 * `start` and `end` query parameters; we resolve them via `resolveTimeRange`
 * so callers can pass `startTime`/`endTime` or `lookback` interchangeably,
 * matching the convention used by `@john/axiom-query`.
 */
const TimeWindowFields = {
  startTime: z.string().optional().describe(
    "RFC3339 lower bound. Falls back to `now - lookback` when omitted.",
  ),
  endTime: z.string().optional().describe(
    "RFC3339 upper bound. Defaults to `now` when omitted.",
  ),
  lookback: z.string().optional().describe(
    'Compact duration window ("30s", "5m", "24h", "7d") used to derive startTime. Ignored when startTime is set.',
  ),
};

const ListMetricsArgsSchema = z.object({
  dataset: z.string().min(1).optional(),
  ...TimeWindowFields,
  _client: z.unknown().optional(),
});

const FindMetricsArgsSchema = z.object({
  dataset: z.string().min(1).optional(),
  value: z.string().min(1).describe(
    "The tag value to search for. Returns metric names that have at least one series tagged with this value.",
  ),
  ...TimeWindowFields,
  _client: z.unknown().optional(),
});

const ListMetricTagsArgsSchema = z.object({
  dataset: z.string().min(1).optional(),
  metric: z.string().min(1).describe("Metric name to list tags for."),
  ...TimeWindowFields,
  _client: z.unknown().optional(),
});

const ListMetricTagValuesArgsSchema = z.object({
  dataset: z.string().min(1).optional(),
  metric: z.string().min(1).describe("Metric name the tag belongs to."),
  tag: z.string().min(1).describe("Tag name to enumerate values for."),
  ...TimeWindowFields,
  _client: z.unknown().optional(),
});

const ListDatasetTagsArgsSchema = z.object({
  dataset: z.string().min(1).optional(),
  ...TimeWindowFields,
  _client: z.unknown().optional(),
});

const ListDatasetTagValuesArgsSchema = z.object({
  dataset: z.string().min(1).optional(),
  tag: z.string().min(1).describe("Tag name to enumerate values for."),
  ...TimeWindowFields,
  _client: z.unknown().optional(),
});

/** Raw shape of one entry in the `/metrics` response (map of name → descriptor). */
interface RawMetricDescriptor {
  type?: string;
  temporality?: string;
  unit?: string;
  [k: string]: unknown;
}

/** Build a `?start=...&end=...` query string. */
function timeRangeQuery(startTime: string, endTime: string): string {
  const params = new URLSearchParams({ start: startTime, end: endTime });
  return `?${params.toString()}`;
}

/** Helper: GET an introspection endpoint scoped by dataset and time window. */
async function getInfo<T>(
  client: AxiomClient,
  path: string,
  startTime: string,
  endTime: string,
): Promise<T> {
  return await client.request<T>({
    method: "GET",
    path: `${path}${timeRangeQuery(startTime, endTime)}`,
  });
}

/**
 * The `@john/axiom-metrics-info` swamp model. Pure introspection — every method
 * is read-only and writes one resource per Axiom item discovered.
 */
export const model = {
  type: "@john/axiom-metrics-info",
  version: "2026.05.26.1",
  globalArguments: GlobalArgsSchema,
  resources: {
    metric: {
      description:
        "A metric descriptor discovered in an Axiom metrics dataset.",
      schema: MetricSchema,
      lifetime: "7d",
      garbageCollection: 20,
    },
    tag: {
      description: "A tag attached to a metric or to the dataset as a whole.",
      schema: TagSchema,
      lifetime: "7d",
      garbageCollection: 20,
    },
    tagValue: {
      description:
        "A single observed value of a metric- or dataset-scoped tag.",
      schema: TagValueSchema,
      lifetime: "7d",
      garbageCollection: 20,
    },
  },
  methods: {
    "list-metrics": {
      description:
        "List every metric in a dataset over a time window — one `metric` resource per entry (factory).",
      arguments: ListMetricsArgsSchema,
      execute: async (rawArgs, context) => {
        const args = ListMetricsArgsSchema.parse(rawArgs);
        const dataset = resolveDataset(
          args.dataset,
          context.globalArgs.dataset,
        );
        const client = clientFor(context.globalArgs, args._client);
        const { startTime, endTime } = resolveTimeRange(args);
        context.logger.info(
          "Listing metrics in {dataset} ({start} → {end})",
          { dataset, start: startTime, end: endTime },
        );
        const raw = await getInfo<Record<string, RawMetricDescriptor>>(
          client,
          `/v1/query/metrics/info/datasets/${
            encodeURIComponent(dataset)
          }/metrics`,
          startTime,
          endTime,
        );
        const fetchedAt = new Date().toISOString();
        const handles = [];
        for (const [name, descriptor] of Object.entries(raw ?? {})) {
          const handle = await context.writeResource(
            "metric",
            `metric-${slug(dataset)}-${slug(name)}`,
            {
              name,
              dataset,
              type: descriptor.type ?? null,
              temporality: descriptor.temporality ?? null,
              unit: descriptor.unit ?? null,
              startTime,
              endTime,
              fetchedAt,
            },
          );
          handles.push(handle);
        }
        context.logger.info(
          "Discovered {count} metrics in {dataset}",
          { count: handles.length, dataset },
        );
        return { dataHandles: handles };
      },
    },
    "find-metrics": {
      description:
        "Find metrics whose tag values match `value` — one `metric` resource per hit (factory). Returns metric names only; type/temporality/unit are populated as null.",
      arguments: FindMetricsArgsSchema,
      execute: async (rawArgs, context) => {
        const args = FindMetricsArgsSchema.parse(rawArgs);
        const dataset = resolveDataset(
          args.dataset,
          context.globalArgs.dataset,
        );
        const client = clientFor(context.globalArgs, args._client);
        const { startTime, endTime } = resolveTimeRange(args);
        context.logger.info(
          "Finding metrics in {dataset} matching value={value}",
          { dataset, value: args.value },
        );
        const raw = await client.request<string[]>({
          method: "POST",
          path: `/v1/query/metrics/info/datasets/${
            encodeURIComponent(dataset)
          }/metrics${timeRangeQuery(startTime, endTime)}`,
          body: { value: args.value },
        });
        const fetchedAt = new Date().toISOString();
        const handles = [];
        for (const name of raw ?? []) {
          const handle = await context.writeResource(
            "metric",
            `metric-${slug(dataset)}-${slug(name)}`,
            {
              name,
              dataset,
              type: null,
              temporality: null,
              unit: null,
              startTime,
              endTime,
              fetchedAt,
            },
          );
          handles.push(handle);
        }
        context.logger.info(
          "Matched {count} metrics in {dataset}",
          { count: handles.length, dataset },
        );
        return { dataHandles: handles };
      },
    },
    "list-metric-tags": {
      description:
        "List every tag attached to a single metric — one `tag` resource per name (factory).",
      arguments: ListMetricTagsArgsSchema,
      execute: async (rawArgs, context) => {
        const args = ListMetricTagsArgsSchema.parse(rawArgs);
        const dataset = resolveDataset(
          args.dataset,
          context.globalArgs.dataset,
        );
        const client = clientFor(context.globalArgs, args._client);
        const { startTime, endTime } = resolveTimeRange(args);
        context.logger.info(
          "Listing tags for metric {metric} in {dataset}",
          { metric: args.metric, dataset },
        );
        const raw = await getInfo<string[]>(
          client,
          `/v1/query/metrics/info/datasets/${
            encodeURIComponent(dataset)
          }/metrics/${encodeURIComponent(args.metric)}/tags`,
          startTime,
          endTime,
        );
        const fetchedAt = new Date().toISOString();
        const handles = [];
        for (const name of raw ?? []) {
          const handle = await context.writeResource(
            "tag",
            `tag-${slug(dataset)}-${slug(args.metric)}-${slug(name)}`,
            {
              name,
              dataset,
              metric: args.metric,
              startTime,
              endTime,
              fetchedAt,
            },
          );
          handles.push(handle);
        }
        context.logger.info(
          "Discovered {count} tags for metric {metric}",
          { count: handles.length, metric: args.metric },
        );
        return { dataHandles: handles };
      },
    },
    "list-metric-tag-values": {
      description:
        "List every value observed for a `(metric, tag)` pair — one `tagValue` resource per value (factory).",
      arguments: ListMetricTagValuesArgsSchema,
      execute: async (rawArgs, context) => {
        const args = ListMetricTagValuesArgsSchema.parse(rawArgs);
        const dataset = resolveDataset(
          args.dataset,
          context.globalArgs.dataset,
        );
        const client = clientFor(context.globalArgs, args._client);
        const { startTime, endTime } = resolveTimeRange(args);
        context.logger.info(
          "Listing values for tag {tag} on metric {metric} in {dataset}",
          { tag: args.tag, metric: args.metric, dataset },
        );
        const raw = await getInfo<string[]>(
          client,
          `/v1/query/metrics/info/datasets/${
            encodeURIComponent(dataset)
          }/metrics/${encodeURIComponent(args.metric)}/tags/${
            encodeURIComponent(args.tag)
          }/values`,
          startTime,
          endTime,
        );
        const fetchedAt = new Date().toISOString();
        const handles = [];
        for (const value of raw ?? []) {
          const handle = await context.writeResource(
            "tagValue",
            `tagvalue-${slug(dataset)}-${slug(args.metric)}-${slug(args.tag)}-${
              slug(value)
            }`,
            {
              value,
              dataset,
              tag: args.tag,
              metric: args.metric,
              startTime,
              endTime,
              fetchedAt,
            },
          );
          handles.push(handle);
        }
        context.logger.info(
          "Discovered {count} values for {metric}.{tag}",
          { count: handles.length, metric: args.metric, tag: args.tag },
        );
        return { dataHandles: handles };
      },
    },
    "list-dataset-tags": {
      description:
        "List every tag attached anywhere in the dataset — one `tag` resource per name (factory).",
      arguments: ListDatasetTagsArgsSchema,
      execute: async (rawArgs, context) => {
        const args = ListDatasetTagsArgsSchema.parse(rawArgs);
        const dataset = resolveDataset(
          args.dataset,
          context.globalArgs.dataset,
        );
        const client = clientFor(context.globalArgs, args._client);
        const { startTime, endTime } = resolveTimeRange(args);
        context.logger.info(
          "Listing dataset-wide tags in {dataset}",
          { dataset },
        );
        const raw = await getInfo<string[]>(
          client,
          `/v1/query/metrics/info/datasets/${encodeURIComponent(dataset)}/tags`,
          startTime,
          endTime,
        );
        const fetchedAt = new Date().toISOString();
        const handles = [];
        for (const name of raw ?? []) {
          const handle = await context.writeResource(
            "tag",
            `tag-${slug(dataset)}-${slug(name)}`,
            {
              name,
              dataset,
              metric: null,
              startTime,
              endTime,
              fetchedAt,
            },
          );
          handles.push(handle);
        }
        context.logger.info(
          "Discovered {count} dataset-wide tags in {dataset}",
          { count: handles.length, dataset },
        );
        return { dataHandles: handles };
      },
    },
    "list-dataset-tag-values": {
      description:
        "List every observed value for a dataset-wide tag — one `tagValue` resource per value (factory).",
      arguments: ListDatasetTagValuesArgsSchema,
      execute: async (rawArgs, context) => {
        const args = ListDatasetTagValuesArgsSchema.parse(rawArgs);
        const dataset = resolveDataset(
          args.dataset,
          context.globalArgs.dataset,
        );
        const client = clientFor(context.globalArgs, args._client);
        const { startTime, endTime } = resolveTimeRange(args);
        context.logger.info(
          "Listing values for dataset tag {tag} in {dataset}",
          { tag: args.tag, dataset },
        );
        const raw = await getInfo<string[]>(
          client,
          `/v1/query/metrics/info/datasets/${
            encodeURIComponent(dataset)
          }/tags/${encodeURIComponent(args.tag)}/values`,
          startTime,
          endTime,
        );
        const fetchedAt = new Date().toISOString();
        const handles = [];
        for (const value of raw ?? []) {
          const handle = await context.writeResource(
            "tagValue",
            `tagvalue-${slug(dataset)}-${slug(args.tag)}-${slug(value)}`,
            {
              value,
              dataset,
              tag: args.tag,
              metric: null,
              startTime,
              endTime,
              fetchedAt,
            },
          );
          handles.push(handle);
        }
        context.logger.info(
          "Discovered {count} values for dataset tag {tag}",
          { count: handles.length, tag: args.tag },
        );
        return { dataHandles: handles };
      },
    },
  },
  checks: {
    "axiom-token-set": axiomTokenCheck(),
  },
} satisfies ModelDefinition<typeof GlobalArgsSchema>;
