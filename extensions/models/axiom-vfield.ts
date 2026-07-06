/**
 * `@john/axiom-vfield` — full CRUD lifecycle for Axiom virtual fields. Wraps
 * `/v2/vfields[/{id}]`. Virtual fields are derived expressions evaluated at
 * query time and are addressed by their server-issued `id`, so this model is
 * dataset-agnostic for `get`/`update`/`delete`; `list` still scopes by
 * `dataset` because the API requires it as a query parameter.
 *
 * @module
 */

import { z } from "npm:zod@4";
import type { ModelDefinition } from "jsr:@systeminit/swamp-testing@0.20260525.18";
import { type AxiomClient } from "./_lib/client.ts";
import {
  axiomTokenCheck,
  clientFor,
  resolveDataset,
  slug,
} from "./_lib/util.ts";

/** Global arguments accepted by every method on this model. */
const GlobalArgsSchema = z.object({
  apiUrl: z.string().url().default("https://api.axiom.co").describe(
    "Axiom API base URL. Override for self-hosted or staging endpoints.",
  ),
  dataset: z.string().min(1).optional().describe(
    "Default dataset for `list` and `create`. Falls back to AXIOM_DATASET env var.",
  ),
  orgId: z.string().min(1).optional(),
});

/** Schema for a single Axiom virtual field, as returned by the API. */
const VirtualFieldSchema = z.object({
  id: z.string(),
  dataset: z.string(),
  name: z.string(),
  expression: z.string(),
  description: z.string().optional(),
  type: z.string().optional(),
  unit: z.string().optional(),
  fetchedAt: z.string(),
}).passthrough();

const ListArgsSchema = z.object({
  dataset: z.string().min(1).optional(),
  _client: z.unknown().optional(),
});

const CreateArgsSchema = z.object({
  dataset: z.string().min(1).optional(),
  name: z.string().min(1).describe("Display name of the virtual field."),
  expression: z.string().min(1).describe(
    "APL expression that derives the field's value.",
  ),
  description: z.string().optional(),
  type: z.string().optional(),
  unit: z.string().optional(),
  _client: z.unknown().optional(),
});

const GetArgsSchema = z.object({
  id: z.string().min(1).describe("Server-issued virtual-field id."),
  _client: z.unknown().optional(),
});

const UpdateArgsSchema = z.object({
  id: z.string().min(1).describe("Server-issued virtual-field id."),
  dataset: z.string().min(1).describe(
    "Dataset the virtual field belongs to. Required by the API on update.",
  ),
  name: z.string().min(1).describe("Display name of the virtual field."),
  expression: z.string().min(1).describe(
    "APL expression that derives the field's value.",
  ),
  description: z.string().optional(),
  type: z.string().optional(),
  unit: z.string().optional(),
  _client: z.unknown().optional(),
});

const DeleteArgsSchema = z.object({
  id: z.string().min(1).describe("Server-issued virtual-field id."),
  _client: z.unknown().optional(),
});

/** Raw VirtualFieldWithId shape returned by the Axiom API. */
interface RawVirtualField {
  /** Server-issued virtual-field id. */
  id: string;
  /** Dataset the virtual field belongs to. */
  dataset: string;
  /** Display name of the virtual field. */
  name: string;
  /** APL expression that derives the field's value. */
  expression: string;
  /** Human description. */
  description?: string;
  /** Optional value type hint. */
  type?: string;
  /** Optional display unit. */
  unit?: string;
}

function normalise(v: RawVirtualField, fetchedAt: string) {
  return { ...v, fetchedAt };
}

/**
 * The `@john/axiom-vfield` swamp model. `list` writes one `vfield` resource per
 * virtual field (factory pattern). `get` / `create` / `update` write a single
 * instance keyed by id; `delete` writes none.
 */
export const model = {
  type: "@john/axiom-vfield",
  version: "2026.05.26.1",
  globalArguments: GlobalArgsSchema,
  resources: {
    vfield: {
      description: "An Axiom virtual-field (derived expression) record.",
      schema: VirtualFieldSchema,
      lifetime: "infinite",
      garbageCollection: 5,
    },
  },
  methods: {
    list: {
      description:
        "List every virtual field for a dataset — one resource per field (factory).",
      arguments: ListArgsSchema,
      execute: async (rawArgs, context) => {
        const args = ListArgsSchema.parse(rawArgs);
        const dataset = resolveDataset(
          args.dataset,
          context.globalArgs.dataset,
        );
        const client: AxiomClient = clientFor(context.globalArgs, args._client);
        context.logger.info("Listing virtual fields for dataset {dataset}", {
          dataset,
        });
        const raw = await client.request<RawVirtualField[]>({
          method: "GET",
          path: `/v2/vfields?dataset=${encodeURIComponent(dataset)}`,
        });
        const fetchedAt = new Date().toISOString();
        const handles = [];
        for (const v of raw ?? []) {
          const handle = await context.writeResource(
            "vfield",
            `vfield-${slug(v.id)}`,
            normalise(v, fetchedAt),
          );
          handles.push(handle);
        }
        context.logger.info("Listed {count} virtual fields", {
          count: handles.length,
        });
        return { dataHandles: handles };
      },
    },
    create: {
      description: "Create a new virtual field on a dataset.",
      arguments: CreateArgsSchema,
      execute: async (rawArgs, context) => {
        const args = CreateArgsSchema.parse(rawArgs);
        const dataset = resolveDataset(
          args.dataset,
          context.globalArgs.dataset,
        );
        const client: AxiomClient = clientFor(context.globalArgs, args._client);
        const body: Record<string, unknown> = {
          dataset,
          name: args.name,
          expression: args.expression,
        };
        if (args.description !== undefined) body.description = args.description;
        if (args.type !== undefined) body.type = args.type;
        if (args.unit !== undefined) body.unit = args.unit;
        context.logger.info(
          "Creating virtual field {name} on dataset {dataset}",
          { name: args.name, dataset },
        );
        const raw = await client.request<RawVirtualField>({
          method: "POST",
          path: "/v2/vfields",
          body,
        });
        const handle = await context.writeResource(
          "vfield",
          `vfield-${slug(raw.id)}`,
          normalise(raw, new Date().toISOString()),
        );
        return { dataHandles: [handle] };
      },
    },
    get: {
      description: "Fetch a single virtual field by id.",
      arguments: GetArgsSchema,
      execute: async (rawArgs, context) => {
        const args = GetArgsSchema.parse(rawArgs);
        const client: AxiomClient = clientFor(context.globalArgs, args._client);
        context.logger.info("Fetching virtual field {id}", { id: args.id });
        const raw = await client.request<RawVirtualField>({
          method: "GET",
          path: `/v2/vfields/${encodeURIComponent(args.id)}`,
        });
        const handle = await context.writeResource(
          "vfield",
          `vfield-${slug(raw.id)}`,
          normalise(raw, new Date().toISOString()),
        );
        return { dataHandles: [handle] };
      },
    },
    update: {
      description:
        "Update an existing virtual field's expression and metadata.",
      arguments: UpdateArgsSchema,
      execute: async (rawArgs, context) => {
        const args = UpdateArgsSchema.parse(rawArgs);
        const client: AxiomClient = clientFor(context.globalArgs, args._client);
        const body: Record<string, unknown> = {
          dataset: args.dataset,
          name: args.name,
          expression: args.expression,
        };
        if (args.description !== undefined) body.description = args.description;
        if (args.type !== undefined) body.type = args.type;
        if (args.unit !== undefined) body.unit = args.unit;
        context.logger.info("Updating virtual field {id}", { id: args.id });
        const raw = await client.request<RawVirtualField>({
          method: "PUT",
          path: `/v2/vfields/${encodeURIComponent(args.id)}`,
          body,
        });
        const handle = await context.writeResource(
          "vfield",
          `vfield-${slug(raw.id)}`,
          normalise(raw, new Date().toISOString()),
        );
        return { dataHandles: [handle] };
      },
    },
    delete: {
      description:
        "Delete a virtual field by id. Destructive — confirm before running.",
      arguments: DeleteArgsSchema,
      execute: async (rawArgs, context) => {
        const args = DeleteArgsSchema.parse(rawArgs);
        const client: AxiomClient = clientFor(context.globalArgs, args._client);
        context.logger.info("Deleting virtual field {id}", { id: args.id });
        await client.request({
          method: "DELETE",
          path: `/v2/vfields/${encodeURIComponent(args.id)}`,
        });
        return { dataHandles: [] };
      },
    },
  },
  checks: {
    "axiom-token-set": axiomTokenCheck(),
  },
} satisfies ModelDefinition<typeof GlobalArgsSchema>;
