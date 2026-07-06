/**
 * `@john/axiom-field` — read and update fields on an Axiom dataset. Wraps the
 * `/v2/datasets/{dataset}/fields` endpoints (list / get / update). Fields are
 * declared server-side by ingest and cannot be created or deleted via this
 * model; mutation is limited to per-field metadata (description, unit, hidden,
 * type).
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
    "Default dataset for list/get/update. Falls back to AXIOM_DATASET env var.",
  ),
  orgId: z.string().min(1).optional(),
});

/** Schema for a single Axiom dataset field — name + type are required, the rest is metadata. */
const DatasetFieldSchema = z.object({
  name: z.string(),
  type: z.string(),
  description: z.string().optional(),
  unit: z.string().optional(),
  hidden: z.boolean().optional(),
  dataset: z.string(),
  fetchedAt: z.string(),
}).passthrough();

const ListArgsSchema = z.object({
  dataset: z.string().min(1).optional(),
  _client: z.unknown().optional(),
});

const GetArgsSchema = z.object({
  dataset: z.string().min(1).optional(),
  fieldId: z.string().min(1).describe(
    "Field identifier (the field's name as returned by `list`).",
  ),
  _client: z.unknown().optional(),
});

const UpdateArgsSchema = z.object({
  dataset: z.string().min(1).optional(),
  fieldId: z.string().min(1).describe(
    "Field identifier (the field's name as returned by `list`).",
  ),
  name: z.string().min(1).describe(
    "Field name. Required by the API even on update.",
  ),
  type: z.string().min(1).describe(
    "Field type. Required by the API even on update.",
  ),
  description: z.string().optional(),
  unit: z.string().optional(),
  hidden: z.boolean().optional(),
  _client: z.unknown().optional(),
});

/** Raw DatasetField shape returned by the Axiom API. */
interface RawField {
  /** Field name (the field identifier). */
  name: string;
  /** Field type (`string`, `int`, `datetime`, …). */
  type: string;
  /** Human description set on the field. */
  description?: string;
  /** Display unit hint (e.g. `bytes`, `ms`). */
  unit?: string;
  /** Whether the field is hidden in the Axiom UI. */
  hidden?: boolean;
}

function normalise(f: RawField, dataset: string, fetchedAt: string) {
  return { ...f, dataset, fetchedAt };
}

/**
 * The `@john/axiom-field` swamp model. `list` writes one `field` resource per
 * dataset field (factory pattern). `get` / `update` write a single instance
 * keyed by `<dataset>-<name>`.
 */
export const model = {
  type: "@john/axiom-field",
  version: "2026.05.26.1",
  globalArguments: GlobalArgsSchema,
  resources: {
    field: {
      description: "An Axiom dataset field (column) record.",
      schema: DatasetFieldSchema,
      lifetime: "infinite",
      garbageCollection: 5,
    },
  },
  methods: {
    list: {
      description:
        "List every field on a dataset — one resource per field (factory).",
      arguments: ListArgsSchema,
      execute: async (rawArgs, context) => {
        const args = ListArgsSchema.parse(rawArgs);
        const dataset = resolveDataset(
          args.dataset,
          context.globalArgs.dataset,
        );
        const client: AxiomClient = clientFor(context.globalArgs, args._client);
        context.logger.info("Listing fields for dataset {dataset}", {
          dataset,
        });
        const raw = await client.request<RawField[]>({
          method: "GET",
          path: `/v2/datasets/${encodeURIComponent(dataset)}/fields`,
        });
        const fetchedAt = new Date().toISOString();
        const handles = [];
        for (const f of raw) {
          const handle = await context.writeResource(
            "field",
            `field-${slug(`${dataset}-${f.name}`)}`,
            normalise(f, dataset, fetchedAt),
          );
          handles.push(handle);
        }
        context.logger.info("Listed {count} fields", { count: handles.length });
        return { dataHandles: handles };
      },
    },
    get: {
      description: "Fetch a single field by id (its name) from a dataset.",
      arguments: GetArgsSchema,
      execute: async (rawArgs, context) => {
        const args = GetArgsSchema.parse(rawArgs);
        const dataset = resolveDataset(
          args.dataset,
          context.globalArgs.dataset,
        );
        const client: AxiomClient = clientFor(context.globalArgs, args._client);
        context.logger.info(
          "Fetching field {field} on dataset {dataset}",
          { field: args.fieldId, dataset },
        );
        const raw = await client.request<RawField>({
          method: "GET",
          path: `/v2/datasets/${encodeURIComponent(dataset)}/fields/${
            encodeURIComponent(args.fieldId)
          }`,
        });
        const handle = await context.writeResource(
          "field",
          `field-${slug(`${dataset}-${raw.name}`)}`,
          normalise(raw, dataset, new Date().toISOString()),
        );
        return { dataHandles: [handle] };
      },
    },
    update: {
      description:
        "Update mutable metadata (description, unit, hidden, type) on a single dataset field.",
      arguments: UpdateArgsSchema,
      execute: async (rawArgs, context) => {
        const args = UpdateArgsSchema.parse(rawArgs);
        const dataset = resolveDataset(
          args.dataset,
          context.globalArgs.dataset,
        );
        const client: AxiomClient = clientFor(context.globalArgs, args._client);
        const body: Record<string, unknown> = {
          name: args.name,
          type: args.type,
        };
        if (args.description !== undefined) body.description = args.description;
        if (args.unit !== undefined) body.unit = args.unit;
        if (args.hidden !== undefined) body.hidden = args.hidden;
        context.logger.info(
          "Updating field {field} on dataset {dataset}",
          { field: args.fieldId, dataset },
        );
        const raw = await client.request<RawField>({
          method: "PUT",
          path: `/v2/datasets/${encodeURIComponent(dataset)}/fields/${
            encodeURIComponent(args.fieldId)
          }`,
          body,
        });
        const handle = await context.writeResource(
          "field",
          `field-${slug(`${dataset}-${raw.name}`)}`,
          normalise(raw, dataset, new Date().toISOString()),
        );
        return { dataHandles: [handle] };
      },
    },
  },
  checks: {
    "axiom-token-set": axiomTokenCheck(),
  },
} satisfies ModelDefinition<typeof GlobalArgsSchema>;
