/**
 * `@john/axiom-rbac-group` — full CRUD lifecycle for Axiom RBAC groups.
 * Wraps the `/v2/rbac/groups/*` endpoints.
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
    "Default dataset — unused by RBAC methods, retained for cross-model consistency.",
  ),
  orgId: z.string().min(1).optional(),
});

/** Persisted group record (matches `GroupWithID`). */
const GroupSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string().optional(),
  isManaged: z.boolean().optional(),
  members: z.array(z.string()).optional(),
  roles: z.array(z.string()).optional(),
  fetchedAt: z.string(),
}).passthrough();

const ListArgsSchema = z.object({
  _client: z.unknown().optional(),
});

const GetArgsSchema = z.object({
  id: z.string().min(1).describe("Group ID to fetch."),
  _client: z.unknown().optional(),
});

/** Shared body schema for create + update — mirrors the `Group` schema. */
const GroupBodySchema = z.object({
  name: z.string().min(1).describe("Unique group name."),
  description: z.string().optional(),
  members: z.array(z.string()).optional().describe(
    "List of user IDs assigned to the group.",
  ),
  roles: z.array(z.string()).optional().describe(
    "List of role IDs assigned to the group.",
  ),
}).passthrough();

const CreateArgsSchema = GroupBodySchema.extend({
  _client: z.unknown().optional(),
});

const UpdateArgsSchema = GroupBodySchema.extend({
  id: z.string().min(1).describe("Group ID to update."),
  _client: z.unknown().optional(),
});

const DeleteArgsSchema = z.object({
  id: z.string().min(1).describe("Group ID to delete."),
  _client: z.unknown().optional(),
});

/** Wire shape returned by the group endpoints. */
interface RawGroup {
  id: string;
  name: string;
  description?: string;
  isManaged?: boolean;
  members?: string[];
  roles?: string[];
}

function normalise(g: RawGroup, fetchedAt: string) {
  return { ...g, fetchedAt };
}

function buildGroupBody(args: z.infer<typeof GroupBodySchema>) {
  const body: Record<string, unknown> = { name: args.name };
  if (args.description !== undefined) body.description = args.description;
  if (args.members !== undefined) body.members = args.members;
  if (args.roles !== undefined) body.roles = args.roles;
  return body;
}

/**
 * The `@john/axiom-rbac-group` swamp model. `list` produces one `group`
 * resource per RBAC group (factory); single-group methods write one `group`
 * instance keyed by group ID.
 */
export const model = {
  type: "@john/axiom-rbac-group",
  version: "2026.05.26.1",
  globalArguments: GlobalArgsSchema,
  resources: {
    group: {
      description: "An Axiom RBAC group record.",
      schema: GroupSchema,
      lifetime: "infinite",
      garbageCollection: 5,
    },
  },
  methods: {
    list: {
      description:
        "List every RBAC group in the organization — one resource per group (factory).",
      arguments: ListArgsSchema,
      execute: async (rawArgs, context) => {
        const args = ListArgsSchema.parse(rawArgs);
        const client: AxiomClient = clientFor(context.globalArgs, args._client);
        context.logger.info("Listing Axiom RBAC groups");
        const raw = await client.request<RawGroup[]>({
          method: "GET",
          path: "/v2/rbac/groups",
        });
        const fetchedAt = new Date().toISOString();
        const handles = [];
        for (const g of raw) {
          const handle = await context.writeResource(
            "group",
            `group-${slug(g.id)}`,
            normalise(g, fetchedAt),
          );
          handles.push(handle);
        }
        context.logger.info("Listed {count} groups", { count: handles.length });
        return { dataHandles: handles };
      },
    },
    create: {
      description: "Create a new RBAC group.",
      arguments: CreateArgsSchema,
      execute: async (rawArgs, context) => {
        const args = CreateArgsSchema.parse(rawArgs);
        const client: AxiomClient = clientFor(context.globalArgs, args._client);
        context.logger.info("Creating group {name}", { name: args.name });
        const raw = await client.request<RawGroup>({
          method: "POST",
          path: "/v2/rbac/groups",
          body: buildGroupBody(args),
        });
        const handle = await context.writeResource(
          "group",
          `group-${slug(raw.id)}`,
          normalise(raw, new Date().toISOString()),
        );
        return { dataHandles: [handle] };
      },
    },
    get: {
      description: "Fetch a single RBAC group by ID.",
      arguments: GetArgsSchema,
      execute: async (rawArgs, context) => {
        const args = GetArgsSchema.parse(rawArgs);
        const client: AxiomClient = clientFor(context.globalArgs, args._client);
        context.logger.info("Fetching group {id}", { id: args.id });
        const raw = await client.request<RawGroup>({
          method: "GET",
          path: `/v2/rbac/groups/${encodeURIComponent(args.id)}`,
        });
        const handle = await context.writeResource(
          "group",
          `group-${slug(raw.id)}`,
          normalise(raw, new Date().toISOString()),
        );
        return { dataHandles: [handle] };
      },
    },
    update: {
      description:
        "Replace an existing RBAC group's configuration (name, members, roles).",
      arguments: UpdateArgsSchema,
      execute: async (rawArgs, context) => {
        const args = UpdateArgsSchema.parse(rawArgs);
        const client: AxiomClient = clientFor(context.globalArgs, args._client);
        context.logger.info("Updating group {id}", { id: args.id });
        const raw = await client.request<RawGroup>({
          method: "PUT",
          path: `/v2/rbac/groups/${encodeURIComponent(args.id)}`,
          body: buildGroupBody(args),
        });
        const handle = await context.writeResource(
          "group",
          `group-${slug(raw.id)}`,
          normalise(raw, new Date().toISOString()),
        );
        return { dataHandles: [handle] };
      },
    },
    delete: {
      description:
        "Delete an RBAC group. Destructive — verify the ID before running.",
      arguments: DeleteArgsSchema,
      execute: async (rawArgs, context) => {
        const args = DeleteArgsSchema.parse(rawArgs);
        const client: AxiomClient = clientFor(context.globalArgs, args._client);
        context.logger.info("Deleting group {id}", { id: args.id });
        await client.request({
          method: "DELETE",
          path: `/v2/rbac/groups/${encodeURIComponent(args.id)}`,
        });
        return { dataHandles: [] };
      },
    },
  },
  checks: {
    "axiom-token-set": axiomTokenCheck(),
  },
} satisfies ModelDefinition<typeof GlobalArgsSchema>;
