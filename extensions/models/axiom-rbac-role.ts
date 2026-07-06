/**
 * `@john/axiom-rbac-role` — full CRUD lifecycle for Axiom RBAC roles. Wraps
 * the `/v2/rbac/roles/*` endpoints.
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

/** Per-dataset capability map for an RBAC role (`roleDatasetCapabilities`). */
const RoleDatasetCapabilitiesSchema = z.record(z.string(), z.unknown());

/** Per-view capability map for an RBAC role (`roleViewCapabilities`). */
const RoleViewCapabilitiesSchema = z.record(z.string(), z.unknown());

/** Org-wide capability map for an RBAC role (`roleOrgCapabilities`). */
const RoleOrgCapabilitiesSchema = z.object({
  annotations: z.array(z.string()).optional(),
  apiTokens: z.array(z.string()).optional(),
  auditLog: z.array(z.string()).optional(),
  billing: z.array(z.string()).optional(),
  dashboards: z.array(z.string()).optional(),
  datasets: z.array(z.string()).optional(),
  endpoints: z.array(z.string()).optional(),
  flows: z.array(z.string()).optional(),
  integrations: z.array(z.string()).optional(),
  monitors: z.array(z.string()).optional(),
  notifiers: z.array(z.string()).optional(),
  rbac: z.array(z.string()).optional(),
  sharedAccessKeys: z.array(z.string()).optional(),
  users: z.array(z.string()).optional(),
  views: z.array(z.string()).optional(),
}).passthrough();

/** Persisted role record (matches `RoleWithID`). */
const RoleSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string().optional(),
  members: z.array(z.string()).optional(),
  datasetCapabilities: RoleDatasetCapabilitiesSchema.optional(),
  orgCapabilities: RoleOrgCapabilitiesSchema.optional(),
  viewCapabilities: RoleViewCapabilitiesSchema.optional(),
  fetchedAt: z.string(),
}).passthrough();

const ListArgsSchema = z.object({
  _client: z.unknown().optional(),
});

const GetArgsSchema = z.object({
  id: z.string().min(1).describe("Role ID to fetch."),
  _client: z.unknown().optional(),
});

/** Shared body schema for create + update — mirrors the `Role` schema. */
const RoleBodySchema = z.object({
  name: z.string().min(1).describe("Unique role name."),
  description: z.string().optional(),
  members: z.array(z.string()).optional().describe(
    "List of user IDs assigned to the role.",
  ),
  datasetCapabilities: RoleDatasetCapabilitiesSchema.optional(),
  orgCapabilities: RoleOrgCapabilitiesSchema.optional(),
  viewCapabilities: RoleViewCapabilitiesSchema.optional(),
}).passthrough();

const CreateArgsSchema = RoleBodySchema.extend({
  _client: z.unknown().optional(),
});

const UpdateArgsSchema = RoleBodySchema.extend({
  id: z.string().min(1).describe("Role ID to update."),
  _client: z.unknown().optional(),
});

const DeleteArgsSchema = z.object({
  id: z.string().min(1).describe("Role ID to delete."),
  _client: z.unknown().optional(),
});

/** Wire shape returned by the role endpoints. */
interface RawRole {
  id: string;
  name: string;
  description?: string;
  members?: string[];
  datasetCapabilities?: Record<string, unknown>;
  orgCapabilities?: Record<string, unknown>;
  viewCapabilities?: Record<string, unknown>;
}

function normalise(r: RawRole, fetchedAt: string) {
  return { ...r, fetchedAt };
}

function buildRoleBody(args: z.infer<typeof RoleBodySchema>) {
  const body: Record<string, unknown> = { name: args.name };
  if (args.description !== undefined) body.description = args.description;
  if (args.members !== undefined) body.members = args.members;
  if (args.datasetCapabilities !== undefined) {
    body.datasetCapabilities = args.datasetCapabilities;
  }
  if (args.orgCapabilities !== undefined) {
    body.orgCapabilities = args.orgCapabilities;
  }
  if (args.viewCapabilities !== undefined) {
    body.viewCapabilities = args.viewCapabilities;
  }
  return body;
}

/**
 * The `@john/axiom-rbac-role` swamp model. `list` produces one `role`
 * resource per RBAC role (factory); single-role methods write one `role`
 * instance keyed by role ID.
 */
export const model = {
  type: "@john/axiom-rbac-role",
  version: "2026.05.26.1",
  globalArguments: GlobalArgsSchema,
  resources: {
    role: {
      description: "An Axiom RBAC role record.",
      schema: RoleSchema,
      lifetime: "infinite",
      garbageCollection: 5,
    },
  },
  methods: {
    list: {
      description:
        "List every RBAC role in the organization — one resource per role (factory).",
      arguments: ListArgsSchema,
      execute: async (rawArgs, context) => {
        const args = ListArgsSchema.parse(rawArgs);
        const client: AxiomClient = clientFor(context.globalArgs, args._client);
        context.logger.info("Listing Axiom RBAC roles");
        const raw = await client.request<RawRole[]>({
          method: "GET",
          path: "/v2/rbac/roles",
        });
        const fetchedAt = new Date().toISOString();
        const handles = [];
        for (const r of raw) {
          const handle = await context.writeResource(
            "role",
            `role-${slug(r.id)}`,
            normalise(r, fetchedAt),
          );
          handles.push(handle);
        }
        context.logger.info("Listed {count} roles", { count: handles.length });
        return { dataHandles: handles };
      },
    },
    create: {
      description: "Create a new RBAC role with the specified permissions.",
      arguments: CreateArgsSchema,
      execute: async (rawArgs, context) => {
        const args = CreateArgsSchema.parse(rawArgs);
        const client: AxiomClient = clientFor(context.globalArgs, args._client);
        context.logger.info("Creating role {name}", { name: args.name });
        const raw = await client.request<RawRole>({
          method: "POST",
          path: "/v2/rbac/roles",
          body: buildRoleBody(args),
        });
        const handle = await context.writeResource(
          "role",
          `role-${slug(raw.id)}`,
          normalise(raw, new Date().toISOString()),
        );
        return { dataHandles: [handle] };
      },
    },
    get: {
      description: "Fetch a single RBAC role by ID.",
      arguments: GetArgsSchema,
      execute: async (rawArgs, context) => {
        const args = GetArgsSchema.parse(rawArgs);
        const client: AxiomClient = clientFor(context.globalArgs, args._client);
        context.logger.info("Fetching role {id}", { id: args.id });
        const raw = await client.request<RawRole>({
          method: "GET",
          path: `/v2/rbac/roles/${encodeURIComponent(args.id)}`,
        });
        const handle = await context.writeResource(
          "role",
          `role-${slug(raw.id)}`,
          normalise(raw, new Date().toISOString()),
        );
        return { dataHandles: [handle] };
      },
    },
    update: {
      description:
        "Replace an existing RBAC role's configuration (name, members, capabilities).",
      arguments: UpdateArgsSchema,
      execute: async (rawArgs, context) => {
        const args = UpdateArgsSchema.parse(rawArgs);
        const client: AxiomClient = clientFor(context.globalArgs, args._client);
        context.logger.info("Updating role {id}", { id: args.id });
        const raw = await client.request<RawRole>({
          method: "PUT",
          path: `/v2/rbac/roles/${encodeURIComponent(args.id)}`,
          body: buildRoleBody(args),
        });
        const handle = await context.writeResource(
          "role",
          `role-${slug(raw.id)}`,
          normalise(raw, new Date().toISOString()),
        );
        return { dataHandles: [handle] };
      },
    },
    delete: {
      description:
        "Delete an RBAC role. Destructive — verify the ID before running.",
      arguments: DeleteArgsSchema,
      execute: async (rawArgs, context) => {
        const args = DeleteArgsSchema.parse(rawArgs);
        const client: AxiomClient = clientFor(context.globalArgs, args._client);
        context.logger.info("Deleting role {id}", { id: args.id });
        await client.request({
          method: "DELETE",
          path: `/v2/rbac/roles/${encodeURIComponent(args.id)}`,
        });
        return { dataHandles: [] };
      },
    },
  },
  checks: {
    "axiom-token-set": axiomTokenCheck(),
  },
} satisfies ModelDefinition<typeof GlobalArgsSchema>;
