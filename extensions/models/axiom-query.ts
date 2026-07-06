/**
 * `@john/axiom-query` — execute APL, MPL (metrics), and batch queries against
 * Axiom. Wraps `/v1/datasets/_apl`, `/v1/query/_mpl`, and `/v1/query/batch`.
 *
 * Use this model for any read-only data interrogation; it absorbs the
 * convenience `query` and `tail` methods that used to live on `@john/axiom`.
 *
 * @module
 */

import { z } from "npm:zod@4";
import type { ModelDefinition } from "jsr:@systeminit/swamp-testing@0.20260525.18";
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
    "Default dataset for tail. Falls back to AXIOM_DATASET env var.",
  ),
  orgId: z.string().min(1).optional(),
});

const QueryResultSchema = z.object({
  apl: z.string().optional(),
  mpl: z.string().optional(),
  dataset: z.string().nullable().optional(),
  startTime: z.string().nullable().optional(),
  endTime: z.string().nullable().optional(),
  elapsedMs: z.number().nonnegative().optional(),
  rowsMatched: z.number().int().nonnegative(),
  rowsExamined: z.number().int().nonnegative().optional(),
  fields: z.array(z.object({ name: z.string(), type: z.string() })).optional(),
  matches: z.array(
    z.object({
      _time: z.string().nullable().optional(),
      _sysTime: z.string().nullable().optional(),
      data: z.record(z.string(), z.unknown()),
    }).passthrough(),
  ),
  buckets: z.unknown().optional(),
  ranAt: z.string(),
}).passthrough();

const BatchResultSchema = z.object({
  startTime: z.string(),
  endTime: z.string(),
  results: z.array(z.unknown()),
  ranAt: z.string(),
}).passthrough();

const AplArgsSchema = z.object({
  apl: z.string().min(1).describe(
    "APL query. Reference the dataset inside the query, e.g. ['my_dataset'] | where ... | limit 100.",
  ),
  startTime: z.string().optional(),
  endTime: z.string().optional(),
  lookback: z.string().optional().describe(
    'Compact duration window ("30s", "5m", "24h", "7d") used to derive startTime. Ignored if startTime is set.',
  ),
  name: z.string().min(1).optional(),
  cursor: z.string().optional().describe(
    "Pagination cursor returned by a previous APL query.",
  ),
  defaultLimit: z.number().int().positive().optional(),
  _client: z.unknown().optional(),
});

const TailArgsSchema = z.object({
  dataset: z.string().min(1).optional(),
  limit: z.number().int().min(1).max(1000).default(20),
  filter: z.string().optional().describe(
    "Optional APL fragment placed in a `where` clause, e.g. severity == 'error'.",
  ),
  startTime: z.string().optional(),
  endTime: z.string().optional(),
  lookback: z.string().optional(),
  name: z.string().min(1).optional(),
  _client: z.unknown().optional(),
});

const MetricsArgsSchema = z.object({
  mpl: z.string().min(1).describe(
    "MPL (Metrics Pipeline Language) query string.",
  ),
  startTime: z.string().optional(),
  endTime: z.string().optional(),
  lookback: z.string().optional(),
  quickRange: z.string().optional().describe(
    'Shortcut for common ranges (e.g. "last-1h", "last-24h"). Mutually exclusive with explicit start/end/lookback.',
  ),
  name: z.string().min(1).optional(),
  _client: z.unknown().optional(),
});

const BatchArgsSchema = z.object({
  queries: z.array(z.record(z.string(), z.unknown())).min(1).describe(
    "Array of raw legacy-query bodies as documented for /v1/query/batch.",
  ),
  startTime: z.string().optional(),
  endTime: z.string().optional(),
  lookback: z.string().optional(),
  name: z.string().min(1).optional(),
  _client: z.unknown().optional(),
});

interface RawAplResult {
  status?: {
    elapsedTime?: number;
    rowsMatched?: number;
    rowsExamined?: number;
    [k: string]: unknown;
  };
  fields?: Array<{ name: string; type: string }>;
  matches?: Array<{
    _time?: string;
    _sysTime?: string;
    data: Record<string, unknown>;
  }>;
  buckets?: unknown;
  [k: string]: unknown;
}

function normaliseResult(
  raw: RawAplResult,
  source: { apl?: string; mpl?: string; dataset?: string },
  startTime: string,
  endTime: string,
) {
  return {
    apl: source.apl,
    mpl: source.mpl,
    dataset: source.dataset ?? null,
    startTime,
    endTime,
    elapsedMs: raw.status?.elapsedTime,
    rowsMatched: raw.status?.rowsMatched ?? raw.matches?.length ?? 0,
    rowsExamined: raw.status?.rowsExamined,
    fields: raw.fields,
    matches: (raw.matches ?? []).map((m) => ({
      _time: m._time ?? null,
      _sysTime: m._sysTime ?? null,
      data: m.data ?? {},
    })),
    buckets: raw.buckets,
    ranAt: new Date().toISOString(),
  };
}

/** The `@john/axiom-query` swamp model. */
export const model = {
  type: "@john/axiom-query",
  version: "2026.05.26.1",
  globalArguments: GlobalArgsSchema,
  resources: {
    result: {
      description: "Result rows from an APL or MPL query.",
      schema: QueryResultSchema,
      lifetime: "7d",
      garbageCollection: 20,
    },
    batch: {
      description: "Result envelope from a batch query.",
      schema: BatchResultSchema,
      lifetime: "7d",
      garbageCollection: 20,
    },
  },
  methods: {
    apl: {
      description:
        "Run an APL query. Embed the dataset in the query string itself.",
      arguments: AplArgsSchema,
      execute: async (rawArgs, context) => {
        const args = AplArgsSchema.parse(rawArgs);
        const client = clientFor(context.globalArgs, args._client);
        const { startTime, endTime } = resolveTimeRange(args);
        const body: Record<string, unknown> = {
          apl: args.apl,
          startTime,
          endTime,
        };
        if (args.cursor) body.cursor = args.cursor;
        if (args.defaultLimit) body.defaultLimit = args.defaultLimit;
        context.logger.info("APL query ({start} → {end})", {
          start: startTime,
          end: endTime,
        });
        const raw = await client.request<RawAplResult>({
          method: "POST",
          path: "/v1/datasets/_apl?format=legacy",
          body,
        });
        const data = normaliseResult(
          raw,
          { apl: args.apl },
          startTime,
          endTime,
        );
        const handle = await context.writeResource(
          "result",
          `result-${slug(args.name ?? args.apl)}`,
          data,
        );
        context.logger.info(
          "APL returned {rows} rows in {ms}ms",
          { rows: data.rowsMatched, ms: data.elapsedMs ?? 0 },
        );
        return { dataHandles: [handle] };
      },
    },
    tail: {
      description:
        "Fetch the most recent N events from a dataset, optionally filtered by an APL where-clause fragment.",
      arguments: TailArgsSchema,
      execute: async (rawArgs, context) => {
        const args = TailArgsSchema.parse(rawArgs);
        const dataset = resolveDataset(
          args.dataset,
          context.globalArgs.dataset,
        );
        const client = clientFor(context.globalArgs, args._client);
        const where = args.filter ? ` | where ${args.filter}` : "";
        const apl =
          `['${dataset}']${where} | sort by _time desc | limit ${args.limit}`;
        const { startTime, endTime } = resolveTimeRange(args);
        context.logger.info("Tail {dataset} (limit={limit})", {
          dataset,
          limit: args.limit,
        });
        const raw = await client.request<RawAplResult>({
          method: "POST",
          path: "/v1/datasets/_apl?format=legacy",
          body: { apl, startTime, endTime },
        });
        const data = normaliseResult(raw, { apl, dataset }, startTime, endTime);
        const handle = await context.writeResource(
          "result",
          `result-${slug(args.name ?? `tail-${dataset}`)}`,
          data,
        );
        context.logger.info("Tail returned {rows} rows", {
          rows: data.rowsMatched,
        });
        return { dataHandles: [handle] };
      },
    },
    mpl: {
      description:
        "Run an MPL (Metrics Pipeline Language) query. Use for metrics datasets.",
      arguments: MetricsArgsSchema,
      execute: async (rawArgs, context) => {
        const args = MetricsArgsSchema.parse(rawArgs);
        const client = clientFor(context.globalArgs, args._client);
        const body: Record<string, unknown> = { mpl: args.mpl };
        if (args.quickRange) {
          body.quickRange = args.quickRange;
        } else {
          const { startTime, endTime } = resolveTimeRange(args);
          body.startTime = startTime;
          body.endTime = endTime;
        }
        context.logger.info("MPL query");
        const raw = await client.request<RawAplResult>({
          method: "POST",
          path: "/v1/query/_mpl",
          body,
        });
        const now = new Date().toISOString();
        const start = (body.startTime as string | undefined) ?? now;
        const end = (body.endTime as string | undefined) ?? now;
        const data = normaliseResult(raw, { mpl: args.mpl }, start, end);
        const handle = await context.writeResource(
          "result",
          `result-${slug(args.name ?? args.mpl)}`,
          data,
        );
        return { dataHandles: [handle] };
      },
    },
    batch: {
      description: "Run multiple legacy-format queries in a single batch.",
      arguments: BatchArgsSchema,
      execute: async (rawArgs, context) => {
        const args = BatchArgsSchema.parse(rawArgs);
        const client = clientFor(context.globalArgs, args._client);
        const { startTime, endTime } = resolveTimeRange(args);
        context.logger.info(
          "Batch query ({count} queries, {start} → {end})",
          { count: args.queries.length, start: startTime, end: endTime },
        );
        const raw = await client.request<{ results?: unknown[] }>({
          method: "POST",
          path: "/v1/query/batch",
          body: { queries: args.queries, startTime, endTime },
        });
        const data = {
          startTime,
          endTime,
          results: raw.results ?? [],
          ranAt: new Date().toISOString(),
        };
        const handle = await context.writeResource(
          "batch",
          `batch-${slug(args.name ?? `batch-${args.queries.length}`)}`,
          data,
        );
        return { dataHandles: [handle] };
      },
    },
  },
  checks: {
    "axiom-token-set": axiomTokenCheck(),
  },
} satisfies ModelDefinition<typeof GlobalArgsSchema>;
