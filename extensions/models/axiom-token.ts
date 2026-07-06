/**
 * `@john/axiom-token` — full CRUD lifecycle for Axiom API tokens, plus the
 * `regenerate` verb. Wraps the `/v2/tokens/*` endpoints.
 *
 * The actual token secret returned by `create` and `regenerate` is marked
 * `sensitive`, so swamp routes the value through the configured vault and only
 * a vault reference is persisted in the resource artifact.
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
    "Default dataset — unused by token methods, retained for cross-model consistency.",
  ),
  orgId: z.string().min(1).optional(),
});

/** Per-dataset capability map (`{ "<dataset>": { query: [...], ingest: [...] } }`). */
const DatasetCapabilitiesSchema = z.record(z.string(), z.unknown()).optional();

/** Per-view capability map (`{ "<view>": { query: [...], share: [...] } }`). */
const ViewCapabilitiesSchema = z.record(z.string(), z.unknown()).optional();

/** Org-wide capability map for tokens and roles. */
const OrgCapabilitiesSchema = z.object({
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
}).passthrough().optional();

/** Stored shape for a non-secret API token record (the metadata from `GET /v2/tokens`). */
const TokenSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string().optional(),
  expiresAt: z.string().nullable().optional(),
  samlAuthenticated: z.boolean().optional(),
  datasetCapabilities: DatasetCapabilitiesSchema,
  orgCapabilities: OrgCapabilitiesSchema,
  viewCapabilities: ViewCapabilitiesSchema,
  fetchedAt: z.string(),
}).passthrough();

/**
 * Stored shape for the response of `create` / `regenerate` — extends
 * {@link TokenSchema} with the secret token value, which is marked sensitive
 * so it is vaulted before persistence.
 */
const TokenWithSecretSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string().optional(),
  expiresAt: z.string().nullable().optional(),
  samlAuthenticated: z.boolean().optional(),
  datasetCapabilities: DatasetCapabilitiesSchema,
  orgCapabilities: OrgCapabilitiesSchema,
  viewCapabilities: ViewCapabilitiesSchema,
  /** The actual Axiom API token. Sensitive — swamp will vault this. */
  token: z.string().meta({ sensitive: true }),
  fetchedAt: z.string(),
}).passthrough();

const ListArgsSchema = z.object({
  _client: z.unknown().optional(),
});

const GetArgsSchema = z.object({
  id: z.string().min(1).describe("Token ID to fetch."),
  _client: z.unknown().optional(),
});

const CreateArgsSchema = z.object({
  name: z.string().min(1).describe("Human-readable token name."),
  description: z.string().optional(),
  expiresAt: z.string().nullable().optional().describe(
    "ISO-8601 expiration. Pass null/omit for non-expiring.",
  ),
  datasetCapabilities: z.record(z.string(), z.unknown()).optional(),
  orgCapabilities: z.record(z.string(), z.unknown()).optional(),
  viewCapabilities: z.record(z.string(), z.unknown()).optional(),
  _client: z.unknown().optional(),
});

const DeleteArgsSchema = z.object({
  id: z.string().min(1).describe("Token ID to delete."),
  _client: z.unknown().optional(),
});

const RegenerateArgsSchema = z.object({
  id: z.string().min(1).describe("Token ID to regenerate."),
  existingTokenExpiresAt: z.string().describe(
    "ISO-8601 time at which the existing token becomes invalid (grace period).",
  ),
  newTokenExpiresAt: z.string().nullable().optional().describe(
    "ISO-8601 expiration for the new token. Null/omitted means non-expiring.",
  ),
  _client: z.unknown().optional(),
});

/** Wire shape returned by `GET /v2/tokens` and `GET /v2/tokens/{id}`. */
interface RawToken {
  id: string;
  name: string;
  description?: string;
  expiresAt?: string | null;
  samlAuthenticated?: boolean;
  datasetCapabilities?: Record<string, unknown>;
  orgCapabilities?: Record<string, unknown>;
  viewCapabilities?: Record<string, unknown>;
}

/** Wire shape returned by `POST /v2/tokens` and `POST /v2/tokens/{id}/regenerate`. */
interface RawTokenWithSecret extends RawToken {
  /** The cleartext token value. */
  token?: string;
}

function normaliseToken(t: RawToken, fetchedAt: string) {
  return { ...t, fetchedAt };
}

function normaliseTokenWithSecret(
  t: RawTokenWithSecret,
  fetchedAt: string,
) {
  return { ...t, token: t.token ?? "", fetchedAt };
}

/**
 * The `@john/axiom-token` swamp model. `list` produces one `token` resource
 * per API token (factory pattern); `get` writes a single `token`;
 * `create` and `regenerate` write a `tokenWithSecret` whose `token` field is
 * routed through the configured vault.
 */
export const model = {
  type: "@john/axiom-token",
  version: "2026.05.26.1",
  globalArguments: GlobalArgsSchema,
  resources: {
    token: {
      description: "Axiom API token metadata (no secret value).",
      schema: TokenSchema,
      lifetime: "infinite",
      garbageCollection: 5,
    },
    tokenWithSecret: {
      description:
        "Axiom API token including the cleartext secret. Secret is vaulted.",
      schema: TokenWithSecretSchema,
      lifetime: "infinite",
      garbageCollection: 5,
    },
  },
  methods: {
    list: {
      description:
        "List every API token visible to AXIOM_TOKEN — one resource per token (factory).",
      arguments: ListArgsSchema,
      execute: async (rawArgs, context) => {
        const args = ListArgsSchema.parse(rawArgs);
        const client: AxiomClient = clientFor(context.globalArgs, args._client);
        context.logger.info("Listing Axiom API tokens");
        const raw = await client.request<RawToken[]>({
          method: "GET",
          path: "/v2/tokens",
        });
        const fetchedAt = new Date().toISOString();
        const handles = [];
        for (const t of raw) {
          const handle = await context.writeResource(
            "token",
            `token-${slug(t.id)}`,
            normaliseToken(t, fetchedAt),
          );
          handles.push(handle);
        }
        context.logger.info("Listed {count} tokens", { count: handles.length });
        return { dataHandles: handles };
      },
    },
    get: {
      description: "Fetch a single API token by ID.",
      arguments: GetArgsSchema,
      execute: async (rawArgs, context) => {
        const args = GetArgsSchema.parse(rawArgs);
        const client: AxiomClient = clientFor(context.globalArgs, args._client);
        context.logger.info("Fetching token {id}", { id: args.id });
        const raw = await client.request<RawToken>({
          method: "GET",
          path: `/v2/tokens/${encodeURIComponent(args.id)}`,
        });
        const handle = await context.writeResource(
          "token",
          `token-${slug(raw.id)}`,
          normaliseToken(raw, new Date().toISOString()),
        );
        return { dataHandles: [handle] };
      },
    },
    create: {
      description:
        "Create an API token. Response includes the cleartext token value, which is routed through the vault.",
      arguments: CreateArgsSchema,
      execute: async (rawArgs, context) => {
        const args = CreateArgsSchema.parse(rawArgs);
        const client: AxiomClient = clientFor(context.globalArgs, args._client);
        const body: Record<string, unknown> = { name: args.name };
        if (args.description !== undefined) body.description = args.description;
        if (args.expiresAt !== undefined) body.expiresAt = args.expiresAt;
        if (args.datasetCapabilities !== undefined) {
          body.datasetCapabilities = args.datasetCapabilities;
        }
        if (args.orgCapabilities !== undefined) {
          body.orgCapabilities = args.orgCapabilities;
        }
        if (args.viewCapabilities !== undefined) {
          body.viewCapabilities = args.viewCapabilities;
        }
        context.logger.info("Creating token {name}", { name: args.name });
        const raw = await client.request<RawTokenWithSecret>({
          method: "POST",
          path: "/v2/tokens",
          body,
        });
        const handle = await context.writeResource(
          "tokenWithSecret",
          `token-${slug(raw.id ?? args.name)}`,
          normaliseTokenWithSecret(raw, new Date().toISOString()),
        );
        return { dataHandles: [handle] };
      },
    },
    delete: {
      description:
        "Delete an API token. Destructive — verify the ID before running.",
      arguments: DeleteArgsSchema,
      execute: async (rawArgs, context) => {
        const args = DeleteArgsSchema.parse(rawArgs);
        const client: AxiomClient = clientFor(context.globalArgs, args._client);
        context.logger.info("Deleting token {id}", { id: args.id });
        await client.request({
          method: "DELETE",
          path: `/v2/tokens/${encodeURIComponent(args.id)}`,
        });
        return { dataHandles: [] };
      },
    },
    regenerate: {
      description:
        "Regenerate an API token. Returns a fresh secret value (vaulted) and grace-period metadata for the previous one.",
      arguments: RegenerateArgsSchema,
      execute: async (rawArgs, context) => {
        const args = RegenerateArgsSchema.parse(rawArgs);
        const client: AxiomClient = clientFor(context.globalArgs, args._client);
        const body: Record<string, unknown> = {
          existingTokenExpiresAt: args.existingTokenExpiresAt,
        };
        if (args.newTokenExpiresAt !== undefined) {
          body.newTokenExpiresAt = args.newTokenExpiresAt;
        }
        context.logger.info("Regenerating token {id}", { id: args.id });
        const raw = await client.request<RawTokenWithSecret>({
          method: "POST",
          path: `/v2/tokens/${encodeURIComponent(args.id)}/regenerate`,
          body,
        });
        const handle = await context.writeResource(
          "tokenWithSecret",
          `token-${slug(raw.id ?? args.id)}`,
          normaliseTokenWithSecret(raw, new Date().toISOString()),
        );
        return { dataHandles: [handle] };
      },
    },
  },
  checks: {
    "axiom-token-set": axiomTokenCheck(),
  },
} satisfies ModelDefinition<typeof GlobalArgsSchema>;
