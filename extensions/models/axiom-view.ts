/**
 * `@john/axiom-view` — full CRUD lifecycle for Axiom views (saved APL views).
 * Wraps the `/v2/views*` endpoints.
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
    "Unused for views but kept for cross-model consistency.",
  ),
  orgId: z.string().min(1).optional(),
});

const ViewSchema = z.object({
  id: z.string().optional(),
  name: z.string(),
  aplQuery: z.string(),
  description: z.string().optional(),
  datasets: z.array(z.string()).optional(),
  sharedByOrg: z.string().optional(),
  sharedByOrgName: z.string().optional(),
  fetchedAt: z.string(),
}).passthrough();

const ListArgsSchema = z.object({
  _client: z.unknown().optional(),
});

const GetArgsSchema = z.object({
  id: z.string().min(1).describe("View ID."),
  _client: z.unknown().optional(),
});

const CreateArgsSchema = z.object({
  name: z.string().min(1).describe("Human-readable name for the view."),
  aplQuery: z.string().min(1).describe(
    "APL query body that the view persists.",
  ),
  description: z.string().optional(),
  datasets: z.array(z.string()).optional().describe(
    "Datasets referenced by the view's APL query.",
  ),
  _client: z.unknown().optional(),
});

const UpdateArgsSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1).optional(),
  aplQuery: z.string().min(1).optional(),
  description: z.string().optional(),
  datasets: z.array(z.string()).optional(),
  _client: z.unknown().optional(),
});

const DeleteArgsSchema = z.object({
  id: z.string().min(1),
  _client: z.unknown().optional(),
});

interface RawView {
  id?: string;
  name: string;
  aplQuery: string;
  description?: string;
  datasets?: string[];
  sharedByOrg?: string;
  sharedByOrgName?: string;
}

function normalise(v: RawView, fetchedAt: string) {
  return { ...v, fetchedAt };
}

function instanceName(v: RawView): string {
  return `view-${slug(v.id ?? v.name)}`;
}

async function fetchView(
  client: AxiomClient,
  id: string,
): Promise<RawView> {
  return await client.request<RawView>({
    method: "GET",
    path: `/v2/views/${encodeURIComponent(id)}`,
  });
}

/**
 * The `@john/axiom-view` swamp model. `list` is a factory writing one `view`
 * resource per Axiom view; `get`/`create`/`update` write a single instance
 * keyed by view ID (or name when no ID is returned).
 */
export const model = {
  type: "@john/axiom-view",
  version: "2026.05.26.1",
  globalArguments: GlobalArgsSchema,
  resources: {
    view: {
      description: "An Axiom saved-view record.",
      schema: ViewSchema,
      lifetime: "infinite",
      garbageCollection: 5,
    },
  },
  methods: {
    list: {
      description:
        "List every view visible to AXIOM_TOKEN — one resource per view (factory).",
      arguments: ListArgsSchema,
      execute: async (rawArgs, context) => {
        const args = ListArgsSchema.parse(rawArgs);
        const client = clientFor(context.globalArgs, args._client);
        context.logger.info("Listing Axiom views");
        const raw = await client.request<RawView[]>({
          method: "GET",
          path: "/v2/views",
        });
        const fetchedAt = new Date().toISOString();
        const handles = [];
        for (const v of raw) {
          const handle = await context.writeResource(
            "view",
            instanceName(v),
            normalise(v, fetchedAt),
          );
          handles.push(handle);
        }
        context.logger.info("Listed {count} views", { count: handles.length });
        return { dataHandles: handles };
      },
    },
    get: {
      description: "Fetch one view by ID.",
      arguments: GetArgsSchema,
      execute: async (rawArgs, context) => {
        const args = GetArgsSchema.parse(rawArgs);
        const client = clientFor(context.globalArgs, args._client);
        context.logger.info("Fetching view {id}", { id: args.id });
        const raw = await fetchView(client, args.id);
        const handle = await context.writeResource(
          "view",
          instanceName({ ...raw, id: raw.id ?? args.id }),
          normalise(raw, new Date().toISOString()),
        );
        return { dataHandles: [handle] };
      },
    },
    create: {
      description: "Create a new view. `name` and `aplQuery` are required.",
      arguments: CreateArgsSchema,
      execute: async (rawArgs, context) => {
        const args = CreateArgsSchema.parse(rawArgs);
        const client = clientFor(context.globalArgs, args._client);
        const body: Record<string, unknown> = {
          name: args.name,
          aplQuery: args.aplQuery,
        };
        if (args.description !== undefined) body.description = args.description;
        if (args.datasets !== undefined) body.datasets = args.datasets;
        context.logger.info("Creating view {name}", { name: args.name });
        const raw = await client.request<RawView>({
          method: "POST",
          path: "/v2/views",
          body,
        });
        const handle = await context.writeResource(
          "view",
          instanceName(raw),
          normalise(raw, new Date().toISOString()),
        );
        return { dataHandles: [handle] };
      },
    },
    update: {
      description:
        "Update an existing view by ID. Sends a full replacement body.",
      arguments: UpdateArgsSchema,
      execute: async (rawArgs, context) => {
        const args = UpdateArgsSchema.parse(rawArgs);
        const client = clientFor(context.globalArgs, args._client);
        const body: Record<string, unknown> = {};
        if (args.name !== undefined) body.name = args.name;
        if (args.aplQuery !== undefined) body.aplQuery = args.aplQuery;
        if (args.description !== undefined) body.description = args.description;
        if (args.datasets !== undefined) body.datasets = args.datasets;
        context.logger.info("Updating view {id}", { id: args.id });
        const raw = await client.request<RawView>({
          method: "PUT",
          path: `/v2/views/${encodeURIComponent(args.id)}`,
          body,
        });
        const handle = await context.writeResource(
          "view",
          instanceName({ ...raw, id: raw.id ?? args.id }),
          normalise(raw, new Date().toISOString()),
        );
        return { dataHandles: [handle] };
      },
    },
    delete: {
      description: "Delete a view by ID. Destructive — confirm before running.",
      arguments: DeleteArgsSchema,
      execute: async (rawArgs, context) => {
        const args = DeleteArgsSchema.parse(rawArgs);
        const client = clientFor(context.globalArgs, args._client);
        context.logger.info("Deleting view {id}", { id: args.id });
        await client.request({
          method: "DELETE",
          path: `/v2/views/${encodeURIComponent(args.id)}`,
        });
        return { dataHandles: [] };
      },
    },
  },
  checks: {
    "axiom-token-set": axiomTokenCheck(),
  },
} satisfies ModelDefinition<typeof GlobalArgsSchema>;
