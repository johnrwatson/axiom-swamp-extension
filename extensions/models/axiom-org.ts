/**
 * `@john/axiom-org` — list, create, fetch, and update Axiom organizations.
 * Wraps the `/v2/orgs/*` endpoints.
 *
 * Orgs are not deletable via the API — there is no `delete` method here.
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
    "Default dataset — unused by org methods, retained for cross-model consistency.",
  ),
  orgId: z.string().min(1).optional(),
});

/** Plan tiers exposed by the Axiom orgs API. */
const PlanSchema = z.enum([
  "personal",
  "teamMonthlyAws",
  "axiomCloud",
  "teamPlus",
  "enterprise",
  "comped",
  "accelerator",
]);

/** Payment status enum exposed by the Axiom orgs API. */
const PaymentStatusSchema = z.enum(["na", "failed", "success", "blocked"]);

/** Persisted org record. */
const OrgSchema = z.object({
  id: z.string(),
  name: z.string(),
  plan: PlanSchema,
  planCreated: z.string(),
  lastUsageSync: z.string(),
  paymentStatus: PaymentStatusSchema,
  license: z.unknown(),
  primaryEmail: z.string(),
  defaultEdgeDeployment: z.string().optional(),
  firstFailedPayment: z.string().optional(),
  metaCreated: z.string().optional(),
  metaModified: z.string().optional(),
  metaVersion: z.string().optional(),
  role: z.string().optional(),
  fetchedAt: z.string(),
}).passthrough();

const ListArgsSchema = z.object({
  _client: z.unknown().optional(),
});

const GetArgsSchema = z.object({
  id: z.string().min(1).describe("Org ID to fetch."),
  _client: z.unknown().optional(),
});

const CreateArgsSchema = z.object({
  name: z.string().min(1).describe("Name of the new organization."),
  edgeDeployment: z.string().optional().describe(
    "Optional default edge deployment for the org.",
  ),
  _client: z.unknown().optional(),
});

const UpdateArgsSchema = z.object({
  id: z.string().min(1).describe("Org ID to update."),
  name: z.string().min(1).describe("Updated organization name."),
  _client: z.unknown().optional(),
});

/** Wire shape returned by the org endpoints. */
interface RawOrg {
  id: string;
  name: string;
  plan: string;
  planCreated: string;
  lastUsageSync: string;
  paymentStatus: string;
  license: unknown;
  primaryEmail: string;
  defaultEdgeDeployment?: string;
  firstFailedPayment?: string;
  metaCreated?: string;
  metaModified?: string;
  metaVersion?: string;
  role?: string;
}

function normalise(o: RawOrg, fetchedAt: string) {
  return { ...o, fetchedAt };
}

/**
 * The `@john/axiom-org` swamp model. `list` produces one `org` resource per
 * organization (factory); `get`/`create`/`update` write a single instance
 * keyed by org ID.
 */
export const model = {
  type: "@john/axiom-org",
  version: "2026.05.26.1",
  globalArguments: GlobalArgsSchema,
  resources: {
    org: {
      description: "An Axiom organization record.",
      schema: OrgSchema,
      lifetime: "infinite",
      garbageCollection: 5,
    },
  },
  methods: {
    list: {
      description:
        "List every organization visible to AXIOM_TOKEN — one resource per org (factory).",
      arguments: ListArgsSchema,
      execute: async (rawArgs, context) => {
        const args = ListArgsSchema.parse(rawArgs);
        const client: AxiomClient = clientFor(context.globalArgs, args._client);
        context.logger.info("Listing Axiom organizations");
        const raw = await client.request<RawOrg[]>({
          method: "GET",
          path: "/v2/orgs",
        });
        const fetchedAt = new Date().toISOString();
        const handles = [];
        for (const o of raw) {
          const handle = await context.writeResource(
            "org",
            `org-${slug(o.id)}`,
            normalise(o, fetchedAt),
          );
          handles.push(handle);
        }
        context.logger.info("Listed {count} orgs", { count: handles.length });
        return { dataHandles: handles };
      },
    },
    create: {
      description: "Create a new organization.",
      arguments: CreateArgsSchema,
      execute: async (rawArgs, context) => {
        const args = CreateArgsSchema.parse(rawArgs);
        const client: AxiomClient = clientFor(context.globalArgs, args._client);
        const body: Record<string, unknown> = { name: args.name };
        if (args.edgeDeployment !== undefined) {
          body.edgeDeployment = args.edgeDeployment;
        }
        context.logger.info("Creating org {name}", { name: args.name });
        const raw = await client.request<RawOrg>({
          method: "POST",
          path: "/v2/orgs",
          body,
        });
        const handle = await context.writeResource(
          "org",
          `org-${slug(raw.id)}`,
          normalise(raw, new Date().toISOString()),
        );
        return { dataHandles: [handle] };
      },
    },
    get: {
      description: "Fetch a single organization by ID.",
      arguments: GetArgsSchema,
      execute: async (rawArgs, context) => {
        const args = GetArgsSchema.parse(rawArgs);
        const client: AxiomClient = clientFor(context.globalArgs, args._client);
        context.logger.info("Fetching org {id}", { id: args.id });
        const raw = await client.request<RawOrg>({
          method: "GET",
          path: `/v2/orgs/${encodeURIComponent(args.id)}`,
        });
        const handle = await context.writeResource(
          "org",
          `org-${slug(raw.id)}`,
          normalise(raw, new Date().toISOString()),
        );
        return { dataHandles: [handle] };
      },
    },
    update: {
      description: "Update the name of an existing organization.",
      arguments: UpdateArgsSchema,
      execute: async (rawArgs, context) => {
        const args = UpdateArgsSchema.parse(rawArgs);
        const client: AxiomClient = clientFor(context.globalArgs, args._client);
        context.logger.info("Updating org {id}", { id: args.id });
        const raw = await client.request<RawOrg>({
          method: "PUT",
          path: `/v2/orgs/${encodeURIComponent(args.id)}`,
          body: { name: args.name },
        });
        const handle = await context.writeResource(
          "org",
          `org-${slug(raw.id)}`,
          normalise(raw, new Date().toISOString()),
        );
        return { dataHandles: [handle] };
      },
    },
  },
  checks: {
    "axiom-token-set": axiomTokenCheck(),
  },
} satisfies ModelDefinition<typeof GlobalArgsSchema>;
