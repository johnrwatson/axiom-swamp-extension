/**
 * `@john/axiom-dashboard` — full CRUD lifecycle for Axiom dashboards, plus a
 * `patch-chart` verb for incremental chart edits. Wraps the
 * `/v2/dashboards*` endpoints.
 *
 * Dashboard documents are large and evolving — well-known fields are declared
 * explicitly here and the rest is captured via `.passthrough()` for forward
 * compatibility.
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
    "Unused for dashboards but kept for cross-model consistency.",
  ),
  orgId: z.string().min(1).optional(),
});

/**
 * Dashboard document body — well-known top-level fields explicit, everything
 * else captured via passthrough so forward-compat additions don't break
 * validation.
 */
const DashboardDocumentSchema = z.object({
  name: z.string().min(1).max(100),
  owner: z.string(),
  description: z.string().max(1000).optional(),
  charts: z.array(z.record(z.string(), z.unknown())),
  layout: z.array(z.record(z.string(), z.unknown())),
  refreshTime: z.union([z.literal(15), z.literal(60), z.literal(300)]),
  schemaVersion: z.literal(2),
  against: z.string().optional(),
  againstTimestamp: z.string().optional(),
  timeWindowStart: z.string(),
  timeWindowEnd: z.string(),
  uid: z.string().optional(),
}).passthrough();

const DashboardResourceSchema = z.object({
  uid: z.string(),
  id: z.string(),
  version: z.number().int(),
  dashboard: DashboardDocumentSchema,
  createdAt: z.string(),
  updatedAt: z.string(),
  createdBy: z.string(),
  updatedBy: z.string(),
  fetchedAt: z.string(),
}).passthrough();

const ListArgsSchema = z.object({
  _client: z.unknown().optional(),
});

const GetArgsSchema = z.object({
  uid: z.string().min(1).describe(
    "Dashboard UID (1-128 alphanumeric/underscore/hyphen).",
  ),
  _client: z.unknown().optional(),
});

const CreateArgsSchema = z.object({
  dashboard: DashboardDocumentSchema.describe(
    "Dashboard document body. `name`, `owner`, `charts`, `layout`, `refreshTime`, `schemaVersion`, `timeWindowStart`, `timeWindowEnd` are required.",
  ),
  uid: z.string().optional().describe(
    "Optional stable UID. If omitted, Axiom generates one server-side.",
  ),
  message: z.string().optional().describe(
    "Optional change-log message for this revision.",
  ),
  overwrite: z.boolean().optional(),
  _client: z.unknown().optional(),
});

const UpdateArgsSchema = z.object({
  uid: z.string().min(1),
  dashboard: DashboardDocumentSchema,
  message: z.string().optional(),
  overwrite: z.boolean().optional(),
  version: z.number().int().optional().describe(
    "Current dashboard version. Required when `overwrite` is false.",
  ),
  _client: z.unknown().optional(),
});

const DeleteArgsSchema = z.object({
  uid: z.string().min(1),
  _client: z.unknown().optional(),
});

const PatchChartArgsSchema = z.object({
  uid: z.string().min(1).describe("Dashboard UID."),
  chartId: z.string().min(1).describe("Chart ID to patch."),
  chart: z.record(z.string(), z.unknown()).describe(
    "JSON merge patch applied to the chart. If `id` is set it must match `chartId`.",
  ),
  message: z.string().optional(),
  overwrite: z.boolean().optional(),
  version: z.number().int().optional().describe(
    "Current dashboard version. Required when `overwrite` is false.",
  ),
  _client: z.unknown().optional(),
});

interface RawDashboardResource {
  uid: string;
  id: string;
  version: number;
  dashboard: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
  createdBy: string;
  updatedBy: string;
}

interface RawDashboardWriteResponse {
  status: "created" | "updated";
  overwritten?: boolean;
  dashboard: RawDashboardResource;
}

function normalise(d: RawDashboardResource, fetchedAt: string) {
  return { ...d, fetchedAt };
}

async function fetchDashboard(
  client: AxiomClient,
  uid: string,
): Promise<RawDashboardResource> {
  return await client.request<RawDashboardResource>({
    method: "GET",
    path: `/v2/dashboards/uid/${encodeURIComponent(uid)}`,
  });
}

/**
 * The `@john/axiom-dashboard` swamp model. `list` is a factory writing one
 * `dashboard` resource per Axiom dashboard; `get`/`create`/`update`/
 * `patch-chart` write a single instance keyed by dashboard UID.
 */
export const model = {
  type: "@john/axiom-dashboard",
  version: "2026.05.26.1",
  globalArguments: GlobalArgsSchema,
  resources: {
    dashboard: {
      description:
        "An Axiom dashboard record (full DashboardResource envelope).",
      schema: DashboardResourceSchema,
      lifetime: "infinite",
      garbageCollection: 5,
    },
  },
  methods: {
    list: {
      description:
        "List every dashboard visible to AXIOM_TOKEN — one resource per dashboard (factory).",
      arguments: ListArgsSchema,
      execute: async (rawArgs, context) => {
        const args = ListArgsSchema.parse(rawArgs);
        const client = clientFor(context.globalArgs, args._client);
        context.logger.info("Listing Axiom dashboards");
        const raw = await client.request<RawDashboardResource[]>({
          method: "GET",
          path: "/v2/dashboards",
        });
        const fetchedAt = new Date().toISOString();
        const handles = [];
        for (const d of raw) {
          const handle = await context.writeResource(
            "dashboard",
            `dashboard-${slug(d.uid)}`,
            normalise(d, fetchedAt),
          );
          handles.push(handle);
        }
        context.logger.info("Listed {count} dashboards", {
          count: handles.length,
        });
        return { dataHandles: handles };
      },
    },
    get: {
      description: "Fetch one dashboard by UID.",
      arguments: GetArgsSchema,
      execute: async (rawArgs, context) => {
        const args = GetArgsSchema.parse(rawArgs);
        const client = clientFor(context.globalArgs, args._client);
        context.logger.info("Fetching dashboard {uid}", { uid: args.uid });
        const raw = await fetchDashboard(client, args.uid);
        const handle = await context.writeResource(
          "dashboard",
          `dashboard-${slug(raw.uid)}`,
          normalise(raw, new Date().toISOString()),
        );
        return { dataHandles: [handle] };
      },
    },
    create: {
      description:
        "Create a new dashboard. Returns the newly assigned UID on the resource.",
      arguments: CreateArgsSchema,
      execute: async (rawArgs, context) => {
        const args = CreateArgsSchema.parse(rawArgs);
        const client = clientFor(context.globalArgs, args._client);
        const body: Record<string, unknown> = { dashboard: args.dashboard };
        if (args.uid !== undefined) body.uid = args.uid;
        if (args.message !== undefined) body.message = args.message;
        if (args.overwrite !== undefined) body.overwrite = args.overwrite;
        context.logger.info("Creating dashboard {name}", {
          name: args.dashboard.name,
        });
        const resp = await client.request<RawDashboardWriteResponse>({
          method: "POST",
          path: "/v2/dashboards",
          body,
        });
        const handle = await context.writeResource(
          "dashboard",
          `dashboard-${slug(resp.dashboard.uid)}`,
          normalise(resp.dashboard, new Date().toISOString()),
        );
        return { dataHandles: [handle] };
      },
    },
    update: {
      description:
        "Update a dashboard by UID. Pass `version` (or `overwrite: true`) for optimistic concurrency.",
      arguments: UpdateArgsSchema,
      execute: async (rawArgs, context) => {
        const args = UpdateArgsSchema.parse(rawArgs);
        const client = clientFor(context.globalArgs, args._client);
        const body: Record<string, unknown> = { dashboard: args.dashboard };
        if (args.message !== undefined) body.message = args.message;
        if (args.overwrite !== undefined) body.overwrite = args.overwrite;
        if (args.version !== undefined) body.version = args.version;
        context.logger.info("Updating dashboard {uid}", { uid: args.uid });
        const resp = await client.request<RawDashboardWriteResponse>({
          method: "PUT",
          path: `/v2/dashboards/uid/${encodeURIComponent(args.uid)}`,
          body,
        });
        const handle = await context.writeResource(
          "dashboard",
          `dashboard-${slug(resp.dashboard.uid)}`,
          normalise(resp.dashboard, new Date().toISOString()),
        );
        return { dataHandles: [handle] };
      },
    },
    delete: {
      description:
        "Delete a dashboard by UID. Destructive — confirm before running.",
      arguments: DeleteArgsSchema,
      execute: async (rawArgs, context) => {
        const args = DeleteArgsSchema.parse(rawArgs);
        const client = clientFor(context.globalArgs, args._client);
        context.logger.info("Deleting dashboard {uid}", { uid: args.uid });
        await client.request({
          method: "DELETE",
          path: `/v2/dashboards/uid/${encodeURIComponent(args.uid)}`,
        });
        return { dataHandles: [] };
      },
    },
    "patch-chart": {
      description:
        "Apply a JSON merge patch to a single chart inside a dashboard.",
      arguments: PatchChartArgsSchema,
      execute: async (rawArgs, context) => {
        const args = PatchChartArgsSchema.parse(rawArgs);
        const client = clientFor(context.globalArgs, args._client);
        const body: Record<string, unknown> = { chart: args.chart };
        if (args.message !== undefined) body.message = args.message;
        if (args.overwrite !== undefined) body.overwrite = args.overwrite;
        if (args.version !== undefined) body.version = args.version;
        context.logger.info("Patching chart {chartId} on dashboard {uid}", {
          chartId: args.chartId,
          uid: args.uid,
        });
        const resp = await client.request<RawDashboardWriteResponse>({
          method: "PATCH",
          path: `/v2/dashboards/uid/${encodeURIComponent(args.uid)}/charts/${
            encodeURIComponent(args.chartId)
          }`,
          body,
        });
        const handle = await context.writeResource(
          "dashboard",
          `dashboard-${slug(resp.dashboard.uid)}`,
          normalise(resp.dashboard, new Date().toISOString()),
        );
        return { dataHandles: [handle] };
      },
    },
  },
  checks: {
    "axiom-token-set": axiomTokenCheck(),
  },
} satisfies ModelDefinition<typeof GlobalArgsSchema>;
