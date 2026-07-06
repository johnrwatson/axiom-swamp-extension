/**
 * `@john/axiom-dataset` — full CRUD lifecycle for Axiom datasets, plus the
 * `trim` and `vacuum` maintenance verbs. Wraps the `/v2/datasets/*` endpoints.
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

const GlobalArgsSchema = z.object({
  apiUrl: z.string().url().default("https://api.axiom.co").describe(
    "Axiom API base URL. Override for self-hosted or staging endpoints.",
  ),
  dataset: z.string().min(1).optional().describe(
    "Default dataset for get/update/delete/trim/vacuum. Falls back to AXIOM_DATASET env var.",
  ),
  orgId: z.string().min(1).optional(),
});

const DatasetKindSchema = z.enum([
  "axiom:events:v1",
  "otel:logs:v1",
  "otel:metrics:v1",
  "otel:traces:v1",
]);

const DatasetSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string().nullable().optional(),
  who: z.string().nullable().optional(),
  kind: DatasetKindSchema.optional(),
  created: z.string().nullable().optional(),
  updatedAt: z.string().nullable().optional(),
  canWrite: z.boolean().optional(),
  edgeDeployment: z.string().nullable().optional(),
  mapFields: z.array(z.string()).optional(),
  retentionDays: z.number().int().optional(),
  useRetentionPeriod: z.boolean().optional(),
  fetchedAt: z.string(),
}).passthrough();

const TrimResultSchema = z.object({
  dataset: z.string(),
  maxDuration: z.string(),
  trimmedAt: z.string(),
}).passthrough();

const VacuumResultSchema = z.object({
  dataset: z.string(),
  vacuumedAt: z.string(),
}).passthrough();

const ListArgsSchema = z.object({
  _client: z.unknown().optional(),
});

const GetArgsSchema = z.object({
  dataset: z.string().min(1).optional(),
  _client: z.unknown().optional(),
});

const CreateArgsSchema = z.object({
  name: z.string().min(1).describe("Unique dataset name."),
  description: z.string().optional(),
  kind: DatasetKindSchema.optional().describe(
    "Dataset kind. Defaults server-side to axiom:events:v1.",
  ),
  retentionDays: z.number().int().min(0).optional(),
  useRetentionPeriod: z.boolean().optional(),
  edgeDeployment: z.string().optional(),
  _client: z.unknown().optional(),
});

const UpdateArgsSchema = z.object({
  dataset: z.string().min(1).optional(),
  description: z.string().optional(),
  retentionDays: z.number().int().min(0).optional(),
  useRetentionPeriod: z.boolean().optional(),
  _client: z.unknown().optional(),
});

const DeleteArgsSchema = z.object({
  dataset: z.string().min(1).optional(),
  _client: z.unknown().optional(),
});

const TrimArgsSchema = z.object({
  dataset: z.string().min(1).optional(),
  maxDuration: z.string().min(1).describe(
    'Compact duration string accepted by Axiom (e.g. "1h", "24h", "7d"). Data older than this is trimmed.',
  ),
  _client: z.unknown().optional(),
});

const VacuumArgsSchema = z.object({
  dataset: z.string().min(1).optional(),
  _client: z.unknown().optional(),
});

interface RawDataset {
  id: string;
  name: string;
  description?: string | null;
  who?: string | null;
  kind?: string;
  created?: string | null;
  updatedAt?: string | null;
  canWrite?: boolean;
  edgeDeployment?: string | null;
  mapFields?: string[];
  retentionDays?: number;
  useRetentionPeriod?: boolean;
}

function normalise(d: RawDataset, fetchedAt: string) {
  return { ...d, fetchedAt };
}

async function fetchDataset(
  client: AxiomClient,
  dataset: string,
): Promise<RawDataset> {
  return await client.request<RawDataset>({
    method: "GET",
    path: `/v2/datasets/${encodeURIComponent(dataset)}`,
  });
}

/**
 * The `@john/axiom-dataset` swamp model. Each `list` execution writes one
 * `dataset` resource per Axiom dataset (factory pattern); `get`/`create`/
 * `update` write a single instance keyed by dataset name.
 */
export const model = {
  type: "@john/axiom-dataset",
  version: "2026.05.26.1",
  globalArguments: GlobalArgsSchema,
  resources: {
    dataset: {
      description: "An Axiom dataset record.",
      schema: DatasetSchema,
      lifetime: "infinite",
      garbageCollection: 5,
    },
    trim: {
      description: "Result metadata from a dataset trim call.",
      schema: TrimResultSchema,
      lifetime: "30d",
      garbageCollection: 10,
    },
    vacuum: {
      description: "Result metadata from a dataset vacuum call.",
      schema: VacuumResultSchema,
      lifetime: "30d",
      garbageCollection: 10,
    },
  },
  methods: {
    list: {
      description:
        "List every dataset visible to AXIOM_TOKEN — one resource per dataset (factory).",
      arguments: ListArgsSchema,
      execute: async (rawArgs, context) => {
        const args = ListArgsSchema.parse(rawArgs);
        const client = clientFor(context.globalArgs, args._client);
        context.logger.info("Listing Axiom datasets");
        const raw = await client.request<RawDataset[]>({
          method: "GET",
          path: "/v2/datasets",
        });
        const fetchedAt = new Date().toISOString();
        const handles = [];
        for (const ds of raw) {
          const handle = await context.writeResource(
            "dataset",
            `dataset-${slug(ds.name)}`,
            normalise(ds, fetchedAt),
          );
          handles.push(handle);
        }
        context.logger.info("Listed {count} datasets", {
          count: handles.length,
        });
        return { dataHandles: handles };
      },
    },
    get: {
      description: "Fetch one dataset by name (or globalArguments.dataset).",
      arguments: GetArgsSchema,
      execute: async (rawArgs, context) => {
        const args = GetArgsSchema.parse(rawArgs);
        const dataset = resolveDataset(
          args.dataset,
          context.globalArgs.dataset,
        );
        const client = clientFor(context.globalArgs, args._client);
        context.logger.info("Fetching dataset {dataset}", { dataset });
        const raw = await fetchDataset(client, dataset);
        const handle = await context.writeResource(
          "dataset",
          `dataset-${slug(dataset)}`,
          normalise(raw, new Date().toISOString()),
        );
        return { dataHandles: [handle] };
      },
    },
    create: {
      description: "Create a new dataset.",
      arguments: CreateArgsSchema,
      execute: async (rawArgs, context) => {
        const args = CreateArgsSchema.parse(rawArgs);
        const client = clientFor(context.globalArgs, args._client);
        const body: Record<string, unknown> = { name: args.name };
        if (args.description !== undefined) body.description = args.description;
        if (args.kind) body.kind = args.kind;
        if (args.retentionDays !== undefined) {
          body.retentionDays = args.retentionDays;
        }
        if (args.useRetentionPeriod !== undefined) {
          body.useRetentionPeriod = args.useRetentionPeriod;
        }
        if (args.edgeDeployment) body.edgeDeployment = args.edgeDeployment;
        context.logger.info("Creating dataset {name}", { name: args.name });
        const raw = await client.request<RawDataset>({
          method: "POST",
          path: "/v2/datasets",
          body,
        });
        const handle = await context.writeResource(
          "dataset",
          `dataset-${slug(raw.name)}`,
          normalise(raw, new Date().toISOString()),
        );
        return { dataHandles: [handle] };
      },
    },
    update: {
      description:
        "Update mutable fields (description, retention) on an existing dataset.",
      arguments: UpdateArgsSchema,
      execute: async (rawArgs, context) => {
        const args = UpdateArgsSchema.parse(rawArgs);
        const dataset = resolveDataset(
          args.dataset,
          context.globalArgs.dataset,
        );
        const client = clientFor(context.globalArgs, args._client);
        const body: Record<string, unknown> = {};
        if (args.description !== undefined) body.description = args.description;
        if (args.retentionDays !== undefined) {
          body.retentionDays = args.retentionDays;
        }
        if (args.useRetentionPeriod !== undefined) {
          body.useRetentionPeriod = args.useRetentionPeriod;
        }
        context.logger.info("Updating dataset {dataset}", { dataset });
        const raw = await client.request<RawDataset>({
          method: "PUT",
          path: `/v2/datasets/${encodeURIComponent(dataset)}`,
          body,
        });
        const handle = await context.writeResource(
          "dataset",
          `dataset-${slug(dataset)}`,
          normalise(raw, new Date().toISOString()),
        );
        return { dataHandles: [handle] };
      },
    },
    delete: {
      description:
        "Delete a dataset and all its events. Destructive — confirm before running.",
      arguments: DeleteArgsSchema,
      execute: async (rawArgs, context) => {
        const args = DeleteArgsSchema.parse(rawArgs);
        const dataset = resolveDataset(
          args.dataset,
          context.globalArgs.dataset,
        );
        const client = clientFor(context.globalArgs, args._client);
        context.logger.info("Deleting dataset {dataset}", { dataset });
        await client.request({
          method: "DELETE",
          path: `/v2/datasets/${encodeURIComponent(dataset)}`,
        });
        return { dataHandles: [] };
      },
    },
    trim: {
      description:
        'Drop events older than `maxDuration` from a dataset (e.g. maxDuration="7d").',
      arguments: TrimArgsSchema,
      execute: async (rawArgs, context) => {
        const args = TrimArgsSchema.parse(rawArgs);
        const dataset = resolveDataset(
          args.dataset,
          context.globalArgs.dataset,
        );
        const client = clientFor(context.globalArgs, args._client);
        context.logger.info(
          "Trimming dataset {dataset} to {maxDuration}",
          { dataset, maxDuration: args.maxDuration },
        );
        await client.request({
          method: "POST",
          path: `/v2/datasets/${encodeURIComponent(dataset)}/trim`,
          body: { maxDuration: args.maxDuration },
        });
        const handle = await context.writeResource(
          "trim",
          `trim-${slug(dataset)}`,
          {
            dataset,
            maxDuration: args.maxDuration,
            trimmedAt: new Date().toISOString(),
          },
        );
        return { dataHandles: [handle] };
      },
    },
    vacuum: {
      description:
        "Reclaim storage space by vacuuming the dataset's block store.",
      arguments: VacuumArgsSchema,
      execute: async (rawArgs, context) => {
        const args = VacuumArgsSchema.parse(rawArgs);
        const dataset = resolveDataset(
          args.dataset,
          context.globalArgs.dataset,
        );
        const client = clientFor(context.globalArgs, args._client);
        context.logger.info("Vacuuming dataset {dataset}", { dataset });
        await client.request({
          method: "POST",
          path: `/v2/datasets/${encodeURIComponent(dataset)}/vacuum`,
        });
        const handle = await context.writeResource(
          "vacuum",
          `vacuum-${slug(dataset)}`,
          { dataset, vacuumedAt: new Date().toISOString() },
        );
        return { dataHandles: [handle] };
      },
    },
  },
  checks: {
    "axiom-token-set": axiomTokenCheck(),
  },
} satisfies ModelDefinition<typeof GlobalArgsSchema>;
