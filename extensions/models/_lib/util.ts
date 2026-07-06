/**
 * Shared utilities used by every `@john/axiom-*` model. Token + env helpers,
 * lookback duration parsing, slug normalisation for instance names.
 *
 * @module
 */

import {
  type AxiomClient,
  createAxiomClient,
  DEFAULT_API_URL,
} from "./client.ts";

/** Read an environment variable, returning `undefined` for missing or empty values. */
export function getEnv(name: string): string | undefined {
  try {
    return Deno.env.get(name) ?? undefined;
  } catch {
    return undefined;
  }
}

/**
 * Resolve the Axiom token from the `AXIOM_TOKEN` environment variable. Throws
 * a descriptive error if it is not set, since the model cannot proceed without
 * it.
 */
export function resolveToken(): string {
  const token = getEnv("AXIOM_TOKEN");
  if (!token) {
    throw new Error(
      "AXIOM_TOKEN environment variable is not set. Export it before running this model.",
    );
  }
  return token;
}

/**
 * Resolve a dataset name from the method argument, then `globalArguments.dataset`,
 * then the `AXIOM_DATASET` environment variable. Throws when none resolve.
 */
export function resolveDataset(
  argDataset: string | undefined,
  globalDataset: string | undefined,
): string {
  const dataset = argDataset ?? globalDataset ?? getEnv("AXIOM_DATASET");
  if (!dataset) {
    throw new Error(
      "No dataset provided. Pass dataset=<name>, set it on the model definition, or export AXIOM_DATASET.",
    );
  }
  return dataset;
}

/** Minimal shape of the globalArguments every Axiom model declares. */
export interface AxiomGlobalArgs {
  /** Axiom REST API base URL. */
  apiUrl: string;
  /** Default dataset for resource lookup convenience. */
  dataset?: string;
  /** Organization ID for personal-token requests in multi-org accounts. */
  orgId?: string;
}

/**
 * Build a shared Axiom HTTP client honouring `globalArgs.apiUrl` and
 * `globalArgs.orgId`. Method tests can pass `override` to inject a stub
 * client instead of the real `fetch`-based one.
 */
export function clientFor(
  globalArgs: AxiomGlobalArgs,
  override?: unknown,
): AxiomClient {
  if (override) return override as AxiomClient;
  return createAxiomClient({
    token: resolveToken(),
    apiUrl: globalArgs.apiUrl ?? DEFAULT_API_URL,
    orgId: globalArgs.orgId,
  });
}

const LOOKBACK_UNITS: Record<string, number> = {
  ms: 1,
  s: 1000,
  m: 60 * 1000,
  h: 60 * 60 * 1000,
  d: 24 * 60 * 60 * 1000,
  w: 7 * 24 * 60 * 60 * 1000,
};

/**
 * Parse a compact duration string like `"30s"`, `"5m"`, `"24h"`, `"7d"` into
 * milliseconds. Throws on unrecognised input so workflow authors get an obvious
 * error instead of a silently wrong time range.
 */
export function parseLookback(input: string): number {
  const match = /^\s*(\d+(?:\.\d+)?)\s*(ms|s|m|h|d|w)\s*$/i.exec(input);
  if (!match) {
    throw new Error(
      `Invalid lookback duration: "${input}". Use a value like "30s", "5m", "24h", "7d".`,
    );
  }
  const value = Number(match[1]);
  const unit = LOOKBACK_UNITS[match[2].toLowerCase()];
  return Math.round(value * unit);
}

/** Default APL time range when neither startTime nor lookback is provided (1 hour). */
export const DEFAULT_LOOKBACK_MS = 60 * 60 * 1000;

/** Inputs accepted by {@link resolveTimeRange}. */
export interface TimeRangeOptions {
  /** ISO-8601 lower bound. If set, `lookback` is ignored. */
  startTime?: string;
  /** ISO-8601 upper bound. Defaults to `new Date().toISOString()`. */
  endTime?: string;
  /** Compact duration string used to derive `startTime` when not given. */
  lookback?: string;
}

/**
 * Resolve a `(startTime, endTime)` ISO-8601 pair from optional explicit
 * timestamps and an optional `lookback` window. Used by both query and tail
 * methods so the time-range semantics stay identical across the extension.
 */
export function resolveTimeRange(
  opts: TimeRangeOptions,
): { startTime: string; endTime: string } {
  const endTime = opts.endTime ?? new Date().toISOString();
  if (opts.startTime) return { startTime: opts.startTime, endTime };
  const ms = opts.lookback ? parseLookback(opts.lookback) : DEFAULT_LOOKBACK_MS;
  const startTime = new Date(Date.parse(endTime) - ms).toISOString();
  return { startTime, endTime };
}

/** Normalise an arbitrary string into a swamp-safe resource instance name slug. */
export function slug(input: string): string {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80) || "item";
}

/**
 * Pre-flight check that the `AXIOM_TOKEN` environment variable is set. Wired
 * into every mutating model so users get a clear error before any HTTP call.
 */
export function axiomTokenCheck(): {
  description: string;
  execute: (ctx: unknown) => Promise<{ pass: boolean; errors?: string[] }>;
} {
  return {
    description: "AXIOM_TOKEN environment variable must be set.",
    execute: (_ctx: unknown) => {
      const token = getEnv("AXIOM_TOKEN");
      if (!token) {
        return Promise.resolve({
          pass: false,
          errors: [
            "AXIOM_TOKEN is not set. Export it (e.g. `export AXIOM_TOKEN=xaat-…`) before invoking methods.",
          ],
        });
      }
      return Promise.resolve({ pass: true });
    },
  };
}
