/**
 * `@john/axiom-annotation` — full CRUD lifecycle for Axiom annotations. Wraps
 * the `/v2/annotations*` endpoints; annotations are the deploy/release markers
 * that overlay charts and dashboards.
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
    "Unused for annotations but kept for cross-model consistency.",
  ),
  orgId: z.string().min(1).optional(),
});

const AnnotationSchema = z.object({
  id: z.string(),
  type: z.string(),
  time: z.string(),
  endTime: z.string().nullable().optional(),
  datasets: z.array(z.string()),
  title: z.string().optional(),
  description: z.string().optional(),
  url: z.string().optional(),
  fetchedAt: z.string(),
}).passthrough();

const ListArgsSchema = z.object({
  datasets: z.array(z.string()).optional().describe(
    "Filter annotations to those attached to the given dataset names.",
  ),
  start: z.string().optional().describe("ISO-8601 lower bound."),
  end: z.string().optional().describe("ISO-8601 upper bound."),
  _client: z.unknown().optional(),
});

const GetArgsSchema = z.object({
  id: z.string().min(1).describe("Annotation ID (e.g. `ann_…`)."),
  _client: z.unknown().optional(),
});

const CreateArgsSchema = z.object({
  type: z.string().min(1).describe(
    "Annotation type slug, alphanumeric or hyphens (e.g. `production-deployment`).",
  ),
  datasets: z.array(z.string().min(1)).min(1).describe(
    "Datasets the annotation should overlay onto.",
  ),
  time: z.string().optional().describe(
    "ISO-8601 timestamp for the annotation. Defaults to server-side request time.",
  ),
  endTime: z.string().optional().describe(
    "Optional end time for span annotations.",
  ),
  title: z.string().max(256).optional(),
  description: z.string().max(512).optional(),
  url: z.string().max(512).optional(),
  _client: z.unknown().optional(),
});

const UpdateArgsSchema = z.object({
  id: z.string().min(1),
  type: z.string().optional(),
  datasets: z.array(z.string().min(1)).optional(),
  time: z.string().optional(),
  endTime: z.string().optional(),
  title: z.string().max(256).optional(),
  description: z.string().max(512).optional(),
  url: z.string().max(512).optional(),
  _client: z.unknown().optional(),
});

const DeleteArgsSchema = z.object({
  id: z.string().min(1),
  _client: z.unknown().optional(),
});

interface RawAnnotation {
  id: string;
  type: string;
  time: string;
  endTime?: string | null;
  datasets: string[];
  title?: string;
  description?: string;
  url?: string;
}

function normalise(a: RawAnnotation, fetchedAt: string) {
  return { ...a, fetchedAt };
}

async function fetchAnnotation(
  client: AxiomClient,
  id: string,
): Promise<RawAnnotation> {
  return await client.request<RawAnnotation>({
    method: "GET",
    path: `/v2/annotations/${encodeURIComponent(id)}`,
  });
}

/**
 * The `@john/axiom-annotation` swamp model. `list` is a factory that writes
 * one `annotation` resource per Axiom annotation; `get`/`create`/`update`
 * write a single instance keyed by annotation ID.
 */
export const model = {
  type: "@john/axiom-annotation",
  version: "2026.05.26.1",
  globalArguments: GlobalArgsSchema,
  resources: {
    annotation: {
      description: "An Axiom annotation record.",
      schema: AnnotationSchema,
      lifetime: "infinite",
      garbageCollection: 5,
    },
  },
  methods: {
    list: {
      description:
        "List every annotation visible to AXIOM_TOKEN — one resource per annotation (factory).",
      arguments: ListArgsSchema,
      execute: async (rawArgs, context) => {
        const args = ListArgsSchema.parse(rawArgs);
        const client = clientFor(context.globalArgs, args._client);
        const params = new URLSearchParams();
        for (const ds of args.datasets ?? []) params.append("datasets", ds);
        if (args.start) params.set("start", args.start);
        if (args.end) params.set("end", args.end);
        const qs = params.toString();
        const path = qs ? `/v2/annotations?${qs}` : "/v2/annotations";
        context.logger.info("Listing Axiom annotations");
        const raw = await client.request<RawAnnotation[]>({
          method: "GET",
          path,
        });
        const fetchedAt = new Date().toISOString();
        const handles = [];
        for (const a of raw) {
          const handle = await context.writeResource(
            "annotation",
            `annotation-${slug(a.id)}`,
            normalise(a, fetchedAt),
          );
          handles.push(handle);
        }
        context.logger.info("Listed {count} annotations", {
          count: handles.length,
        });
        return { dataHandles: handles };
      },
    },
    get: {
      description: "Fetch one annotation by ID.",
      arguments: GetArgsSchema,
      execute: async (rawArgs, context) => {
        const args = GetArgsSchema.parse(rawArgs);
        const client = clientFor(context.globalArgs, args._client);
        context.logger.info("Fetching annotation {id}", { id: args.id });
        const raw = await fetchAnnotation(client, args.id);
        const handle = await context.writeResource(
          "annotation",
          `annotation-${slug(raw.id)}`,
          normalise(raw, new Date().toISOString()),
        );
        return { dataHandles: [handle] };
      },
    },
    create: {
      description:
        "Create a new annotation. `type` and `datasets` are required.",
      arguments: CreateArgsSchema,
      execute: async (rawArgs, context) => {
        const args = CreateArgsSchema.parse(rawArgs);
        const client = clientFor(context.globalArgs, args._client);
        const body: Record<string, unknown> = {
          type: args.type,
          datasets: args.datasets,
        };
        if (args.time !== undefined) body.time = args.time;
        if (args.endTime !== undefined) body.endTime = args.endTime;
        if (args.title !== undefined) body.title = args.title;
        if (args.description !== undefined) body.description = args.description;
        if (args.url !== undefined) body.url = args.url;
        context.logger.info("Creating annotation type={type}", {
          type: args.type,
        });
        const raw = await client.request<RawAnnotation>({
          method: "POST",
          path: "/v2/annotations",
          body,
        });
        const handle = await context.writeResource(
          "annotation",
          `annotation-${slug(raw.id)}`,
          normalise(raw, new Date().toISOString()),
        );
        return { dataHandles: [handle] };
      },
    },
    update: {
      description: "Update mutable fields on an existing annotation.",
      arguments: UpdateArgsSchema,
      execute: async (rawArgs, context) => {
        const args = UpdateArgsSchema.parse(rawArgs);
        const client = clientFor(context.globalArgs, args._client);
        const body: Record<string, unknown> = {};
        if (args.type !== undefined) body.type = args.type;
        if (args.datasets !== undefined) body.datasets = args.datasets;
        if (args.time !== undefined) body.time = args.time;
        if (args.endTime !== undefined) body.endTime = args.endTime;
        if (args.title !== undefined) body.title = args.title;
        if (args.description !== undefined) body.description = args.description;
        if (args.url !== undefined) body.url = args.url;
        context.logger.info("Updating annotation {id}", { id: args.id });
        const raw = await client.request<RawAnnotation>({
          method: "PUT",
          path: `/v2/annotations/${encodeURIComponent(args.id)}`,
          body,
        });
        const handle = await context.writeResource(
          "annotation",
          `annotation-${slug(raw.id)}`,
          normalise(raw, new Date().toISOString()),
        );
        return { dataHandles: [handle] };
      },
    },
    delete: {
      description:
        "Delete an annotation by ID. Destructive — confirm before running.",
      arguments: DeleteArgsSchema,
      execute: async (rawArgs, context) => {
        const args = DeleteArgsSchema.parse(rawArgs);
        const client = clientFor(context.globalArgs, args._client);
        context.logger.info("Deleting annotation {id}", { id: args.id });
        await client.request({
          method: "DELETE",
          path: `/v2/annotations/${encodeURIComponent(args.id)}`,
        });
        return { dataHandles: [] };
      },
    },
  },
  checks: {
    "axiom-token-set": axiomTokenCheck(),
  },
} satisfies ModelDefinition<typeof GlobalArgsSchema>;
