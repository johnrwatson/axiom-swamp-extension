/**
 * `@john/axiom-starred-query` — full CRUD lifecycle for Axiom APL starred
 * queries (saved APL queries). Wraps the `/v2/apl-starred-queries*` endpoints.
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
    "Unused for starred queries but kept for cross-model consistency.",
  ),
  orgId: z.string().min(1).optional(),
});

const APLRequestSchema = z.object({
  apl: z.string(),
  cursor: z.string().optional(),
  defaultLimit: z.number().int().optional(),
  endTime: z.string().optional(),
  includeCursor: z.boolean().optional(),
  includeCursorField: z.boolean().optional(),
  libraries: z.array(z.string()).optional(),
  startTime: z.string().optional(),
  variables: z.record(z.string(), z.unknown()).optional(),
}).passthrough();

const StarredQuerySchema = z.object({
  id: z.string(),
  kind: z.literal("apl"),
  name: z.string(),
  who: z.string(),
  dataset: z.string().optional(),
  metadata: z.record(z.string(), z.string()),
  query: APLRequestSchema,
  fetchedAt: z.string(),
}).passthrough();

const ListArgsSchema = z.object({
  who: z.string().optional().describe("Filter by owner user ID."),
  dataset: z.string().optional().describe("Filter by dataset name."),
  _client: z.unknown().optional(),
});

const GetArgsSchema = z.object({
  id: z.string().min(1).describe("Starred query ID."),
  _client: z.unknown().optional(),
});

const CreateArgsSchema = z.object({
  name: z.string().min(1).describe("Human-readable name for the saved query."),
  kind: z.literal("apl").default("apl").describe(
    "Query kind. Only `apl` is supported by this endpoint.",
  ),
  who: z.string().min(1).describe("Owner user ID."),
  dataset: z.string().optional(),
  metadata: z.record(z.string(), z.string()).default({}),
  query: APLRequestSchema.describe(
    "The APL query body. `apl` is required; other fields optional.",
  ),
  _client: z.unknown().optional(),
});

const UpdateArgsSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1).optional(),
  kind: z.literal("apl").optional(),
  who: z.string().optional(),
  dataset: z.string().optional(),
  metadata: z.record(z.string(), z.string()).optional(),
  query: APLRequestSchema.optional(),
  _client: z.unknown().optional(),
});

const DeleteArgsSchema = z.object({
  id: z.string().min(1),
  _client: z.unknown().optional(),
});

interface RawStarred {
  id: string;
  kind: "apl";
  name: string;
  who: string;
  dataset?: string;
  metadata: Record<string, string>;
  query: Record<string, unknown>;
}

function normalise(s: RawStarred, fetchedAt: string) {
  return { ...s, fetchedAt };
}

async function fetchStarred(
  client: AxiomClient,
  id: string,
): Promise<RawStarred> {
  return await client.request<RawStarred>({
    method: "GET",
    path: `/v2/apl-starred-queries/${encodeURIComponent(id)}`,
  });
}

/**
 * The `@john/axiom-starred-query` swamp model. `list` is a factory writing
 * one `starred` resource per saved query; `get`/`create`/`update` write a
 * single instance keyed by query ID.
 */
export const model = {
  type: "@john/axiom-starred-query",
  version: "2026.05.26.1",
  globalArguments: GlobalArgsSchema,
  resources: {
    starred: {
      description: "An Axiom APL starred query record.",
      schema: StarredQuerySchema,
      lifetime: "infinite",
      garbageCollection: 5,
    },
  },
  methods: {
    list: {
      description:
        "List every APL starred query visible to AXIOM_TOKEN — one resource per query (factory).",
      arguments: ListArgsSchema,
      execute: async (rawArgs, context) => {
        const args = ListArgsSchema.parse(rawArgs);
        const client = clientFor(context.globalArgs, args._client);
        const params = new URLSearchParams();
        if (args.who) params.set("who", args.who);
        if (args.dataset) params.set("dataset", args.dataset);
        const qs = params.toString();
        const path = qs
          ? `/v2/apl-starred-queries?${qs}`
          : "/v2/apl-starred-queries";
        context.logger.info("Listing Axiom starred queries");
        const raw = await client.request<RawStarred[]>({
          method: "GET",
          path,
        });
        const fetchedAt = new Date().toISOString();
        const handles = [];
        for (const s of raw) {
          const handle = await context.writeResource(
            "starred",
            `starred-${slug(s.id)}`,
            normalise(s, fetchedAt),
          );
          handles.push(handle);
        }
        context.logger.info("Listed {count} starred queries", {
          count: handles.length,
        });
        return { dataHandles: handles };
      },
    },
    get: {
      description: "Fetch one starred query by ID.",
      arguments: GetArgsSchema,
      execute: async (rawArgs, context) => {
        const args = GetArgsSchema.parse(rawArgs);
        const client = clientFor(context.globalArgs, args._client);
        context.logger.info("Fetching starred query {id}", { id: args.id });
        const raw = await fetchStarred(client, args.id);
        const handle = await context.writeResource(
          "starred",
          `starred-${slug(raw.id)}`,
          normalise(raw, new Date().toISOString()),
        );
        return { dataHandles: [handle] };
      },
    },
    create: {
      description: "Create a new starred APL query.",
      arguments: CreateArgsSchema,
      execute: async (rawArgs, context) => {
        const args = CreateArgsSchema.parse(rawArgs);
        const client = clientFor(context.globalArgs, args._client);
        const body: Record<string, unknown> = {
          kind: args.kind,
          name: args.name,
          who: args.who,
          metadata: args.metadata,
          query: args.query,
        };
        if (args.dataset !== undefined) body.dataset = args.dataset;
        context.logger.info("Creating starred query {name}", {
          name: args.name,
        });
        const raw = await client.request<RawStarred>({
          method: "POST",
          path: "/v2/apl-starred-queries",
          body,
        });
        const handle = await context.writeResource(
          "starred",
          `starred-${slug(raw.id)}`,
          normalise(raw, new Date().toISOString()),
        );
        return { dataHandles: [handle] };
      },
    },
    update: {
      description:
        "Update fields on an existing starred query. Sends a full replacement body.",
      arguments: UpdateArgsSchema,
      execute: async (rawArgs, context) => {
        const args = UpdateArgsSchema.parse(rawArgs);
        const client = clientFor(context.globalArgs, args._client);
        const body: Record<string, unknown> = {};
        if (args.kind !== undefined) body.kind = args.kind;
        if (args.name !== undefined) body.name = args.name;
        if (args.who !== undefined) body.who = args.who;
        if (args.dataset !== undefined) body.dataset = args.dataset;
        if (args.metadata !== undefined) body.metadata = args.metadata;
        if (args.query !== undefined) body.query = args.query;
        context.logger.info("Updating starred query {id}", { id: args.id });
        const raw = await client.request<RawStarred>({
          method: "PUT",
          path: `/v2/apl-starred-queries/${encodeURIComponent(args.id)}`,
          body,
        });
        const handle = await context.writeResource(
          "starred",
          `starred-${slug(raw.id)}`,
          normalise(raw, new Date().toISOString()),
        );
        return { dataHandles: [handle] };
      },
    },
    delete: {
      description:
        "Delete a starred query by ID. Destructive — confirm before running.",
      arguments: DeleteArgsSchema,
      execute: async (rawArgs, context) => {
        const args = DeleteArgsSchema.parse(rawArgs);
        const client = clientFor(context.globalArgs, args._client);
        context.logger.info("Deleting starred query {id}", { id: args.id });
        await client.request({
          method: "DELETE",
          path: `/v2/apl-starred-queries/${encodeURIComponent(args.id)}`,
        });
        return { dataHandles: [] };
      },
    },
  },
  checks: {
    "axiom-token-set": axiomTokenCheck(),
  },
} satisfies ModelDefinition<typeof GlobalArgsSchema>;
