/**
 * `@john/axiom-notifier` — full CRUD lifecycle for Axiom notifiers (Slack,
 * email, PagerDuty, webhook, etc.). Wraps the `/v2/notifiers/*` endpoints.
 *
 * The Axiom `Notifier` payload nests channel-specific settings under a
 * `properties` object whose shape varies by channel (slack/email/pagerduty/
 * opsgenie/discord/customWebhook/...). Rather than modelling each variant as
 * a discriminated union, this model takes a free-form `type` discriminator
 * plus a `config` record and assembles `{ name, properties: { [type]: config } }`
 * for the API.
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
    "Default dataset — unused by notifier methods, retained for cross-model consistency.",
  ),
  orgId: z.string().min(1).optional().describe(
    "Organization ID for personal-token requests in multi-org accounts.",
  ),
});

const NotifierSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string().nullable().optional(),
  disabledUntil: z.string().nullable().optional(),
  createdAt: z.string().nullable().optional(),
  createdBy: z.string().nullable().optional(),
  updatedAt: z.string().nullable().optional(),
  properties: z.record(z.string(), z.unknown()).optional(),
  fetchedAt: z.string(),
}).passthrough();

const ListArgsSchema = z.object({
  _client: z.unknown().optional(),
});

const GetArgsSchema = z.object({
  id: z.string().min(1).describe(
    "Notifier identifier (e.g. `notify_slack_prod`).",
  ),
  _client: z.unknown().optional(),
});

const CreateArgsSchema = z.object({
  name: z.string().min(1).describe("Human-readable notifier name."),
  type: z.string().min(1).describe(
    "Channel discriminator — one of `slack`, `email`, `pagerduty`, `opsgenie`, `discord`, `discordWebhook`, `microsoftTeams`, `webhook`, `customWebhook`. Becomes the key under `properties`.",
  ),
  config: z.record(z.string(), z.unknown()).default({}).describe(
    "Channel-specific configuration object (e.g. `{ url: '…' }` for slack).",
  ),
  disabledUntil: z.string().optional(),
  _client: z.unknown().optional(),
});

const UpdateArgsSchema = z.object({
  id: z.string().min(1).describe("Notifier identifier to update."),
  name: z.string().min(1).describe(
    "Notifier name (required by the API on PUT).",
  ),
  type: z.string().min(1).describe(
    "Channel discriminator (required on PUT so the correct `properties.<type>` key is sent).",
  ),
  config: z.record(z.string(), z.unknown()).default({}).describe(
    "Channel-specific configuration object that replaces the existing settings.",
  ),
  disabledUntil: z.string().optional(),
  _client: z.unknown().optional(),
});

const DeleteArgsSchema = z.object({
  id: z.string().min(1).describe("Notifier identifier to delete. Destructive."),
  _client: z.unknown().optional(),
});

/**
 * Raw notifier record returned by the Axiom REST API. The Zod schema is
 * `.passthrough()` so unknown fields are preserved; this interface just types
 * the well-known properties we routinely access.
 */
interface RawNotifier {
  /** Notifier identifier. */
  id: string;
  /** Notifier name. */
  name: string;
  /** Channel-specific configuration block keyed by channel name. */
  properties?: Record<string, unknown>;
  /** Other fields preserved verbatim. */
  [key: string]: unknown;
}

function normaliseNotifier(n: RawNotifier, fetchedAt: string) {
  return { ...n, fetchedAt };
}

function buildNotifierBody(
  args: {
    name: string;
    type: string;
    config: Record<string, unknown>;
    disabledUntil?: string;
  },
): Record<string, unknown> {
  const body: Record<string, unknown> = {
    name: args.name,
    properties: { [args.type]: args.config },
  };
  if (args.disabledUntil !== undefined) body.disabledUntil = args.disabledUntil;
  return body;
}

/**
 * The `@john/axiom-notifier` swamp model. `list` is a factory writing one
 * `notifier` resource per Axiom notifier; `get`/`create`/`update` write a
 * single keyed instance.
 */
export const model = {
  type: "@john/axiom-notifier",
  version: "2026.05.26.1",
  globalArguments: GlobalArgsSchema,
  resources: {
    notifier: {
      description: "An Axiom notifier configuration.",
      schema: NotifierSchema,
      lifetime: "infinite",
      garbageCollection: 5,
    },
  },
  methods: {
    list: {
      description:
        "List every notifier visible to AXIOM_TOKEN — one resource per notifier (factory).",
      arguments: ListArgsSchema,
      execute: async (rawArgs, context) => {
        const args = ListArgsSchema.parse(rawArgs);
        const client: AxiomClient = clientFor(context.globalArgs, args._client);
        context.logger.info("Listing Axiom notifiers");
        const raw = await client.request<RawNotifier[]>({
          method: "GET",
          path: "/v2/notifiers",
        });
        const fetchedAt = new Date().toISOString();
        const handles = [];
        for (const n of raw) {
          const handle = await context.writeResource(
            "notifier",
            `notifier-${slug(n.id)}`,
            normaliseNotifier(n, fetchedAt),
          );
          handles.push(handle);
        }
        context.logger.info("Listed {count} notifiers", {
          count: handles.length,
        });
        return { dataHandles: handles };
      },
    },
    get: {
      description: "Fetch one notifier by id.",
      arguments: GetArgsSchema,
      execute: async (rawArgs, context) => {
        const args = GetArgsSchema.parse(rawArgs);
        const client: AxiomClient = clientFor(context.globalArgs, args._client);
        context.logger.info("Fetching notifier {id}", { id: args.id });
        const raw = await client.request<RawNotifier>({
          method: "GET",
          path: `/v2/notifiers/${encodeURIComponent(args.id)}`,
        });
        const handle = await context.writeResource(
          "notifier",
          `notifier-${slug(raw.id)}`,
          normaliseNotifier(raw, new Date().toISOString()),
        );
        return { dataHandles: [handle] };
      },
    },
    create: {
      description: "Create a new notifier for the given channel `type`.",
      arguments: CreateArgsSchema,
      execute: async (rawArgs, context) => {
        const args = CreateArgsSchema.parse(rawArgs);
        const client: AxiomClient = clientFor(context.globalArgs, args._client);
        const body = buildNotifierBody(args);
        context.logger.info(
          "Creating notifier {name} (type={type})",
          { name: args.name, type: args.type },
        );
        const raw = await client.request<RawNotifier>({
          method: "POST",
          path: "/v2/notifiers",
          body,
        });
        const handle = await context.writeResource(
          "notifier",
          `notifier-${slug(raw.id)}`,
          normaliseNotifier(raw, new Date().toISOString()),
        );
        return { dataHandles: [handle] };
      },
    },
    update: {
      description:
        "Replace a notifier's configuration. `name` and `type` are required by the API.",
      arguments: UpdateArgsSchema,
      execute: async (rawArgs, context) => {
        const args = UpdateArgsSchema.parse(rawArgs);
        const client: AxiomClient = clientFor(context.globalArgs, args._client);
        const body = buildNotifierBody(args);
        context.logger.info("Updating notifier {id}", { id: args.id });
        const raw = await client.request<RawNotifier>({
          method: "PUT",
          path: `/v2/notifiers/${encodeURIComponent(args.id)}`,
          body,
        });
        const handle = await context.writeResource(
          "notifier",
          `notifier-${slug(raw.id)}`,
          normaliseNotifier(raw, new Date().toISOString()),
        );
        return { dataHandles: [handle] };
      },
    },
    delete: {
      description: "Delete a notifier. Destructive — confirm before running.",
      arguments: DeleteArgsSchema,
      execute: async (rawArgs, context) => {
        const args = DeleteArgsSchema.parse(rawArgs);
        const client: AxiomClient = clientFor(context.globalArgs, args._client);
        context.logger.info("Deleting notifier {id}", { id: args.id });
        await client.request({
          method: "DELETE",
          path: `/v2/notifiers/${encodeURIComponent(args.id)}`,
        });
        return { dataHandles: [] };
      },
    },
  },
  checks: {
    "axiom-token-set": axiomTokenCheck(),
  },
} satisfies ModelDefinition<typeof GlobalArgsSchema>;
