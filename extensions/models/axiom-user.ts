/**
 * `@john/axiom-user` — manage users in an Axiom organization, plus the
 * current-user (`whoami` / `update-current`) endpoints. Wraps `/v2/users/*`
 * and `/v2/user`.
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
    "Default dataset — unused by user methods, retained for cross-model consistency.",
  ),
  orgId: z.string().min(1).optional(),
});

/** Detailed information about a user's role (`UserDetailsRole`). */
const UserDetailsRoleSchema = z.object({
  id: z.string(),
  name: z.string(),
}).passthrough();

/** Persisted user record. */
const UserSchema = z.object({
  id: z.string(),
  name: z.string(),
  email: z.string(),
  role: UserDetailsRoleSchema,
  fetchedAt: z.string(),
}).passthrough();

const ListArgsSchema = z.object({
  _client: z.unknown().optional(),
});

const GetArgsSchema = z.object({
  id: z.string().min(1).describe("User ID to fetch."),
  _client: z.unknown().optional(),
});

const CreateArgsSchema = z.object({
  name: z.string().min(1).describe("Full name of the new user."),
  email: z.string().min(1).describe("Email address of the new user."),
  role: z.string().min(1).describe(
    'Role identifier to assign (e.g. "member", "admin").',
  ),
  _client: z.unknown().optional(),
});

const RemoveFromOrgArgsSchema = z.object({
  id: z.string().min(1).describe("User ID to remove from the organization."),
  _client: z.unknown().optional(),
});

const UpdateRoleArgsSchema = z.object({
  id: z.string().min(1).describe("User ID whose role is being updated."),
  role: z.string().min(1).describe("New role identifier."),
  _client: z.unknown().optional(),
});

const WhoamiArgsSchema = z.object({
  _client: z.unknown().optional(),
});

const UpdateCurrentArgsSchema = z.object({
  name: z.string().min(1).describe("New name for the current user."),
  _client: z.unknown().optional(),
});

/** Wire shape returned by the user endpoints. */
interface RawUser {
  id: string;
  name: string;
  email: string;
  role: { id: string; name: string } & Record<string, unknown>;
}

function normalise(u: RawUser, fetchedAt: string) {
  return { ...u, fetchedAt };
}

/**
 * The `@john/axiom-user` swamp model. `list` produces one `user` resource per
 * org member (factory); single-user methods write one `user` instance keyed by
 * ID; `whoami`/`update-current` write a singleton `user-current` instance.
 */
export const model = {
  type: "@john/axiom-user",
  version: "2026.05.26.1",
  globalArguments: GlobalArgsSchema,
  resources: {
    user: {
      description: "An Axiom user record.",
      schema: UserSchema,
      lifetime: "infinite",
      garbageCollection: 5,
    },
  },
  methods: {
    list: {
      description:
        "List every user in the organization — one resource per user (factory).",
      arguments: ListArgsSchema,
      execute: async (rawArgs, context) => {
        const args = ListArgsSchema.parse(rawArgs);
        const client: AxiomClient = clientFor(context.globalArgs, args._client);
        context.logger.info("Listing Axiom users");
        const raw = await client.request<RawUser[]>({
          method: "GET",
          path: "/v2/users",
        });
        const fetchedAt = new Date().toISOString();
        const handles = [];
        for (const u of raw) {
          const handle = await context.writeResource(
            "user",
            `user-${slug(u.id)}`,
            normalise(u, fetchedAt),
          );
          handles.push(handle);
        }
        context.logger.info("Listed {count} users", { count: handles.length });
        return { dataHandles: handles };
      },
    },
    create: {
      description: "Create a new user in the organization.",
      arguments: CreateArgsSchema,
      execute: async (rawArgs, context) => {
        const args = CreateArgsSchema.parse(rawArgs);
        const client: AxiomClient = clientFor(context.globalArgs, args._client);
        context.logger.info("Creating user {email}", { email: args.email });
        const raw = await client.request<RawUser>({
          method: "POST",
          path: "/v2/users",
          body: { name: args.name, email: args.email, role: args.role },
        });
        const handle = await context.writeResource(
          "user",
          `user-${slug(raw.id)}`,
          normalise(raw, new Date().toISOString()),
        );
        return { dataHandles: [handle] };
      },
    },
    get: {
      description: "Fetch a single user by ID.",
      arguments: GetArgsSchema,
      execute: async (rawArgs, context) => {
        const args = GetArgsSchema.parse(rawArgs);
        const client: AxiomClient = clientFor(context.globalArgs, args._client);
        context.logger.info("Fetching user {id}", { id: args.id });
        const raw = await client.request<RawUser>({
          method: "GET",
          path: `/v2/users/${encodeURIComponent(args.id)}`,
        });
        const handle = await context.writeResource(
          "user",
          `user-${slug(raw.id)}`,
          normalise(raw, new Date().toISOString()),
        );
        return { dataHandles: [handle] };
      },
    },
    "remove-from-org": {
      description:
        "Remove a user from the organization. Destructive — verify the ID before running.",
      arguments: RemoveFromOrgArgsSchema,
      execute: async (rawArgs, context) => {
        const args = RemoveFromOrgArgsSchema.parse(rawArgs);
        const client: AxiomClient = clientFor(context.globalArgs, args._client);
        context.logger.info("Removing user {id} from org", { id: args.id });
        await client.request({
          method: "DELETE",
          path: `/v2/users/${encodeURIComponent(args.id)}`,
        });
        return { dataHandles: [] };
      },
    },
    "update-role": {
      description: "Update a user's role within the organization.",
      arguments: UpdateRoleArgsSchema,
      execute: async (rawArgs, context) => {
        const args = UpdateRoleArgsSchema.parse(rawArgs);
        const client: AxiomClient = clientFor(context.globalArgs, args._client);
        context.logger.info(
          "Updating user {id} role to {role}",
          { id: args.id, role: args.role },
        );
        const raw = await client.request<RawUser>({
          method: "PUT",
          path: `/v2/users/${encodeURIComponent(args.id)}/role`,
          body: { role: args.role },
        });
        const handle = await context.writeResource(
          "user",
          `user-${slug(raw.id)}`,
          normalise(raw, new Date().toISOString()),
        );
        return { dataHandles: [handle] };
      },
    },
    whoami: {
      description:
        "Fetch the user record associated with AXIOM_TOKEN. Writes the singleton `user-current` instance.",
      arguments: WhoamiArgsSchema,
      execute: async (rawArgs, context) => {
        const args = WhoamiArgsSchema.parse(rawArgs);
        const client: AxiomClient = clientFor(context.globalArgs, args._client);
        context.logger.info("Fetching current user");
        const raw = await client.request<RawUser>({
          method: "GET",
          path: "/v2/user",
        });
        const handle = await context.writeResource(
          "user",
          "user-current",
          normalise(raw, new Date().toISOString()),
        );
        return { dataHandles: [handle] };
      },
    },
    "update-current": {
      description:
        "Update the current user's name. Writes the singleton `user-current` instance.",
      arguments: UpdateCurrentArgsSchema,
      execute: async (rawArgs, context) => {
        const args = UpdateCurrentArgsSchema.parse(rawArgs);
        const client: AxiomClient = clientFor(context.globalArgs, args._client);
        context.logger.info("Updating current user");
        const raw = await client.request<RawUser>({
          method: "PUT",
          path: "/v2/user",
          body: { name: args.name },
        });
        const handle = await context.writeResource(
          "user",
          "user-current",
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
