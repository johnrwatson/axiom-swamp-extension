/**
 * `@john/axiom-monitor` — full CRUD lifecycle for Axiom monitors plus a
 * `history` method that pulls the alert state-change log for a monitor.
 * Wraps the `/v2/monitors/*` endpoints.
 *
 * @module
 */

import { z } from "npm:zod@4";
import type { ModelDefinition } from "jsr:@systeminit/swamp-testing@0.20260525.18";
import { type AxiomClient } from "./_lib/client.ts";
import { axiomTokenCheck, clientFor, slug } from "./_lib/util.ts";

const GlobalArgsSchema = z.object({
  apiUrl: z.string().url().default("https://api.axiom.co").describe(
    "Axiom API base URL. Override for self-hosted or staging endpoints.",
  ),
  dataset: z.string().min(1).optional().describe(
    "Default dataset — unused by monitor methods, retained for cross-model consistency.",
  ),
  orgId: z.string().min(1).optional().describe(
    "Organization ID for personal-token requests in multi-org accounts.",
  ),
});

const MonitorTypeSchema = z.enum([
  "Threshold",
  "MatchEvent",
  "AnomalyDetection",
]);

const OperatorSchema = z.enum([
  "Below",
  "BelowOrEqual",
  "Above",
  "AboveOrEqual",
  "AboveOrBelow",
]);

const MonitorSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string().nullable().optional(),
  type: MonitorTypeSchema,
  disabled: z.boolean().optional(),
  disabledUntil: z.string().nullable().optional(),
  alertOnNoData: z.boolean().optional(),
  aplQuery: z.string().optional(),
  mplQuery: z.string().optional(),
  columnName: z.string().optional(),
  compareDays: z.number().optional(),
  createdAt: z.string().optional(),
  createdBy: z.string().optional(),
  updatedAt: z.string().optional(),
  intervalMinutes: z.number().int().optional(),
  rangeMinutes: z.number().int().optional(),
  notifierIds: z.array(z.string()).optional(),
  notifyByGroup: z.boolean().optional(),
  notifyEveryRun: z.boolean().optional(),
  operator: OperatorSchema.optional(),
  resolvable: z.boolean().optional(),
  secondDelay: z.number().optional(),
  skipResolved: z.boolean().optional(),
  threshold: z.number().optional(),
  tolerance: z.number().optional(),
  triggerAfterNPositiveResults: z.number().optional(),
  triggerFromNRuns: z.number().optional(),
  fetchedAt: z.string(),
}).passthrough();

const MonitorHistoryEntrySchema = z.object({
  name: z.string(),
  checkId: z.string(),
  timestamp: z.string(),
  state: z.enum(["open", "closed"]),
}).passthrough();

const MonitorHistorySchema = z.object({
  monitorId: z.string(),
  startTime: z.string(),
  endTime: z.string(),
  entries: z.array(MonitorHistoryEntrySchema),
  fetchedAt: z.string(),
}).passthrough();

const ListArgsSchema = z.object({
  _client: z.unknown().optional(),
});

const GetArgsSchema = z.object({
  id: z.string().min(1).describe("Monitor identifier (e.g. `mon_xyz789`)."),
  _client: z.unknown().optional(),
});

const CreateArgsSchema = z.object({
  name: z.string().min(1).describe("Human-readable monitor name."),
  type: MonitorTypeSchema.describe(
    "Monitor type: Threshold, MatchEvent, or AnomalyDetection.",
  ),
  description: z.string().optional(),
  aplQuery: z.string().optional().describe(
    "APL query string. At least one of aplQuery or mplQuery is required server-side.",
  ),
  mplQuery: z.string().optional(),
  alertOnNoData: z.boolean().optional(),
  columnName: z.string().optional(),
  compareDays: z.number().optional(),
  disabled: z.boolean().optional(),
  disabledUntil: z.string().optional(),
  intervalMinutes: z.number().int().min(1).optional(),
  rangeMinutes: z.number().int().min(1).optional(),
  notifierIds: z.array(z.string()).optional(),
  notifyByGroup: z.boolean().optional(),
  notifyEveryRun: z.boolean().optional(),
  operator: OperatorSchema.optional(),
  resolvable: z.boolean().optional(),
  secondDelay: z.number().optional(),
  skipResolved: z.boolean().optional(),
  threshold: z.number().optional(),
  tolerance: z.number().optional(),
  triggerAfterNPositiveResults: z.number().optional(),
  triggerFromNRuns: z.number().optional(),
  _client: z.unknown().optional(),
});

const UpdateArgsSchema = z.object({
  id: z.string().min(1).describe("Monitor identifier to update."),
  name: z.string().min(1).describe(
    "Monitor name (required by the API on PUT).",
  ),
  type: MonitorTypeSchema.describe(
    "Monitor type (required by the API on PUT).",
  ),
  description: z.string().optional(),
  aplQuery: z.string().optional(),
  mplQuery: z.string().optional(),
  alertOnNoData: z.boolean().optional(),
  columnName: z.string().optional(),
  compareDays: z.number().optional(),
  disabled: z.boolean().optional(),
  disabledUntil: z.string().optional(),
  intervalMinutes: z.number().int().min(1).optional(),
  rangeMinutes: z.number().int().min(1).optional(),
  notifierIds: z.array(z.string()).optional(),
  notifyByGroup: z.boolean().optional(),
  notifyEveryRun: z.boolean().optional(),
  operator: OperatorSchema.optional(),
  resolvable: z.boolean().optional(),
  secondDelay: z.number().optional(),
  skipResolved: z.boolean().optional(),
  threshold: z.number().optional(),
  tolerance: z.number().optional(),
  triggerAfterNPositiveResults: z.number().optional(),
  triggerFromNRuns: z.number().optional(),
  _client: z.unknown().optional(),
});

const DeleteArgsSchema = z.object({
  id: z.string().min(1).describe("Monitor identifier to delete. Destructive."),
  _client: z.unknown().optional(),
});

const HistoryArgsSchema = z.object({
  id: z.string().min(1).describe("Monitor identifier whose history to fetch."),
  startTime: z.string().min(1).describe(
    "ISO-8601 lower bound for the history window (required by the API).",
  ),
  endTime: z.string().min(1).describe(
    "ISO-8601 upper bound for the history window (required by the API).",
  ),
  _client: z.unknown().optional(),
});

/**
 * Raw monitor record as returned by the Axiom REST API. The Zod schema is
 * `.passthrough()` so unknown fields are preserved; this interface just types
 * the well-known properties we routinely access.
 */
interface RawMonitor {
  /** Monitor identifier (e.g. `mon_xyz789`). */
  id: string;
  /** Monitor name. */
  name: string;
  /** Monitor type. */
  type: string;
  /** Optional human-readable description. */
  description?: string | null;
  /** Other fields preserved verbatim. */
  [key: string]: unknown;
}

/** Raw alert-history row returned by `GET /v2/monitors/{id}/history`. */
interface RawAlertHistoryEntry {
  /** Alert name (mirrors the monitor name). */
  name: string;
  /** Identifier of the check that produced the alert. */
  checkId: string;
  /** ISO-8601 timestamp of the state change. */
  timestamp: string;
  /** Alert state at that timestamp. */
  state: "open" | "closed";
  /** Other fields preserved verbatim. */
  [key: string]: unknown;
}

function normaliseMonitor(m: RawMonitor, fetchedAt: string) {
  return { ...m, fetchedAt };
}

function buildMonitorBody(
  args: Record<string, unknown>,
  fields: readonly string[],
): Record<string, unknown> {
  const body: Record<string, unknown> = {};
  for (const f of fields) {
    if (args[f] !== undefined) body[f] = args[f];
  }
  return body;
}

const MONITOR_BODY_FIELDS = [
  "name",
  "type",
  "description",
  "aplQuery",
  "mplQuery",
  "alertOnNoData",
  "columnName",
  "compareDays",
  "disabled",
  "disabledUntil",
  "intervalMinutes",
  "rangeMinutes",
  "notifierIds",
  "notifyByGroup",
  "notifyEveryRun",
  "operator",
  "resolvable",
  "secondDelay",
  "skipResolved",
  "threshold",
  "tolerance",
  "triggerAfterNPositiveResults",
  "triggerFromNRuns",
] as const;

/**
 * The `@john/axiom-monitor` swamp model. `list` is a factory that writes one
 * `monitor` resource per Axiom monitor; `get`/`create`/`update` write a
 * single keyed instance; `history` writes a `monitor-history` resource per
 * monitor.
 */
export const model = {
  type: "@john/axiom-monitor",
  version: "2026.05.26.1",
  globalArguments: GlobalArgsSchema,
  resources: {
    monitor: {
      description: "An Axiom monitor configuration.",
      schema: MonitorSchema,
      lifetime: "infinite",
      garbageCollection: 5,
    },
    "monitor-history": {
      description:
        "Alert state-change history for a monitor over a time window.",
      schema: MonitorHistorySchema,
      lifetime: "30d",
      garbageCollection: 10,
    },
  },
  methods: {
    list: {
      description:
        "List every monitor visible to AXIOM_TOKEN — one resource per monitor (factory).",
      arguments: ListArgsSchema,
      execute: async (rawArgs, context) => {
        const args = ListArgsSchema.parse(rawArgs);
        const client: AxiomClient = clientFor(context.globalArgs, args._client);
        context.logger.info("Listing Axiom monitors");
        const raw = await client.request<RawMonitor[]>({
          method: "GET",
          path: "/v2/monitors",
        });
        const fetchedAt = new Date().toISOString();
        const handles = [];
        for (const m of raw) {
          const handle = await context.writeResource(
            "monitor",
            `monitor-${slug(m.id)}`,
            normaliseMonitor(m, fetchedAt),
          );
          handles.push(handle);
        }
        context.logger.info("Listed {count} monitors", {
          count: handles.length,
        });
        return { dataHandles: handles };
      },
    },
    get: {
      description: "Fetch one monitor by id.",
      arguments: GetArgsSchema,
      execute: async (rawArgs, context) => {
        const args = GetArgsSchema.parse(rawArgs);
        const client: AxiomClient = clientFor(context.globalArgs, args._client);
        context.logger.info("Fetching monitor {id}", { id: args.id });
        const raw = await client.request<RawMonitor>({
          method: "GET",
          path: `/v2/monitors/${encodeURIComponent(args.id)}`,
        });
        const handle = await context.writeResource(
          "monitor",
          `monitor-${slug(raw.id)}`,
          normaliseMonitor(raw, new Date().toISOString()),
        );
        return { dataHandles: [handle] };
      },
    },
    create: {
      description: "Create a new monitor.",
      arguments: CreateArgsSchema,
      execute: async (rawArgs, context) => {
        const args = CreateArgsSchema.parse(rawArgs);
        const client: AxiomClient = clientFor(context.globalArgs, args._client);
        const body = buildMonitorBody(
          args as unknown as Record<string, unknown>,
          MONITOR_BODY_FIELDS,
        );
        context.logger.info("Creating monitor {name}", { name: args.name });
        const raw = await client.request<RawMonitor>({
          method: "POST",
          path: "/v2/monitors",
          body,
        });
        const handle = await context.writeResource(
          "monitor",
          `monitor-${slug(raw.id)}`,
          normaliseMonitor(raw, new Date().toISOString()),
        );
        return { dataHandles: [handle] };
      },
    },
    update: {
      description:
        "Replace a monitor's configuration. `name` and `type` are required by the API.",
      arguments: UpdateArgsSchema,
      execute: async (rawArgs, context) => {
        const args = UpdateArgsSchema.parse(rawArgs);
        const client: AxiomClient = clientFor(context.globalArgs, args._client);
        const body = buildMonitorBody(
          args as unknown as Record<string, unknown>,
          MONITOR_BODY_FIELDS,
        );
        context.logger.info("Updating monitor {id}", { id: args.id });
        const raw = await client.request<RawMonitor>({
          method: "PUT",
          path: `/v2/monitors/${encodeURIComponent(args.id)}`,
          body,
        });
        const handle = await context.writeResource(
          "monitor",
          `monitor-${slug(raw.id)}`,
          normaliseMonitor(raw, new Date().toISOString()),
        );
        return { dataHandles: [handle] };
      },
    },
    delete: {
      description: "Delete a monitor. Destructive — confirm before running.",
      arguments: DeleteArgsSchema,
      execute: async (rawArgs, context) => {
        const args = DeleteArgsSchema.parse(rawArgs);
        const client: AxiomClient = clientFor(context.globalArgs, args._client);
        context.logger.info("Deleting monitor {id}", { id: args.id });
        await client.request({
          method: "DELETE",
          path: `/v2/monitors/${encodeURIComponent(args.id)}`,
        });
        return { dataHandles: [] };
      },
    },
    history: {
      description:
        "Fetch alert-history entries for a monitor within a [startTime, endTime] window.",
      arguments: HistoryArgsSchema,
      execute: async (rawArgs, context) => {
        const args = HistoryArgsSchema.parse(rawArgs);
        const client: AxiomClient = clientFor(context.globalArgs, args._client);
        const qs = new URLSearchParams({
          startTime: args.startTime,
          endTime: args.endTime,
        }).toString();
        context.logger.info(
          "Fetching monitor history for {id} ({startTime} -> {endTime})",
          { id: args.id, startTime: args.startTime, endTime: args.endTime },
        );
        const entries = await client.request<RawAlertHistoryEntry[]>({
          method: "GET",
          path: `/v2/monitors/${encodeURIComponent(args.id)}/history?${qs}`,
        });
        const handle = await context.writeResource(
          "monitor-history",
          `monitor-history-${slug(args.id)}`,
          {
            monitorId: args.id,
            startTime: args.startTime,
            endTime: args.endTime,
            entries,
            fetchedAt: new Date().toISOString(),
          },
        );
        return { dataHandles: [handle] };
      },
    },
  },
  checks: {
    "axiom-token-set": axiomTokenCheck(),
  },
} satisfies ModelDefinition<typeof GlobalArgsSchema>;
