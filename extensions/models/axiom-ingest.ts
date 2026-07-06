/**
 * `@john/axiom-ingest` — push events into an Axiom dataset via the v1 ingest
 * endpoint (`POST /v1/datasets/{dataset_name}/ingest`). The Axiom API selects
 * the payload format from the `Content-Type` header, so this model exposes one
 * method per supported encoding: JSON arrays of objects (the ergonomic
 * default), raw NDJSON strings, and raw CSV strings.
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
  slug,
} from "./_lib/util.ts";

const GlobalArgsSchema = z.object({
  apiUrl: z.string().url().default("https://api.axiom.co").describe(
    "Axiom API base URL. Override for self-hosted or staging endpoints.",
  ),
  dataset: z.string().min(1).optional().describe(
    "Default dataset for ingest methods. Falls back to AXIOM_DATASET env var.",
  ),
  orgId: z.string().min(1).optional(),
});

/**
 * Schema for one ingest-failure record returned by Axiom for malformed events.
 * Axiom reports failures inline rather than rejecting the whole request, so
 * callers can inspect `failures` after a partial success.
 */
const IngestFailureSchema = z.object({
  /** ISO-8601 timestamp Axiom assigned (or parsed) for the rejected event. */
  timestamp: z.string(),
  /** Human-readable reason the event was rejected. */
  error: z.string(),
}).passthrough();

/**
 * Schema for the resource each ingest method writes. Combines the raw Axiom
 * `IngestStatus` response with the originating dataset, an `ingestedAt`
 * timestamp, and the event count we sent — all useful for downstream CEL
 * expressions that reference `data.latest(...)`.
 */
const IngestResultSchema = z.object({
  /** Dataset the events were ingested into. */
  dataset: z.string(),
  /** ISO-8601 timestamp of when the ingest call completed locally. */
  ingestedAt: z.string(),
  /** Number of events the caller submitted (may exceed `ingested + failed` for raw payloads). */
  eventCount: z.number().int().nonnegative(),
  /** Count of events Axiom accepted. */
  ingested: z.number().int().nonnegative(),
  /** Count of events Axiom rejected (see `failures` for details). */
  failed: z.number().int().nonnegative(),
  /** Per-event failure records, when any events were rejected. */
  failures: z.array(IngestFailureSchema).optional(),
  /** Bytes processed by Axiom, post-decompression. */
  processedBytes: z.number().int().nonnegative(),
  /** Number of storage blocks the ingest produced. */
  blocksCreated: z.number().int().nonnegative(),
  /** Length of the write-ahead log after the ingest. */
  walLength: z.number().int().nonnegative(),
}).passthrough();

const IngestEventsArgsSchema = z.object({
  dataset: z.string().min(1).optional().describe(
    "Dataset to ingest into. Falls back to globalArguments.dataset, then AXIOM_DATASET.",
  ),
  events: z.array(z.record(z.string(), z.unknown())).min(1).describe(
    "Array of event objects. Each object becomes one Axiom event; include a `_time` field to control the timestamp.",
  ),
  _client: z.unknown().optional(),
});

const IngestNdjsonArgsSchema = z.object({
  dataset: z.string().min(1).optional().describe(
    "Dataset to ingest into. Falls back to globalArguments.dataset, then AXIOM_DATASET.",
  ),
  ndjson: z.string().min(1).describe(
    "Newline-delimited JSON. One JSON object per line; sent verbatim as `application/x-ndjson`.",
  ),
  _client: z.unknown().optional(),
});

const IngestCsvArgsSchema = z.object({
  dataset: z.string().min(1).optional().describe(
    "Dataset to ingest into. Falls back to globalArguments.dataset, then AXIOM_DATASET.",
  ),
  csv: z.string().min(1).describe(
    "CSV payload. First row is treated as the header unless X-Axiom-CSV-Fields is set. Sent verbatim as `text/csv`.",
  ),
  _client: z.unknown().optional(),
});

/** Raw Axiom `IngestStatus` shape from the v1 spec. */
interface RawIngestStatus {
  /** Number of events Axiom accepted. */
  ingested: number;
  /** Number of events Axiom rejected. */
  failed: number;
  /** Per-event failure records, when any events were rejected. */
  failures?: Array<{ timestamp: string; error: string }>;
  /** Bytes processed by Axiom, post-decompression. */
  processedBytes: number;
  /** Number of storage blocks the ingest produced. */
  blocksCreated: number;
  /** Length of the write-ahead log after the ingest. */
  walLength: number;
}

/** Count newline-delimited records in an NDJSON payload, ignoring blank lines. */
function countNdjsonLines(s: string): number {
  let n = 0;
  for (const line of s.split("\n")) {
    if (line.trim().length > 0) n++;
  }
  return n;
}

/** Count data rows in a CSV payload — total non-empty lines minus the header row. */
function countCsvRows(s: string): number {
  let n = 0;
  for (const line of s.split("\n")) {
    if (line.trim().length > 0) n++;
  }
  return Math.max(0, n - 1);
}

/**
 * Build the resource payload merged from the raw Axiom response and the
 * traceability fields each method records.
 */
function buildIngestResource(
  dataset: string,
  eventCount: number,
  ingestedAt: string,
  raw: RawIngestStatus,
): z.infer<typeof IngestResultSchema> {
  return {
    dataset,
    ingestedAt,
    eventCount,
    ingested: raw.ingested,
    failed: raw.failed,
    failures: raw.failures,
    processedBytes: raw.processedBytes,
    blocksCreated: raw.blocksCreated,
    walLength: raw.walLength,
  };
}

/** POST to the v1 ingest endpoint for `dataset`. */
async function postIngest(
  client: AxiomClient,
  dataset: string,
  body: unknown,
  rawBody: BodyInit | undefined,
  contentType: string,
): Promise<RawIngestStatus> {
  return await client.request<RawIngestStatus>({
    method: "POST",
    path: `/v1/datasets/${encodeURIComponent(dataset)}/ingest`,
    body: rawBody === undefined ? body : undefined,
    rawBody,
    contentType,
  });
}

/**
 * The `@john/axiom-ingest` swamp model. Each ingest method writes a single
 * `ingest` resource named `ingest-<dataset>-<timestamp>` capturing the parsed
 * Axiom response plus dataset/eventCount metadata for downstream CEL
 * expressions.
 */
export const model = {
  type: "@john/axiom-ingest",
  version: "2026.05.26.1",
  globalArguments: GlobalArgsSchema,
  resources: {
    ingest: {
      description: "Result metadata from one Axiom ingest call.",
      schema: IngestResultSchema,
      lifetime: "30d",
      garbageCollection: 20,
    },
  },
  methods: {
    "ingest-events": {
      description:
        "Ingest a JS array of event objects into a dataset as JSON. The ergonomic default for in-process callers.",
      arguments: IngestEventsArgsSchema,
      execute: async (rawArgs, context) => {
        const args = IngestEventsArgsSchema.parse(rawArgs);
        const dataset = resolveDataset(
          args.dataset,
          context.globalArgs.dataset,
        );
        const client = clientFor(context.globalArgs, args._client);
        context.logger.info(
          "Ingesting {count} events into {dataset}",
          { count: args.events.length, dataset },
        );
        const raw = await postIngest(
          client,
          dataset,
          args.events,
          undefined,
          "application/json",
        );
        const ingestedAt = new Date().toISOString();
        const handle = await context.writeResource(
          "ingest",
          `ingest-${slug(dataset)}-${slug(ingestedAt)}`,
          buildIngestResource(dataset, args.events.length, ingestedAt, raw),
        );
        return { dataHandles: [handle] };
      },
    },
    "ingest-ndjson": {
      description:
        "Ingest a pre-serialised NDJSON string verbatim with `Content-Type: application/x-ndjson`.",
      arguments: IngestNdjsonArgsSchema,
      execute: async (rawArgs, context) => {
        const args = IngestNdjsonArgsSchema.parse(rawArgs);
        const dataset = resolveDataset(
          args.dataset,
          context.globalArgs.dataset,
        );
        const client = clientFor(context.globalArgs, args._client);
        const eventCount = countNdjsonLines(args.ndjson);
        context.logger.info(
          "Ingesting {count} NDJSON lines into {dataset}",
          { count: eventCount, dataset },
        );
        const raw = await postIngest(
          client,
          dataset,
          undefined,
          args.ndjson,
          "application/x-ndjson",
        );
        const ingestedAt = new Date().toISOString();
        const handle = await context.writeResource(
          "ingest",
          `ingest-${slug(dataset)}-${slug(ingestedAt)}`,
          buildIngestResource(dataset, eventCount, ingestedAt, raw),
        );
        return { dataHandles: [handle] };
      },
    },
    "ingest-csv": {
      description:
        "Ingest a pre-serialised CSV string verbatim with `Content-Type: text/csv`. First row is the header by default.",
      arguments: IngestCsvArgsSchema,
      execute: async (rawArgs, context) => {
        const args = IngestCsvArgsSchema.parse(rawArgs);
        const dataset = resolveDataset(
          args.dataset,
          context.globalArgs.dataset,
        );
        const client = clientFor(context.globalArgs, args._client);
        const eventCount = countCsvRows(args.csv);
        context.logger.info(
          "Ingesting {count} CSV rows into {dataset}",
          { count: eventCount, dataset },
        );
        const raw = await postIngest(
          client,
          dataset,
          undefined,
          args.csv,
          "text/csv",
        );
        const ingestedAt = new Date().toISOString();
        const handle = await context.writeResource(
          "ingest",
          `ingest-${slug(dataset)}-${slug(ingestedAt)}`,
          buildIngestResource(dataset, eventCount, ingestedAt, raw),
        );
        return { dataHandles: [handle] };
      },
    },
  },
  checks: {
    "axiom-token-set": axiomTokenCheck(),
  },
} satisfies ModelDefinition<typeof GlobalArgsSchema>;
