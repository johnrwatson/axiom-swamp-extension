/**
 * `@john/axiom-mapfield` — manage the map-field configuration of an Axiom
 * dataset. Wraps `/v2/datasets/{dataset}/mapfields[/{name}]` (list / create /
 * bulk replace / delete). Map fields tell Axiom which top-level event keys
 * should be indexed as map types — the API surface is per-dataset and uses the
 * field's name as its identifier.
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
    "Default dataset for all map-field methods. Falls back to AXIOM_DATASET env var.",
  ),
  orgId: z.string().min(1).optional(),
});

/** Schema for a single Axiom map field resource. */
const MapFieldSchema = z.object({
  name: z.string(),
  dataset: z.string(),
  fetchedAt: z.string(),
}).passthrough();

const ListArgsSchema = z.object({
  dataset: z.string().min(1).optional(),
  _client: z.unknown().optional(),
});

const CreateArgsSchema = z.object({
  dataset: z.string().min(1).optional(),
  name: z.string().min(1).describe("Name of the map field to create."),
  _client: z.unknown().optional(),
});

const UpdateAllArgsSchema = z.object({
  dataset: z.string().min(1).optional(),
  names: z.array(z.string().min(1)).describe(
    "Full replacement list of map-field names for the dataset.",
  ),
  _client: z.unknown().optional(),
});

const DeleteArgsSchema = z.object({
  dataset: z.string().min(1).optional(),
  name: z.string().min(1).describe("Name of the map field to delete."),
  _client: z.unknown().optional(),
});

/** Raw MapField shape returned by the Axiom API (`{ name: string }`). */
interface RawMapField {
  /** Name of the map field. */
  name: string;
}

function fanOutNames(
  names: string[],
  dataset: string,
  fetchedAt: string,
): Array<{ name: string; dataset: string; fetchedAt: string }> {
  return names.map((name) => ({ name, dataset, fetchedAt }));
}

/**
 * The `@john/axiom-mapfield` swamp model. `list` and `update-all` write one
 * `mapfield` resource per field (factory pattern). `create` writes a single
 * instance. `delete` removes the named field server-side and writes no
 * resources.
 */
export const model = {
  type: "@john/axiom-mapfield",
  version: "2026.05.26.1",
  globalArguments: GlobalArgsSchema,
  resources: {
    mapfield: {
      description: "An Axiom dataset map-field record.",
      schema: MapFieldSchema,
      lifetime: "infinite",
      garbageCollection: 5,
    },
  },
  methods: {
    list: {
      description:
        "List every map field on a dataset — one resource per field (factory).",
      arguments: ListArgsSchema,
      execute: async (rawArgs, context) => {
        const args = ListArgsSchema.parse(rawArgs);
        const dataset = resolveDataset(
          args.dataset,
          context.globalArgs.dataset,
        );
        const client: AxiomClient = clientFor(context.globalArgs, args._client);
        context.logger.info("Listing map fields for dataset {dataset}", {
          dataset,
        });
        const names = await client.request<string[]>({
          method: "GET",
          path: `/v2/datasets/${encodeURIComponent(dataset)}/mapfields`,
        });
        const fetchedAt = new Date().toISOString();
        const handles = [];
        for (const item of fanOutNames(names ?? [], dataset, fetchedAt)) {
          const handle = await context.writeResource(
            "mapfield",
            `mapfield-${slug(`${dataset}-${item.name}`)}`,
            item,
          );
          handles.push(handle);
        }
        context.logger.info("Listed {count} map fields", {
          count: handles.length,
        });
        return { dataHandles: handles };
      },
    },
    create: {
      description: "Create a new map field on a dataset.",
      arguments: CreateArgsSchema,
      execute: async (rawArgs, context) => {
        const args = CreateArgsSchema.parse(rawArgs);
        const dataset = resolveDataset(
          args.dataset,
          context.globalArgs.dataset,
        );
        const client: AxiomClient = clientFor(context.globalArgs, args._client);
        context.logger.info(
          "Creating map field {name} on dataset {dataset}",
          { name: args.name, dataset },
        );
        const raw = await client.request<RawMapField>({
          method: "POST",
          path: `/v2/datasets/${encodeURIComponent(dataset)}/mapfields`,
          body: { name: args.name },
        });
        const handle = await context.writeResource(
          "mapfield",
          `mapfield-${slug(`${dataset}-${raw.name}`)}`,
          { name: raw.name, dataset, fetchedAt: new Date().toISOString() },
        );
        return { dataHandles: [handle] };
      },
    },
    "update-all": {
      description:
        "Bulk replace the dataset's entire map-field list. Writes one resource per resulting field (factory).",
      arguments: UpdateAllArgsSchema,
      execute: async (rawArgs, context) => {
        const args = UpdateAllArgsSchema.parse(rawArgs);
        const dataset = resolveDataset(
          args.dataset,
          context.globalArgs.dataset,
        );
        const client: AxiomClient = clientFor(context.globalArgs, args._client);
        context.logger.info(
          "Replacing map fields on dataset {dataset} with {count} entries",
          { dataset, count: args.names.length },
        );
        const names = await client.request<string[]>({
          method: "PUT",
          path: `/v2/datasets/${encodeURIComponent(dataset)}/mapfields`,
          body: args.names,
        });
        const fetchedAt = new Date().toISOString();
        const handles = [];
        for (const item of fanOutNames(names ?? [], dataset, fetchedAt)) {
          const handle = await context.writeResource(
            "mapfield",
            `mapfield-${slug(`${dataset}-${item.name}`)}`,
            item,
          );
          handles.push(handle);
        }
        return { dataHandles: handles };
      },
    },
    delete: {
      description:
        "Delete a map field from a dataset by name. Destructive — confirm before running.",
      arguments: DeleteArgsSchema,
      execute: async (rawArgs, context) => {
        const args = DeleteArgsSchema.parse(rawArgs);
        const dataset = resolveDataset(
          args.dataset,
          context.globalArgs.dataset,
        );
        const client: AxiomClient = clientFor(context.globalArgs, args._client);
        context.logger.info(
          "Deleting map field {name} from dataset {dataset}",
          { name: args.name, dataset },
        );
        await client.request({
          method: "DELETE",
          path: `/v2/datasets/${encodeURIComponent(dataset)}/mapfields/${
            encodeURIComponent(args.name)
          }`,
        });
        return { dataHandles: [] };
      },
    },
  },
  checks: {
    "axiom-token-set": axiomTokenCheck(),
  },
} satisfies ModelDefinition<typeof GlobalArgsSchema>;
